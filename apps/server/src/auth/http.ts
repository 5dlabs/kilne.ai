import { IsoDateTime } from "@t3tools/contracts";
import {
  authScopeRequiredResponse,
  AuthAccessTokenType,
  AuthAccessWriteScope,
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthStandardClientScopes,
  AuthGrantScope,
  type AuthNamedTalkPairedDeviceState,
  mcpClientScopes,
  type AuthEnvironmentScope,
} from "@t3tools/contracts/auth";
import type { DpopFailureReason } from "@t3tools/contracts/baseSchemas";
import {
  EnvironmentHttpForbiddenError,
  EnvironmentScopeRequiredError,
} from "@t3tools/contracts/environmentConnectHttp";
import {
  EnvironmentAuthInvalidError,
  EnvironmentConnectApprovalPendingError,
  EnvironmentHttpApi,
  EnvironmentInternalError,
  EnvironmentOperationForbiddenError,
  type EnvironmentOperationForbiddenReason,
  EnvironmentRequestInvalidError,
  EnvironmentResourceNotFoundError,
  EnvironmentAuthenticatedAuth,
  EnvironmentAuthenticatedPrincipal,
  type EnvironmentAuthCredentialFailureReason,
  type EnvironmentAuthInvalidReason,
  type EnvironmentInternalErrorReason,
  type EnvironmentRequestInvalidReason,
  type EnvironmentResourceNotFoundReason,
} from "@t3tools/contracts/environmentHttp";
import { parseOAuthScope } from "@t3tools/shared/oauthScope";
import { causeErrorTag } from "@t3tools/shared/observability";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Layer from "effect/Layer";
import * as Cookies from "effect/http/Cookies";
import * as HttpEffect from "effect/http/HttpEffect";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";

import * as HostProcess from "@t3tools/shared/HostProcess";
import * as ServerConfig from "../config.ts";
import * as RelayClient from "@t3tools/shared/relayClient";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import * as ManagedLimits from "../policy/managedLimits.ts";
import { temporaryTalkRoutes } from "../voice/temporaryTalkRoute.ts";
import * as EnvironmentAuth from "./EnvironmentAuth.ts";
import * as ServerSecretStore from "./ServerSecretStore.ts";
import * as SessionStore from "./SessionStore.ts";
import * as CloudManagedEndpointRuntime from "../cloud/ManagedEndpointRuntime.ts";
import * as ConnectRenewal from "./ConnectRenewal.ts";
import { traceAuthenticatedRelayRequest, traceRelayRequest } from "../cloud/traceRelayRequest.ts";
import { deriveAuthClientMetadata } from "./utils.ts";
import { checkRequestDpopProof, verifyRequestDpopProof } from "./dpop.ts";
import { requestUrl } from "../requestUrl.ts";
import {
  authorizeLocalOwnerNamedTalkManagementRequest,
  authorizePairedDeviceNamedTalkEnrollmentRequest,
  authorizePairedDeviceNamedTalkMint,
  deriveNamedTalkVerificationCode,
  DEV_NAMED_TALK_PAIRED_GRANT_TTL_MS,
  DEV_NAMED_TALK_PENDING_ENROLLMENT_TTL_MS,
  generateNamedTalkEnrollmentId,
  hasStrictPairedNamedTalkScopes,
  PAIRED_NAMED_TALK_SUBJECT,
} from "../voice/NamedLiveKitTalk.ts";
import {
  readCloudConnectNamedTalkIngressEvidence,
  readDevNamedTalkPairedGrant,
  readDevNamedTalkPairedGrantState,
  readDevNamedTalkPendingEnrollment,
  readDevNamedTalkPendingEnrollmentState,
  readDevNamedTalkPreApprovalState,
  readDevNamedTalkProxyIngressConfig,
  removeDevNamedTalkPendingEnrollmentStrict,
  removeDevNamedTalkPreApprovalStrict,
  revokeDevNamedTalkStateForSession,
  withNamedTalkSessionLock,
  writeDevNamedTalkPairedGrant,
  writeDevNamedTalkPairingOptIn,
  writeDevNamedTalkPendingEnrollment,
} from "../voice/namedTalkIngress.ts";

const CREDENTIAL_RESPONSE_HEADERS = {
  "cache-control": "no-store",
  pragma: "no-cache",
} as const;

const appendCredentialResponseHeaders = HttpEffect.appendPreResponseHandler((_request, response) =>
  Effect.succeed(HttpServerResponse.setHeaders(response, CREDENTIAL_RESPONSE_HEADERS)),
);

const appendDpopChallengeHeader = HttpEffect.appendPreResponseHandler((_request, response) =>
  Effect.succeed(HttpServerResponse.setHeader(response, "www-authenticate", "DPoP")),
);

const appendDpopChallengeOnUnauthorized =
  /* Request instrumentation already owns the span; keep this helper in that context. */
  Effect.fnUntraced(function* (error: EnvironmentAuthInvalidError) {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const usesDpop =
      (request.originalUrl.startsWith("/oauth/token") && request.headers.dpop !== undefined) ||
      /^DPoP /i.test(request.headers.authorization ?? "");
    if (usesDpop) {
      yield* appendDpopChallengeHeader;
    }
    return yield* error;
  });

const currentEnvironmentTraceId = Effect.currentParentSpan.pipe(
  Effect.map((span) => span.traceId),
  Effect.orElseSucceed(() => "unavailable"),
);

export const annotateEnvironmentRequest =
  /* Request instrumentation already owns the span; keep this helper in that context. */
  Effect.fnUntraced(function* (endpoint: string) {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const url = requestUrl(request);
    const traceId = yield* currentEnvironmentTraceId;

    // A client that drops the connection interrupts the request; that is not a failure.
    yield* Effect.addFinalizer((exit) =>
      exit._tag === "Failure" && !Cause.hasInterruptsOnly(exit.cause)
        ? Effect.logWarning("environment api request failed", {
            endpoint,
            traceId,
            errorTag: causeErrorTag(exit.cause),
            cause: exit.cause,
          })
        : Effect.void,
    );
    yield* Effect.annotateLogsScoped({ "environment.endpoint": endpoint, traceId });
    yield* Effect.annotateCurrentSpan({
      "environment.endpoint": endpoint,
      "http.request.method": request.method,
      "url.path": url._tag === "Some" ? url.value.pathname : "unknown",
    });
  });

export function failEnvironmentAuthInvalid(
  reason: EnvironmentAuthInvalidReason,
  dpopFailureReason?: DpopFailureReason,
  credentialFailureReason?: EnvironmentAuthCredentialFailureReason,
) {
  return currentEnvironmentTraceId.pipe(
    Effect.flatMap((traceId) =>
      Effect.fail(
        new EnvironmentAuthInvalidError({
          code: "auth_invalid",
          reason,
          ...(credentialFailureReason === undefined ? {} : { credentialFailureReason }),
          ...(dpopFailureReason === undefined ? {} : { dpopFailureReason }),
          traceId,
        }),
      ),
    ),
  );
}

export function failEnvironmentInvalidRequest(
  reason: EnvironmentRequestInvalidReason,
  detail?: string,
) {
  return currentEnvironmentTraceId.pipe(
    Effect.flatMap((traceId) =>
      Effect.fail(
        new EnvironmentRequestInvalidError({
          code: "invalid_request",
          reason,
          ...(detail === undefined ? {} : { detail }),
          traceId,
        }),
      ),
    ),
  );
}

export function failEnvironmentScopeRequired(requiredScope: AuthEnvironmentScope) {
  return currentEnvironmentTraceId.pipe(
    Effect.flatMap((traceId) =>
      Effect.fail(
        new EnvironmentScopeRequiredError({
          code: "insufficient_scope",
          ...authScopeRequiredResponse(requiredScope),
          traceId,
        }),
      ),
    ),
  );
}

function failEnvironmentOperationForbidden(reason: EnvironmentOperationForbiddenReason) {
  return currentEnvironmentTraceId.pipe(
    Effect.flatMap((traceId) =>
      Effect.fail(
        new EnvironmentOperationForbiddenError({
          code: "operation_forbidden",
          reason,
          traceId,
        }),
      ),
    ),
  );
}

export function failEnvironmentNotFound(reason: EnvironmentResourceNotFoundReason) {
  return currentEnvironmentTraceId.pipe(
    Effect.flatMap((traceId) =>
      Effect.fail(new EnvironmentResourceNotFoundError({ code: "not_found", reason, traceId })),
    ),
  );
}

/**
 * `<img>` and WebSocket cannot set headers, so media routes (device hub, preview stream)
 * authenticate the way the `/ws` upgrade does: a cookie for browser sessions, or a short-lived
 * `wsTicket` minted over authenticated HTTP for bearer and DPoP clients.
 */
export const authenticateMediaRequest =
  /* Request instrumentation already owns the span; keep this helper in that context. */
  Effect.fnUntraced(function* (requiredScope: AuthEnvironmentScope) {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const serverAuth = yield* EnvironmentAuth.EnvironmentAuth;
    const session = yield* serverAuth.authenticateWebSocketUpgrade(request, "media").pipe(
      Effect.catch((error) =>
        Effect.gen(function* () {
          if (EnvironmentAuth.isServerAuthCredentialError(error)) {
            return yield* failEnvironmentAuthInvalid(
              EnvironmentAuth.serverAuthCredentialReason(error),
              EnvironmentAuth.serverAuthDpopFailureReason(error),
              EnvironmentAuth.serverAuthCredentialFailureReason(error),
            );
          }
          return yield* failEnvironmentInternal("internal_error", error);
        }),
      ),
    );
    if (!session.scopes.includes(requiredScope)) {
      return yield* failEnvironmentScopeRequired(requiredScope);
    }
    return session;
  });

export const failEnvironmentInternal =
  /* Request instrumentation already owns the span; keep this helper in that context. */
  Effect.fnUntraced(function* (
    reason: EnvironmentInternalErrorReason,
    error?: unknown,
    detail?: string,
  ) {
    const traceId = yield* currentEnvironmentTraceId;
    if (error !== undefined) {
      yield* Effect.logError("environment api operation failed", {
        reason,
        traceId,
        cause: error,
      });
    }
    return yield* new EnvironmentInternalError({
      code: "internal_error",
      reason,
      traceId,
      ...(detail === undefined ? {} : { detail }),
    });
  });

// Plaintext LAN servers still need the cookie; TLS arrives through a proxy that sets X-Forwarded-Proto.
const sessionCookieOptions = (request: HttpServerRequest.HttpServerRequest) => ({
  httpOnly: true,
  path: "/",
  sameSite: "lax" as const,
  secure: Option.exists(requestUrl(request), (url) => url.protocol === "https:"),
});

const appendSessionCookie = (
  request: HttpServerRequest.HttpServerRequest,
  cookieName: string,
  token: string,
  expiresAt: DateTime.DateTime,
) =>
  Effect.fromResult(
    Cookies.set(Cookies.empty, cookieName, token, {
      ...sessionCookieOptions(request),
      expires: DateTime.toDate(expiresAt),
    }),
  ).pipe(
    Effect.catch(() => failEnvironmentInternal("browser_session_cookie_failed")),
    Effect.flatMap((cookies) =>
      HttpEffect.appendPreResponseHandler((_request, response) =>
        Effect.succeed(HttpServerResponse.mergeCookies(response, cookies)),
      ),
    ),
  );

export const requireEnvironmentScope = Effect.fn("environment.auth.requireScope")(function* (
  scope: AuthEnvironmentScope,
) {
  const session = yield* EnvironmentAuthenticatedPrincipal;
  if (!session.scopes.has(scope)) {
    return yield* failEnvironmentScopeRequired(scope);
  }
  return session;
});

export const layerAuthenticatedAuth = Layer.effect(
  EnvironmentAuthenticatedAuth,
  Effect.gen(function* () {
    const serverAuth = yield* EnvironmentAuth.EnvironmentAuth;
    return (httpEffect) =>
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest;
        const startTime = yield* Clock.currentTimeNanos;
        const session = yield* serverAuth.authenticateHttpRequest(request).pipe(
          Effect.catchIf(EnvironmentAuth.isServerAuthCredentialError, (error) =>
            failEnvironmentAuthInvalid(
              EnvironmentAuth.serverAuthCredentialReason(error),
              EnvironmentAuth.serverAuthDpopFailureReason(error),
              EnvironmentAuth.serverAuthCredentialFailureReason(error),
            ),
          ),
          Effect.catchIf(EnvironmentAuth.isServerAuthInternalError, (error) =>
            failEnvironmentInternal("internal_error", error),
          ),
        );
        const endTime = yield* Clock.currentTimeNanos;
        const handler = httpEffect.pipe(
          Effect.provideService(EnvironmentAuthenticatedPrincipal, {
            ...session,
            scopes: new Set(session.scopes),
          }),
        );
        return yield* session.subject === EnvironmentAuth.CLOUD_CONNECT_SUBJECT
          ? traceAuthenticatedRelayRequest(handler, { startTime, endTime })
          : handler;
      }).pipe(Effect.catchTags({ EnvironmentAuthInvalidError: appendDpopChallengeOnUnauthorized }));
  }),
);

export const layer = HttpApiBuilder.group(
  EnvironmentHttpApi,
  "auth",
  Effect.fnUntraced(function* (handlers) {
    const serverAuth = yield* EnvironmentAuth.EnvironmentAuth;
    const sessions = yield* SessionStore.SessionStore;
    const serverConfig = yield* Effect.serviceOption(ServerConfig.ServerConfig);
    const secretStore = yield* Effect.serviceOption(ServerSecretStore.ServerSecretStore);
    const managedEndpointRuntime = yield* Effect.serviceOption(
      CloudManagedEndpointRuntime.CloudManagedEndpointRuntime,
    );
    const connectRenewal = yield* ConnectRenewal.ConnectRenewal;

    const relayClient = yield* Effect.serviceOption(RelayClient.RelayClient);
    const managedPolicy = yield* Effect.serviceOption(ManagedPolicy.ManagedPolicy);
    const requireTemporaryTalkOwner = Effect.fnUntraced(function* () {
      const session = yield* requireEnvironmentScope(AuthAccessWriteScope);
      const request = yield* HttpServerRequest.HttpServerRequest;
      if (
        Option.isNone(serverConfig) ||
        !authorizeLocalOwnerNamedTalkManagementRequest({
          config: serverConfig.value,
          session: { subject: session.subject },
          request: {
            remoteAddress: Option.getOrElse(request.remoteAddress, () => ""),
            peerAddress: Option.getOrElse(request.peerAddress, () => ""),
            headers: request.headers,
          },
        }).allowed
      ) {
        return yield* failEnvironmentOperationForbidden("named_talk_management_not_allowed");
      }
      return session;
    });
    return handlers
      .handle(
        "session",
        Effect.fn("environment.auth.session")(
          function* (args) {
            yield* annotateEnvironmentRequest(args.endpoint.identifier);
            const request = yield* HttpServerRequest.HttpServerRequest;
            const result = yield* serverAuth.getSessionState(request);
            const credential = EnvironmentAuth.selectRequestCredential(
              request,
              sessions.cookieName,
              sessions.legacyCookieName,
            );
            if (
              credential?.source === "legacy-cookie" &&
              result.authenticated &&
              result.sessionMethod === "browser-session-cookie" &&
              result.expiresAt
            ) {
              yield* appendSessionCookie(
                request,
                sessions.cookieName,
                credential.token,
                result.expiresAt,
              );
              yield* appendCredentialResponseHeaders;
            }
            return result;
          },
          Effect.catchIf(EnvironmentAuth.isServerAuthInternalError, (error) =>
            failEnvironmentInternal("internal_error", error),
          ),
        ),
      )
      .handle(
        "browserSession",
        Effect.fn("environment.auth.browserSession")(
          function* (args) {
            yield* annotateEnvironmentRequest(args.endpoint.identifier);
            const request = yield* HttpServerRequest.HttpServerRequest;
            const previousCredential = EnvironmentAuth.selectRequestCredential(
              request,
              sessions.cookieName,
              sessions.legacyCookieName,
            );
            const result = yield* serverAuth.createBrowserSession(
              args.payload.credential,
              deriveAuthClientMetadata({ request }),
              previousCredential &&
                EnvironmentAuth.isBrowserCookieCredential(previousCredential.source)
                ? previousCredential.token
                : undefined,
            );
            const cookieName = result.cookieName ?? sessions.cookieName;
            const selectedCookie = yield* Effect.fromResult(
              Cookies.set(Cookies.empty, cookieName, result.sessionToken, {
                ...sessionCookieOptions(request),
                expires: DateTime.toDate(result.response.expiresAt),
              }),
            ).pipe(Effect.catch(() => failEnvironmentInternal("browser_session_cookie_failed")));
            const sessionCookies = result.expireNormalCookie
              ? yield* Effect.fromResult(
                  Cookies.expireCookie(
                    selectedCookie,
                    sessions.cookieName,
                    sessionCookieOptions(request),
                  ),
                ).pipe(Effect.catch(() => failEnvironmentInternal("browser_session_cookie_failed")))
              : selectedCookie;

            yield* HttpEffect.appendPreResponseHandler((_request, response) =>
              Effect.succeed(HttpServerResponse.mergeCookies(response, sessionCookies)),
            );
            yield* appendCredentialResponseHeaders;
            return result.response;
          },
          Effect.catchIf(EnvironmentAuth.isServerAuthCredentialError, (error) =>
            failEnvironmentAuthInvalid(
              EnvironmentAuth.serverAuthCredentialReason(error),
              EnvironmentAuth.serverAuthDpopFailureReason(error),
              EnvironmentAuth.serverAuthCredentialFailureReason(error),
            ),
          ),
          Effect.catchIf(EnvironmentAuth.isServerAuthInternalError, (error) =>
            failEnvironmentInternal("browser_session_issuance_failed", error),
          ),
        ),
      )
      .handle(
        "token",
        Effect.fn("environment.auth.token")(
          function* (args) {
            yield* annotateEnvironmentRequest(args.endpoint.identifier);
            const request = yield* HttpServerRequest.HttpServerRequest;
            const requestedScopes =
              args.payload.scope === undefined
                ? undefined
                : (parseOAuthScope(args.payload.scope)?.filter(Schema.is(AuthGrantScope)) ?? null);
            if (requestedScopes === null || requestedScopes?.length === 0) {
              return yield* failEnvironmentInvalidRequest("invalid_scope");
            }
            // Only renewable pairing-link exchanges record the proof; other bootstrap keys are not always trusted.
            const proof =
              args.headers.dpop !== undefined
                ? yield* checkRequestDpopProof({ request }).pipe(
                    Effect.catchIf(EnvironmentAuth.isServerAuthCredentialError, (error) =>
                      appendDpopChallengeHeader.pipe(
                        Effect.andThen(
                          failEnvironmentAuthInvalid(
                            "invalid_credential",
                            EnvironmentAuth.serverAuthDpopFailureReason(error),
                          ),
                        ),
                      ),
                    ),
                    Effect.catchIf(EnvironmentAuth.isServerAuthInternalError, (error) =>
                      failEnvironmentInternal("access_token_issuance_failed", error),
                    ),
                  )
                : undefined;
            yield* appendCredentialResponseHeaders;
            const requestMetadata = deriveAuthClientMetadata({
              request,
              presented: {
                ...(args.payload.client_label ? { label: args.payload.client_label } : {}),
                ...(args.payload.client_device_type
                  ? { deviceType: args.payload.client_device_type }
                  : {}),
                ...(args.payload.client_os ? { os: args.payload.client_os } : {}),
              },
            });
            if (args.payload.subject_token_type === AuthAccessTokenType) {
              if (requestedScopes !== undefined) {
                return yield* failEnvironmentInvalidRequest("invalid_scope");
              }
              if (!proof) {
                yield* appendDpopChallengeHeader;
                return yield* failEnvironmentAuthInvalid("invalid_credential");
              }
              if (args.payload.account_token !== undefined) {
                return yield* connectRenewal.renew({
                  accessToken: args.payload.subject_token,
                  accountToken: args.payload.account_token,
                  proofKeyThumbprint: proof.thumbprint,
                  consumeProof: proof.consume,
                  requestMetadata,
                });
              }
              return yield* serverAuth.renewAccessToken(
                args.payload.subject_token,
                proof.thumbprint,
                proof.consume,
              );
            }
            return yield* serverAuth.exchangeBootstrapCredentialForAccessToken(
              args.payload.subject_token,
              requestedScopes,
              requestMetadata,
              proof
                ? {
                    proofKeyThumbprint: proof.thumbprint,
                    consumeProof: proof.consume,
                    ...(args.payload.account_session === undefined
                      ? {}
                      : {
                          connectApproval: {
                            approvedAt: yield* Clock.currentTimeMillis,
                            signInId: args.payload.account_session,
                          },
                        }),
                  }
                : undefined,
            );
          },
          traceRelayRequest,
          Effect.catchIf(EnvironmentAuth.isServerAuthCredentialError, (error) =>
            failEnvironmentAuthInvalid(
              EnvironmentAuth.serverAuthCredentialReason(error),
              EnvironmentAuth.serverAuthDpopFailureReason(error),
              EnvironmentAuth.serverAuthCredentialFailureReason(error),
            ),
          ),
          Effect.catchTags({
            ServerAuthConnectApprovalPendingError: () =>
              currentEnvironmentTraceId.pipe(
                Effect.flatMap((traceId) =>
                  Effect.fail(
                    new EnvironmentConnectApprovalPendingError({
                      code: "connect_approval_pending",
                      traceId,
                    }),
                  ),
                ),
              ),
          }),
          Effect.catchIf(EnvironmentAuth.isServerAuthInvalidRequestError, (error) =>
            failEnvironmentInvalidRequest(EnvironmentAuth.serverAuthInvalidRequestReason(error)),
          ),
          Effect.catchIf(EnvironmentAuth.isServerAuthInternalError, (error) =>
            failEnvironmentInternal("access_token_issuance_failed", error),
          ),
        ),
      )
      .handle(
        "webSocketTicket",
        Effect.fn("environment.auth.webSocketTicket")(
          function* (args) {
            yield* annotateEnvironmentRequest(args.endpoint.identifier);
            const session = yield* EnvironmentAuthenticatedPrincipal;
            yield* appendCredentialResponseHeaders;
            return yield* serverAuth.issueWebSocketTicket(session);
          },
          Effect.catchIf(EnvironmentAuth.isServerAuthInternalError, (error) =>
            failEnvironmentInternal("websocket_ticket_issuance_failed", error),
          ),
        ),
      )
      .handle(
        "webSocketTicketFor",
        Effect.fn("environment.auth.webSocketTicketFor")(
          function* (args) {
            yield* annotateEnvironmentRequest(args.endpoint.identifier);
            const session = yield* EnvironmentAuthenticatedPrincipal;
            if (args.params.use === "voice-named-talk") {
              if (!session.scopes.has(AuthOrchestrationReadScope)) {
                return yield* failEnvironmentScopeRequired(AuthOrchestrationReadScope);
              }
              if (!session.scopes.has(AuthOrchestrationOperateScope)) {
                return yield* failEnvironmentScopeRequired(AuthOrchestrationOperateScope);
              }
              const isCloudOwner =
                session.subject === EnvironmentAuth.CLOUD_CONNECT_SUBJECT &&
                session.method === "dpop-access-token" &&
                Boolean(session.proofKeyThumbprint);
              if (!isCloudOwner) {
                const isPairedSession =
                  session.subject === PAIRED_NAMED_TALK_SUBJECT &&
                  (session.method === "bearer-access-token" ||
                    session.method === "dpop-access-token");
                if (!isPairedSession || Option.isNone(serverConfig) || Option.isNone(secretStore)) {
                  return yield* failEnvironmentOperationForbidden("named_talk_ticket_not_allowed");
                }
                const request = yield* HttpServerRequest.HttpServerRequest;
                const ingress = yield* readCloudConnectNamedTalkIngressEvidence(
                  secretStore,
                  managedEndpointRuntime,
                );
                return yield* withNamedTalkSessionLock(
                  secretStore.value,
                  session.sessionId,
                  Effect.gen(function* () {
                    const [activeSessions, grantState, nowMs] = yield* Effect.all([
                      sessions
                        .listActive()
                        .pipe(
                          Effect.catch((error) =>
                            failEnvironmentInternal("websocket_ticket_issuance_failed", error),
                          ),
                        ),
                      readDevNamedTalkPairedGrantState(secretStore.value, session.sessionId).pipe(
                        Effect.catch((error) =>
                          failEnvironmentInternal("websocket_ticket_issuance_failed", error),
                        ),
                      ),
                      Clock.currentTimeMillis,
                    ]);
                    const liveSession = activeSessions.find(
                      (entry) => entry.sessionId === session.sessionId,
                    );
                    if (liveSession === undefined) {
                      return yield* failEnvironmentAuthInvalid("invalid_credential");
                    }
                    const grant = grantState.status === "present" ? grantState.value : null;
                    const mintAdmission = authorizePairedDeviceNamedTalkMint({
                      config: serverConfig.value,
                      environmentId: sessions.environmentId,
                      nowMs,
                      grant,
                      ingress,
                      session: {
                        sessionId: liveSession.sessionId,
                        subject: liveSession.subject,
                        method: liveSession.method,
                        scopes: liveSession.scopes,
                        ...(session.proofKeyThumbprint
                          ? { proofKeyThumbprint: session.proofKeyThumbprint }
                          : {}),
                      },
                      request: {
                        remoteAddress: Option.getOrElse(request.remoteAddress, () => ""),
                        peerAddress: Option.getOrElse(request.peerAddress, () => ""),
                        headers: request.headers,
                      },
                    });
                    if (!mintAdmission.allowed) {
                      yield* Effect.logWarning("Paired Named Talk ticket mint rejected", {
                        environmentId: sessions.environmentId,
                        subject: session.subject,
                        sessionMethod: session.method,
                        reason: mintAdmission.reason,
                        hasGrant: grant !== null,
                        hasDpopHeader: (request.headers.dpop?.trim() ?? "") !== "",
                      });
                      return yield* failEnvironmentOperationForbidden(
                        "named_talk_ticket_not_allowed",
                      );
                    }
                    if (session.method === "bearer-access-token") {
                      const rawAuthorization = request.headers.authorization ?? "";
                      const bearerToken = rawAuthorization.startsWith("Bearer ")
                        ? rawAuthorization.slice("Bearer ".length).trim()
                        : "";
                      if (!bearerToken) {
                        return yield* failEnvironmentOperationForbidden(
                          "named_talk_ticket_not_allowed",
                        );
                      }
                      yield* verifyRequestDpopProof({
                        request,
                        expectedThumbprint: mintAdmission.expectedThumbprint,
                        expectedAccessToken: bearerToken,
                      }).pipe(
                        Effect.catchIf(EnvironmentAuth.isServerAuthCredentialError, (error) =>
                          appendDpopChallengeHeader.pipe(
                            Effect.andThen(
                              failEnvironmentAuthInvalid(
                                "invalid_credential",
                                EnvironmentAuth.serverAuthDpopFailureReason(error),
                              ),
                            ),
                          ),
                        ),
                        Effect.catchIf(EnvironmentAuth.isServerAuthInternalError, (error) =>
                          failEnvironmentInternal("websocket_ticket_issuance_failed", error),
                        ),
                      );
                    }
                    yield* appendCredentialResponseHeaders;
                    return yield* serverAuth.issueWebSocketTicket(session, {
                      use: args.params.use,
                      proofKeyThumbprint: mintAdmission.expectedThumbprint,
                    });
                  }),
                );
              }
            }
            yield* appendCredentialResponseHeaders;
            return yield* serverAuth.issueWebSocketTicket(session, {
              use: args.params.use,
            });
          },
          Effect.catchIf(EnvironmentAuth.isServerAuthInternalError, (error) =>
            failEnvironmentInternal("websocket_ticket_issuance_failed", error),
          ),
        ),
      )
      .handle(
        "pairingCredential",
        Effect.fn("environment.auth.pairingCredential")(
          function* (args) {
            yield* annotateEnvironmentRequest(args.endpoint.identifier);
            const session = yield* requireEnvironmentScope(AuthAccessWriteScope);
            const delegatedScopes = args.payload.access
              ? mcpClientScopes(args.payload.access)
              : (args.payload.scopes ?? AuthStandardClientScopes);
            if (
              delegatedScopes.length === 0 ||
              new Set<AuthEnvironmentScope>(delegatedScopes).size !== delegatedScopes.length
            ) {
              return yield* failEnvironmentInvalidRequest("invalid_scope");
            }
            for (const delegatedScope of delegatedScopes) {
              if (!session.scopes.has(delegatedScope)) {
                return yield* failEnvironmentScopeRequired(delegatedScope);
              }
            }
            const bindToSessionKey =
              args.payload.purpose !== "peer-link" && args.payload.bindToSessionKey === true;
            if (bindToSessionKey && !session.proofKeyThumbprint) {
              return yield* failEnvironmentInvalidRequest("session_key_required");
            }
            const optInNamedTalk = args.payload.namedTalkEnrollment === true;
            const routeMinutes = args.payload.temporaryTalkRouteMinutes;
            if (routeMinutes !== undefined && !optInNamedTalk) {
              return yield* failEnvironmentOperationForbidden("named_talk_management_not_allowed");
            }
            if (optInNamedTalk) {
              if (
                args.payload.access !== undefined ||
                !hasStrictPairedNamedTalkScopes(delegatedScopes) ||
                Option.isNone(serverConfig) ||
                Option.isNone(secretStore)
              ) {
                return yield* failEnvironmentOperationForbidden(
                  "named_talk_management_not_allowed",
                );
              }
              const request = yield* HttpServerRequest.HttpServerRequest;
              const ownerAdmission = authorizeLocalOwnerNamedTalkManagementRequest({
                config: serverConfig.value,
                session: {
                  subject: session.subject,
                },
                request: {
                  remoteAddress: Option.getOrElse(request.remoteAddress, () => ""),
                  peerAddress: Option.getOrElse(request.peerAddress, () => ""),
                  headers: request.headers,
                },
              });
              if (!ownerAdmission.allowed) {
                yield* Effect.logWarning("Named Talk pairing opt-in rejected", {
                  environmentId: sessions.environmentId,
                  subject: session.subject,
                  sessionMethod: session.method,
                  reason: ownerAdmission.reason,
                });
                return yield* failEnvironmentOperationForbidden(
                  "named_talk_management_not_allowed",
                );
              }
            }
            const createPairing = Effect.gen(function* () {
              const issued = yield* serverAuth.issuePairingCredential(
                args.payload,
                bindToSessionKey ? session.proofKeyThumbprint : undefined,
                session.sessionId,
              );
              if (optInNamedTalk && Option.isSome(secretStore)) {
                yield* writeDevNamedTalkPairingOptIn(secretStore.value, {
                  version: 1,
                  environmentId: sessions.environmentId,
                  pairingLinkId: issued.id,
                  expiresAt: IsoDateTime.make(DateTime.formatIso(issued.expiresAt)),
                }).pipe(
                  Effect.catch((error) =>
                    serverAuth
                      .revokePairingLink(issued.id)
                      .pipe(
                        Effect.ignore,
                        Effect.andThen(
                          failEnvironmentInternal("pairing_credential_issuance_failed", error),
                        ),
                      ),
                  ),
                );
              }
              return issued;
            });
            if (routeMinutes === undefined) return yield* createPairing;
            if (
              Option.isNone(serverConfig) ||
              Option.isNone(relayClient) ||
              Option.isNone(managedPolicy) ||
              !ManagedLimits.allowsConnect(managedPolicy.value) ||
              serverConfig.value.privateNetworkOnly
            ) {
              return yield* failEnvironmentOperationForbidden("named_talk_management_not_allowed");
            }
            const config = serverConfig.value;
            // Keep an operator-configured ingress intact; do not replace a running or manually
            // provisioned proxy with an automatically generated desktop route.
            const existingProxy = yield* readDevNamedTalkProxyIngressConfig(secretStore);
            if (existingProxy !== null || temporaryTalkRoutes.activeIngress() !== null) {
              return yield* new EnvironmentHttpForbiddenError({
                message: "Stop the existing temporary Talk route before creating another.",
              });
            }
            const executable = yield* relayClient.value.resolve;
            if (executable.status !== "available") {
              return yield* new EnvironmentHttpForbiddenError({
                message: "The Cloudflare connector is not installed on this desktop.",
              });
            }
            const traceId = yield* currentEnvironmentTraceId;
            const platform = yield* HostProcess.Platform;
            let startFailure: unknown;
            const route = yield* Effect.tryPromise({
              try: (signal) =>
                temporaryTalkRoutes.start({
                  executable: executable.executablePath,
                  upstreamPort: config.port,
                  durationMinutes: routeMinutes,
                  ownerSessionId: session.sessionId,
                  platform,
                  signal,
                }),
              catch: (error) => {
                startFailure = error;
                return new EnvironmentInternalError({
                  code: "internal_error",
                  reason: "temporary_talk_route_start_failed",
                  traceId,
                });
              },
            }).pipe(
              Effect.tapError(() =>
                Effect.logError("environment api operation failed", {
                  reason: "temporary_talk_route_start_failed",
                  traceId,
                  cause: startFailure,
                }),
              ),
            );
            return yield* Effect.gen(function* () {
              const issued = yield* createPairing;
              if (!temporaryTalkRoutes.bindPairing(route.id, issued.credential)) {
                yield* serverAuth.revokePairingLink(issued.id).pipe(Effect.ignore);
                return yield* failEnvironmentOperationForbidden(
                  "named_talk_management_not_allowed",
                );
              }
              yield* appendCredentialResponseHeaders;
              return {
                ...issued,
                temporaryTalkRoute: {
                  id: route.id,
                  origin: route.origin,
                  expiresAt: DateTime.makeUnsafe(route.expiresAt),
                },
              };
            }).pipe(
              Effect.onExit((exit) =>
                Effect.sync(() => {
                  if (exit._tag === "Failure")
                    temporaryTalkRoutes.stop(route.id, session.sessionId);
                }),
              ),
            );
          },
          Effect.catchIf(EnvironmentAuth.isServerAuthCredentialError, (error) =>
            failEnvironmentAuthInvalid(
              EnvironmentAuth.serverAuthCredentialReason(error),
              EnvironmentAuth.serverAuthDpopFailureReason(error),
              EnvironmentAuth.serverAuthCredentialFailureReason(error),
            ),
          ),
          Effect.catchIf(EnvironmentAuth.isServerAuthInternalError, (error) =>
            failEnvironmentInternal("pairing_credential_issuance_failed", error),
          ),
          Effect.catchTags({
            ManagedPolicyRefusedError: (error) =>
              Effect.fail(new EnvironmentHttpForbiddenError({ message: error.message })),
          }),
        ),
      )
      .handle(
        "stopTemporaryTalkRoute",
        Effect.fn("environment.auth.stopTemporaryTalkRoute")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          const session = yield* requireTemporaryTalkOwner();
          return { stopped: temporaryTalkRoutes.stop(args.payload.id, session.sessionId) };
        }),
      )
      .handle(
        "revokePairingLink",
        Effect.fn("environment.auth.revokePairingLink")(
          function* (args) {
            yield* annotateEnvironmentRequest(args.endpoint.identifier);
            yield* requireEnvironmentScope(AuthAccessWriteScope);
            const revoked = yield* serverAuth.revokePairingLink(args.payload.id);
            return { revoked };
          },
          Effect.catchIf(EnvironmentAuth.isServerAuthInternalError, (error) =>
            failEnvironmentInternal("pairing_link_revoke_failed", error),
          ),
        ),
      )
      .handle(
        "revokeClient",
        Effect.fn("environment.auth.revokeClient")(
          function* (args) {
            yield* annotateEnvironmentRequest(args.endpoint.identifier);
            const session = yield* requireEnvironmentScope(AuthAccessWriteScope);
            const revoked = yield* serverAuth.revokeClientSession(
              session.sessionId,
              args.payload.sessionId,
            );
            return { revoked };
          },
          Effect.catchTags({
            ServerAuthForbiddenOperationError: () =>
              failEnvironmentOperationForbidden("current_session_revoke_not_allowed"),
          }),
          Effect.catchIf(EnvironmentAuth.isServerAuthInternalError, (error) =>
            failEnvironmentInternal("client_session_revoke_failed", error),
          ),
        ),
      )
      .handle(
        "approveConnectDevice",
        Effect.fn("environment.auth.approveConnectDevice")(
          function* (args) {
            yield* annotateEnvironmentRequest(args.endpoint.identifier);
            yield* requireEnvironmentScope(AuthAccessWriteScope);
            const approved = yield* serverAuth.approveConnectDevice(args.payload.pairingLinkId);
            return { approved };
          },
          Effect.catchIf(EnvironmentAuth.isServerAuthInternalError, (error) =>
            failEnvironmentInternal("connect_device_approve_failed", error),
          ),
        ),
      )
      .handle(
        "revokeConnectDevice",
        Effect.fn("environment.auth.revokeConnectDevice")(
          function* (args) {
            yield* annotateEnvironmentRequest(args.endpoint.identifier);
            yield* requireEnvironmentScope(AuthAccessWriteScope);
            const revoked = yield* serverAuth.revokeConnectDevice(args.payload.proofKeyThumbprint);
            return { revoked };
          },
          Effect.catchIf(EnvironmentAuth.isServerAuthInternalError, (error) =>
            failEnvironmentInternal("connect_device_revoke_failed", error),
          ),
        ),
      )
      .handle(
        "revokeOtherClients",
        Effect.fn("environment.auth.revokeOtherClients")(
          function* (args) {
            yield* annotateEnvironmentRequest(args.endpoint.identifier);
            const session = yield* requireEnvironmentScope(AuthAccessWriteScope);
            const revokedCount = yield* serverAuth.revokeOtherClientSessions(session.sessionId);
            return { revokedCount };
          },
          Effect.catchIf(EnvironmentAuth.isServerAuthInternalError, (error) =>
            failEnvironmentInternal("client_session_revoke_failed", error),
          ),
        ),
      )
      .handle(
        "enrollNamedTalkDevice",
        Effect.fn("environment.auth.enrollNamedTalkDevice")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          const session = yield* EnvironmentAuthenticatedPrincipal;
          if (!session.scopes.has(AuthOrchestrationReadScope)) {
            return yield* failEnvironmentScopeRequired(AuthOrchestrationReadScope);
          }
          if (!session.scopes.has(AuthOrchestrationOperateScope)) {
            return yield* failEnvironmentScopeRequired(AuthOrchestrationOperateScope);
          }
          if (Option.isNone(serverConfig) || Option.isNone(secretStore)) {
            return yield* failEnvironmentOperationForbidden("named_talk_enrollment_not_allowed");
          }
          const request = yield* HttpServerRequest.HttpServerRequest;
          const [ingress, proxyIngress] = yield* Effect.all([
            readCloudConnectNamedTalkIngressEvidence(secretStore, managedEndpointRuntime),
            readDevNamedTalkProxyIngressConfig(secretStore),
          ]);
          const admission = authorizePairedDeviceNamedTalkEnrollmentRequest({
            config: serverConfig.value,
            ingress,
            proxyIngress,
            session: {
              sessionId: session.sessionId,
              subject: session.subject,
              method: session.method,
              scopes: Array.from(session.scopes),
              ...(session.proofKeyThumbprint
                ? { proofKeyThumbprint: session.proofKeyThumbprint }
                : {}),
            },
            request: {
              remoteAddress: Option.getOrElse(request.remoteAddress, () => ""),
              peerAddress: Option.getOrElse(request.peerAddress, () => ""),
              headers: request.headers,
            },
          });
          if (!admission.allowed) {
            yield* Effect.logWarning("Paired Named Talk enrollment rejected", {
              environmentId: sessions.environmentId,
              subject: session.subject,
              sessionMethod: session.method,
              reason: admission.reason,
            });
            return yield* failEnvironmentOperationForbidden("named_talk_enrollment_not_allowed");
          }

          let verifiedThumbprint: string;
          if (session.method === "dpop-access-token") {
            if (!session.proofKeyThumbprint) {
              return yield* failEnvironmentOperationForbidden("named_talk_enrollment_not_allowed");
            }
            verifiedThumbprint = session.proofKeyThumbprint;
          } else {
            const rawAuthorization = request.headers.authorization ?? "";
            const bearerToken = rawAuthorization.startsWith("Bearer ")
              ? rawAuthorization.slice("Bearer ".length).trim()
              : "";
            if (!bearerToken) {
              return yield* failEnvironmentOperationForbidden("named_talk_enrollment_not_allowed");
            }
            verifiedThumbprint = yield* verifyRequestDpopProof({
              request,
              expectedAccessToken: bearerToken,
            }).pipe(
              Effect.catchIf(EnvironmentAuth.isServerAuthCredentialError, (error) =>
                appendDpopChallengeHeader.pipe(
                  Effect.andThen(
                    failEnvironmentAuthInvalid(
                      "invalid_credential",
                      EnvironmentAuth.serverAuthDpopFailureReason(error),
                    ),
                  ),
                ),
              ),
              Effect.catchIf(EnvironmentAuth.isServerAuthInternalError, (error) =>
                failEnvironmentInternal("named_talk_enrollment_failed", error),
              ),
            );
          }

          const store = secretStore.value;
          return yield* withNamedTalkSessionLock(
            store,
            session.sessionId,
            Effect.gen(function* () {
              const [activeSessions, grantState, preApprovalState, pendingState, nowMs] =
                yield* Effect.all([
                  sessions
                    .listActive()
                    .pipe(
                      Effect.catch((error) =>
                        failEnvironmentInternal("named_talk_enrollment_failed", error),
                      ),
                    ),
                  readDevNamedTalkPairedGrantState(store, session.sessionId).pipe(
                    Effect.catch((error) =>
                      failEnvironmentInternal("named_talk_enrollment_failed", error),
                    ),
                  ),
                  readDevNamedTalkPreApprovalState(store, session.sessionId).pipe(
                    Effect.catch((error) =>
                      failEnvironmentInternal("named_talk_enrollment_failed", error),
                    ),
                  ),
                  readDevNamedTalkPendingEnrollmentState(store, session.sessionId).pipe(
                    Effect.catch((error) =>
                      failEnvironmentInternal("named_talk_enrollment_failed", error),
                    ),
                  ),
                  Clock.currentTimeMillis,
                ]);

              const liveSession = activeSessions.find(
                (entry) => entry.sessionId === session.sessionId,
              );
              if (liveSession === undefined) {
                return yield* failEnvironmentAuthInvalid("invalid_credential");
              }
              if (
                liveSession.subject !== PAIRED_NAMED_TALK_SUBJECT ||
                !hasStrictPairedNamedTalkScopes(liveSession.scopes)
              ) {
                return yield* failEnvironmentOperationForbidden(
                  "named_talk_enrollment_not_allowed",
                );
              }

              // Never treat corrupt grant bytes as absent (a revoked or active grant could be masked).
              if (grantState.status === "corrupt") {
                return yield* failEnvironmentInternal(
                  "named_talk_enrollment_failed",
                  new Error("Corrupt paired Named Talk grant state."),
                );
              }
              if (preApprovalState.status === "corrupt") {
                yield* removeDevNamedTalkPreApprovalStrict(store, session.sessionId).pipe(
                  Effect.catch((error) =>
                    failEnvironmentInternal("named_talk_enrollment_failed", error),
                  ),
                );
              }
              if (pendingState.status === "corrupt") {
                yield* removeDevNamedTalkPendingEnrollmentStrict(store, session.sessionId).pipe(
                  Effect.catch((error) =>
                    failEnvironmentInternal("named_talk_enrollment_failed", error),
                  ),
                );
              }

              const existingGrant = grantState.status === "present" ? grantState.value : null;
              const preApproval =
                preApprovalState.status === "present" ? preApprovalState.value : null;
              const existingPending = pendingState.status === "present" ? pendingState.value : null;

              const existingGrantNotRevoked =
                existingGrant !== null &&
                (existingGrant.revokedAt === undefined || existingGrant.revokedAt === null);
              const existingGrantExpiresMs =
                existingGrant !== null ? Date.parse(existingGrant.expiresAt) : Number.NaN;
              const existingGrantActive =
                existingGrantNotRevoked &&
                Number.isFinite(existingGrantExpiresMs) &&
                existingGrantExpiresMs > nowMs &&
                existingGrant.environmentId === sessions.environmentId &&
                existingGrant.sessionId === session.sessionId;

              if (
                existingGrantActive &&
                existingGrant.proofKeyThumbprint === verifiedThumbprint &&
                existingGrant.allowedHost === admission.allowedHost &&
                existingGrant.ingressMode === admission.ingressMode &&
                (admission.ingressMode !== "attested-https-proxy" ||
                  existingGrant.ingressAttestationSha256 === admission.ingressAttestationSha256)
              ) {
                if (preApproval !== null) {
                  yield* removeDevNamedTalkPreApprovalStrict(store, session.sessionId).pipe(
                    Effect.catch((error) =>
                      failEnvironmentInternal("named_talk_enrollment_failed", error),
                    ),
                  );
                }
                yield* appendCredentialResponseHeaders;
                return {
                  status: "enrolled" as const,
                  host: existingGrant.allowedHost,
                  expiresAt: DateTime.makeUnsafe(existingGrantExpiresMs),
                };
              }

              const preApprovalExpiresMs =
                preApproval !== null ? Date.parse(preApproval.expiresAt) : Number.NaN;
              // Pre-approval is strictly single-use for initial enrollment (existingGrant === null).
              // It must NEVER overwrite an active, revoked, or expired grant.
              const hasValidPreApproval =
                existingGrant === null &&
                preApproval !== null &&
                preApproval.environmentId === sessions.environmentId &&
                preApproval.sessionId === session.sessionId &&
                Number.isFinite(preApprovalExpiresMs) &&
                preApprovalExpiresMs > nowMs;

              if (hasValidPreApproval) {
                const grantExpiresMs = Math.min(
                  nowMs + DEV_NAMED_TALK_PAIRED_GRANT_TTL_MS,
                  liveSession.expiresAt.epochMilliseconds,
                );
                if (grantExpiresMs <= nowMs) {
                  yield* removeDevNamedTalkPreApprovalStrict(store, session.sessionId).pipe(
                    Effect.ignore,
                  );
                  return yield* failEnvironmentOperationForbidden(
                    "named_talk_enrollment_not_allowed",
                  );
                }
                // Consume pre-approval and any pending record BEFORE publishing the grant.
                yield* removeDevNamedTalkPreApprovalStrict(store, session.sessionId).pipe(
                  Effect.catch((error) =>
                    failEnvironmentInternal("named_talk_enrollment_failed", error),
                  ),
                );
                if (existingPending !== null) {
                  yield* removeDevNamedTalkPendingEnrollmentStrict(store, session.sessionId).pipe(
                    Effect.catch((error) =>
                      failEnvironmentInternal("named_talk_enrollment_failed", error),
                    ),
                  );
                }
                yield* writeDevNamedTalkPairedGrant(store, {
                  version: 1,
                  environmentId: sessions.environmentId,
                  sessionId: session.sessionId,
                  proofKeyThumbprint: verifiedThumbprint,
                  allowedHost: admission.allowedHost,
                  ingressMode: admission.ingressMode,
                  ...(admission.ingressAttestationSha256
                    ? { ingressAttestationSha256: admission.ingressAttestationSha256 }
                    : {}),
                  expiresAt: IsoDateTime.make(
                    DateTime.formatIso(DateTime.makeUnsafe(grantExpiresMs)),
                  ),
                }).pipe(
                  Effect.catch((error) =>
                    failEnvironmentInternal("named_talk_enrollment_failed", error),
                  ),
                );
                yield* appendCredentialResponseHeaders;
                return {
                  status: "enrolled" as const,
                  host: admission.allowedHost,
                  expiresAt: DateTime.makeUnsafe(grantExpiresMs),
                };
              }

              if (preApproval !== null) {
                yield* removeDevNamedTalkPreApprovalStrict(store, session.sessionId).pipe(
                  Effect.catch((error) =>
                    failEnvironmentInternal("named_talk_enrollment_failed", error),
                  ),
                );
              }

              if (args.payload.requestOwnerApproval === false) {
                yield* appendCredentialResponseHeaders;
                return { status: "not_preapproved" as const };
              }

              const isKeyRotation =
                existingGrantActive && existingGrant.proofKeyThumbprint !== verifiedThumbprint;
              const previousProofKeyThumbprint = isKeyRotation
                ? existingGrant.proofKeyThumbprint
                : undefined;

              const existingPendingExpiresMs =
                existingPending !== null ? Date.parse(existingPending.expiresAt) : Number.NaN;
              if (
                existingPending !== null &&
                Number.isFinite(existingPendingExpiresMs) &&
                existingPendingExpiresMs > nowMs &&
                existingPending.environmentId === sessions.environmentId &&
                existingPending.sessionId === session.sessionId &&
                existingPending.proofKeyThumbprint === verifiedThumbprint &&
                existingPending.allowedHost === admission.allowedHost &&
                existingPending.ingressMode === admission.ingressMode &&
                existingPending.isKeyRotation === isKeyRotation &&
                existingPending.previousProofKeyThumbprint === previousProofKeyThumbprint &&
                (admission.ingressMode !== "attested-https-proxy" ||
                  existingPending.ingressAttestationSha256 === admission.ingressAttestationSha256)
              ) {
                yield* appendCredentialResponseHeaders;
                return {
                  status: "pending_owner_approval" as const,
                  enrollmentId: existingPending.enrollmentId,
                  verificationCode: existingPending.verificationCode,
                  host: existingPending.allowedHost,
                  expiresAt: DateTime.makeUnsafe(existingPendingExpiresMs),
                  isKeyRotation: existingPending.isKeyRotation,
                };
              }

              const enrollmentId = generateNamedTalkEnrollmentId();
              const verificationCode = deriveNamedTalkVerificationCode({
                environmentId: sessions.environmentId,
                sessionId: session.sessionId,
                proofKeyThumbprint: verifiedThumbprint,
                enrollmentId,
              });
              const pendingExpiresMs = nowMs + DEV_NAMED_TALK_PENDING_ENROLLMENT_TTL_MS;
              yield* writeDevNamedTalkPendingEnrollment(store, {
                version: 1,
                enrollmentId,
                verificationCode,
                environmentId: sessions.environmentId,
                sessionId: session.sessionId,
                proofKeyThumbprint: verifiedThumbprint,
                allowedHost: admission.allowedHost,
                ingressMode: admission.ingressMode,
                ...(admission.ingressAttestationSha256
                  ? { ingressAttestationSha256: admission.ingressAttestationSha256 }
                  : {}),
                createdAt: IsoDateTime.make(DateTime.formatIso(DateTime.makeUnsafe(nowMs))),
                expiresAt: IsoDateTime.make(
                  DateTime.formatIso(DateTime.makeUnsafe(pendingExpiresMs)),
                ),
                isKeyRotation,
                ...(previousProofKeyThumbprint ? { previousProofKeyThumbprint } : {}),
              }).pipe(
                Effect.catch((error) =>
                  failEnvironmentInternal("named_talk_enrollment_failed", error),
                ),
              );
              yield* appendCredentialResponseHeaders;
              return {
                status: "pending_owner_approval" as const,
                enrollmentId,
                verificationCode,
                host: admission.allowedHost,
                expiresAt: DateTime.makeUnsafe(pendingExpiresMs),
                isKeyRotation,
              };
            }),
          );
        }),
      )
      .handle(
        "listNamedTalkDevices",
        Effect.fn("environment.auth.listNamedTalkDevices")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          const session = yield* requireEnvironmentScope(AuthAccessWriteScope);
          if (Option.isNone(serverConfig) || Option.isNone(secretStore)) {
            return yield* failEnvironmentOperationForbidden("named_talk_management_not_allowed");
          }
          const request = yield* HttpServerRequest.HttpServerRequest;
          const ownerAdmission = authorizeLocalOwnerNamedTalkManagementRequest({
            config: serverConfig.value,
            session: {
              subject: session.subject,
            },
            request: {
              remoteAddress: Option.getOrElse(request.remoteAddress, () => ""),
              peerAddress: Option.getOrElse(request.peerAddress, () => ""),
              headers: request.headers,
            },
          });
          if (!ownerAdmission.allowed) {
            return yield* failEnvironmentOperationForbidden("named_talk_management_not_allowed");
          }
          const activeSessions = yield* sessions
            .listActive()
            .pipe(
              Effect.catch((error) =>
                failEnvironmentInternal("named_talk_devices_load_failed", error),
              ),
            );
          const pairedSessions = activeSessions.filter(
            (entry) =>
              entry.subject === PAIRED_NAMED_TALK_SUBJECT &&
              hasStrictPairedNamedTalkScopes(entry.scopes),
          );
          const store = secretStore.value;
          const devices: Array<AuthNamedTalkPairedDeviceState> = [];
          for (const paired of pairedSessions) {
            const [grant, pending, nowMs] = yield* withNamedTalkSessionLock(
              store,
              paired.sessionId,
              Effect.all([
                readDevNamedTalkPairedGrant(secretStore, paired.sessionId),
                readDevNamedTalkPendingEnrollment(store, paired.sessionId),
                Clock.currentTimeMillis,
              ]),
            );
            const validGrant =
              grant !== null &&
              grant.environmentId === sessions.environmentId &&
              grant.sessionId === paired.sessionId
                ? grant
                : null;
            const pendingExpiresMs = pending !== null ? Date.parse(pending.expiresAt) : Number.NaN;
            const validPending =
              pending !== null &&
              pending.environmentId === sessions.environmentId &&
              pending.sessionId === paired.sessionId &&
              Number.isFinite(pendingExpiresMs) &&
              pendingExpiresMs > nowMs
                ? pending
                : null;
            if (validGrant === null && validPending === null) {
              continue;
            }
            const grantRevoked =
              validGrant !== null &&
              validGrant.revokedAt !== undefined &&
              validGrant.revokedAt !== null;
            const grantExpiresMs =
              validGrant !== null ? Date.parse(validGrant.expiresAt) : Number.NaN;
            const grantActive =
              validGrant !== null &&
              !grantRevoked &&
              Number.isFinite(grantExpiresMs) &&
              grantExpiresMs > nowMs;
            const status: AuthNamedTalkPairedDeviceState["status"] = grantActive
              ? "active"
              : validPending !== null
                ? "pending_approval"
                : grantRevoked
                  ? "revoked"
                  : "expired";
            const allowedHost = validGrant?.allowedHost ?? validPending!.allowedHost;
            const ingressMode = validGrant?.ingressMode ?? validPending!.ingressMode;
            devices.push({
              sessionId: paired.sessionId,
              status,
              allowedHost,
              ingressMode,
              ...(validGrant !== null && Number.isFinite(grantExpiresMs)
                ? { grantExpiresAt: DateTime.makeUnsafe(grantExpiresMs) }
                : {}),
              ...(validGrant?.revokedAt
                ? { grantRevokedAt: DateTime.makeUnsafe(validGrant.revokedAt) }
                : {}),
              ...(validPending !== null
                ? {
                    pendingEnrollment: {
                      enrollmentId: validPending.enrollmentId,
                      verificationCode: validPending.verificationCode,
                      allowedHost: validPending.allowedHost,
                      ingressMode: validPending.ingressMode,
                      createdAt: DateTime.makeUnsafe(validPending.createdAt),
                      expiresAt: DateTime.makeUnsafe(pendingExpiresMs),
                      isKeyRotation: validPending.isKeyRotation,
                    },
                  }
                : {}),
            });
          }
          yield* appendCredentialResponseHeaders;
          const route = temporaryTalkRoutes.activeRoute(session.sessionId);
          return {
            ownerAuthorized: true,
            ...(route
              ? {
                  temporaryTalkRoute: {
                    id: route.id,
                    origin: route.origin,
                    expiresAt: DateTime.makeUnsafe(route.expiresAt),
                  },
                }
              : {}),
            devices,
          };
        }),
      )
      .handle(
        "approveNamedTalkDevice",
        Effect.fn("environment.auth.approveNamedTalkDevice")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          const session = yield* requireEnvironmentScope(AuthAccessWriteScope);
          if (Option.isNone(serverConfig) || Option.isNone(secretStore)) {
            return yield* failEnvironmentOperationForbidden("named_talk_management_not_allowed");
          }
          const request = yield* HttpServerRequest.HttpServerRequest;
          const ownerAdmission = authorizeLocalOwnerNamedTalkManagementRequest({
            config: serverConfig.value,
            session: {
              subject: session.subject,
            },
            request: {
              remoteAddress: Option.getOrElse(request.remoteAddress, () => ""),
              peerAddress: Option.getOrElse(request.peerAddress, () => ""),
              headers: request.headers,
            },
          });
          if (!ownerAdmission.allowed) {
            return yield* failEnvironmentOperationForbidden("named_talk_management_not_allowed");
          }
          const store = secretStore.value;
          return yield* withNamedTalkSessionLock(
            store,
            args.payload.sessionId,
            Effect.gen(function* () {
              const [activeSessions, pendingState, grantState, nowMs] = yield* Effect.all([
                sessions
                  .listActive()
                  .pipe(
                    Effect.catch((error) =>
                      failEnvironmentInternal("named_talk_device_update_failed", error),
                    ),
                  ),
                readDevNamedTalkPendingEnrollmentState(store, args.payload.sessionId).pipe(
                  Effect.catch((error) =>
                    failEnvironmentInternal("named_talk_device_update_failed", error),
                  ),
                ),
                readDevNamedTalkPairedGrantState(store, args.payload.sessionId).pipe(
                  Effect.catch((error) =>
                    failEnvironmentInternal("named_talk_device_update_failed", error),
                  ),
                ),
                Clock.currentTimeMillis,
              ]);
              const targetSession = activeSessions.find(
                (entry) => entry.sessionId === args.payload.sessionId,
              );
              if (
                targetSession === undefined ||
                targetSession.subject !== PAIRED_NAMED_TALK_SUBJECT ||
                !hasStrictPairedNamedTalkScopes(targetSession.scopes)
              ) {
                return yield* failEnvironmentOperationForbidden(
                  "named_talk_enrollment_not_allowed",
                );
              }
              if (grantState.status === "corrupt") {
                return yield* failEnvironmentInternal(
                  "named_talk_device_update_failed",
                  new Error("Corrupt paired Named Talk grant state."),
                );
              }
              if (pendingState.status === "corrupt") {
                yield* removeDevNamedTalkPendingEnrollmentStrict(
                  store,
                  targetSession.sessionId,
                ).pipe(Effect.ignore);
                return yield* failEnvironmentOperationForbidden("named_talk_enrollment_not_found");
              }
              const pending = pendingState.status === "present" ? pendingState.value : null;
              const pendingExpiresMs =
                pending !== null ? Date.parse(pending.expiresAt) : Number.NaN;
              if (
                pending === null ||
                pending.enrollmentId !== args.payload.enrollmentId ||
                pending.environmentId !== sessions.environmentId ||
                pending.sessionId !== args.payload.sessionId ||
                !Number.isFinite(pendingExpiresMs) ||
                pendingExpiresMs <= nowMs
              ) {
                if (
                  pending !== null &&
                  (!Number.isFinite(pendingExpiresMs) || pendingExpiresMs <= nowMs)
                ) {
                  yield* removeDevNamedTalkPendingEnrollmentStrict(
                    store,
                    targetSession.sessionId,
                  ).pipe(Effect.ignore);
                }
                return yield* failEnvironmentOperationForbidden("named_talk_enrollment_not_found");
              }

              const existingGrant = grantState.status === "present" ? grantState.value : null;
              const existingGrantNotRevoked =
                existingGrant !== null &&
                (existingGrant.revokedAt === undefined || existingGrant.revokedAt === null);
              const existingGrantExpiresMs =
                existingGrant !== null ? Date.parse(existingGrant.expiresAt) : Number.NaN;
              const existingGrantActive =
                existingGrantNotRevoked &&
                Number.isFinite(existingGrantExpiresMs) &&
                existingGrantExpiresMs > nowMs &&
                existingGrant.environmentId === sessions.environmentId &&
                existingGrant.sessionId === targetSession.sessionId;

              // Validate rotation / non-rotation transition against the current grant state.
              if (pending.isKeyRotation) {
                if (
                  !existingGrantActive ||
                  (pending.previousProofKeyThumbprint !== undefined &&
                    existingGrant.proofKeyThumbprint !== pending.previousProofKeyThumbprint)
                ) {
                  yield* removeDevNamedTalkPendingEnrollmentStrict(
                    store,
                    targetSession.sessionId,
                  ).pipe(Effect.ignore);
                  return yield* failEnvironmentOperationForbidden(
                    "named_talk_enrollment_not_found",
                  );
                }
              } else if (
                existingGrantActive &&
                existingGrant.proofKeyThumbprint !== pending.proofKeyThumbprint
              ) {
                // A non-rotation pending enrollment must never silently rotate an active key.
                yield* removeDevNamedTalkPendingEnrollmentStrict(
                  store,
                  targetSession.sessionId,
                ).pipe(Effect.ignore);
                return yield* failEnvironmentOperationForbidden("named_talk_enrollment_not_found");
              }

              const grantExpiresMs = Math.min(
                nowMs + DEV_NAMED_TALK_PAIRED_GRANT_TTL_MS,
                targetSession.expiresAt.epochMilliseconds,
              );
              if (grantExpiresMs <= nowMs) {
                return yield* failEnvironmentOperationForbidden(
                  "named_talk_enrollment_not_allowed",
                );
              }

              // Consume the pending enrollment & any pre-approval BEFORE writing the grant.
              yield* removeDevNamedTalkPendingEnrollmentStrict(store, targetSession.sessionId).pipe(
                Effect.catch((error) =>
                  failEnvironmentInternal("named_talk_device_update_failed", error),
                ),
              );
              yield* removeDevNamedTalkPreApprovalStrict(store, targetSession.sessionId).pipe(
                Effect.catch((error) =>
                  failEnvironmentInternal("named_talk_device_update_failed", error),
                ),
              );
              yield* writeDevNamedTalkPairedGrant(store, {
                version: 1,
                environmentId: sessions.environmentId,
                sessionId: targetSession.sessionId,
                proofKeyThumbprint: pending.proofKeyThumbprint,
                allowedHost: pending.allowedHost,
                ingressMode: pending.ingressMode,
                ...(pending.ingressAttestationSha256
                  ? { ingressAttestationSha256: pending.ingressAttestationSha256 }
                  : {}),
                expiresAt: IsoDateTime.make(
                  DateTime.formatIso(DateTime.makeUnsafe(grantExpiresMs)),
                ),
              }).pipe(
                Effect.catch((error) =>
                  failEnvironmentInternal("named_talk_device_update_failed", error),
                ),
              );
              yield* appendCredentialResponseHeaders;
              return {
                approved: true as const,
                sessionId: targetSession.sessionId,
                allowedHost: pending.allowedHost,
                ingressMode: pending.ingressMode,
                expiresAt: DateTime.makeUnsafe(grantExpiresMs),
              };
            }),
          );
        }),
      )
      .handle(
        "revokeNamedTalkDevice",
        Effect.fn("environment.auth.revokeNamedTalkDevice")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          const session = yield* requireEnvironmentScope(AuthAccessWriteScope);
          if (Option.isNone(serverConfig) || Option.isNone(secretStore)) {
            return yield* failEnvironmentOperationForbidden("named_talk_management_not_allowed");
          }
          const request = yield* HttpServerRequest.HttpServerRequest;
          const ownerAdmission = authorizeLocalOwnerNamedTalkManagementRequest({
            config: serverConfig.value,
            session: {
              subject: session.subject,
            },
            request: {
              remoteAddress: Option.getOrElse(request.remoteAddress, () => ""),
              peerAddress: Option.getOrElse(request.peerAddress, () => ""),
              headers: request.headers,
            },
          });
          if (!ownerAdmission.allowed) {
            return yield* failEnvironmentOperationForbidden("named_talk_management_not_allowed");
          }
          const nowMs = yield* Clock.currentTimeMillis;
          const revoked = yield* revokeDevNamedTalkStateForSession(
            secretStore.value,
            args.payload.sessionId,
            IsoDateTime.make(DateTime.formatIso(DateTime.makeUnsafe(nowMs))),
          ).pipe(
            Effect.catch((error) =>
              failEnvironmentInternal("named_talk_device_update_failed", error),
            ),
          );
          yield* appendCredentialResponseHeaders;
          return { revoked };
        }),
      );
  }),
);
