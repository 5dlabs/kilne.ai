// oxlint-disable-next-line effecttsgo/node-builtin-import -- Test HTTP/attestation helpers.
import * as NodeCrypto from "node:crypto";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Test HTTP client for real loopback peer checks.
import * as NodeHttp from "node:http";
import * as NodePlatformCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  AuthAccessTokenType,
  AuthEnvironmentBootstrapTokenType,
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthStandardClientScopes,
  AuthTokenExchangeGrantType,
  EnvironmentHttpApi,
  IsoDateTime,
} from "@t3tools/contracts";
import { expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServer from "effect/http/HttpServer";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import type * as NetAddress from "effect/net/NetAddress";

import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import {
  authorizePairedDeviceNamedTalkRequest,
  DEV_NAMED_TALK_INGRESS_ATTESTATION_HEADER,
  DEV_NAMED_TALK_PAIRED_GRANT_PREFIX,
  DEV_NAMED_TALK_PROXY_INGRESS_SECRET_KEY,
  devNamedTalkPairedGrantSecretKey,
  devNamedTalkPendingEnrollmentSecretKey,
  PAIRED_NAMED_TALK_SUBJECT,
} from "../voice/NamedLiveKitTalk.ts";
import {
  readDevNamedTalkPairedGrant,
  readDevNamedTalkPendingEnrollment,
  writeDevNamedTalkPendingEnrollment,
} from "../voice/namedTalkIngress.ts";
import { makeDpopKey } from "./dpop.testkit.ts";
import * as EnvironmentAuth from "./EnvironmentAuth.ts";
import * as AuthHttp from "./http.ts";
import * as ServerSecretStore from "./ServerSecretStore.ts";
import * as SessionStore from "./SessionStore.ts";

class AuthTestApi extends HttpApi.make("environment").add(EnvironmentHttpApi.groups.auth) {}

const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

const rawLoopbackRequest = (input: {
  readonly port: number;
  readonly method: "GET" | "POST";
  readonly path: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: string;
}): Promise<{
  readonly status: number;
  readonly headers: NodeHttp.IncomingHttpHeaders;
  readonly body: string;
}> =>
  new Promise((resolve, reject) => {
    const req = NodeHttp.request(
      {
        host: "127.0.0.1",
        port: input.port,
        method: input.method,
        path: input.path,
        headers: input.headers,
      },
      (res) => {
        let body = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => {
          body += chunk;
        });
        res.on("end", () =>
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body,
          }),
        );
      },
    );
    req.on("error", reject);
    if (input.body !== undefined) {
      req.write(input.body);
    }
    req.end();
  });

const layerDesktopDevConfig = Layer.effect(
  ServerConfig.ServerConfig,
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig;
    return {
      ...config,
      mode: "desktop",
      devUrl: new URL("http://127.0.0.1:5173"),
      devAuthToken: Redacted.make("reusable-desktop-dev-token-that-is-long-enough"),
    } satisfies ServerConfig.ServerConfig["Service"];
  }),
).pipe(
  Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "t3-named-talk-enroll-test-" })),
);

it.effect(
  "enforces automatic verified-key enrollment on opt-in pairing, owner approval on legacy pairing & key rotation, revocation, and fail-closed ingress/DPoP",
  () =>
    Effect.gen(function* () {
      const config = yield* ServerConfig.ServerConfig;
      const sharedConfigLayer = Layer.succeed(ServerConfig.ServerConfig, config);
      const sharedStorage = Layer.mergeAll(
        ManagedPolicy.layerTest(),
        SqlitePersistence.layerMemory,
        ServerSecretStore.layer,
        ServerEnvironment.layerIdentity,
      ).pipe(
        Layer.provideMerge(sharedConfigLayer),
        Layer.provideMerge(NodeServices.layer),
        Layer.provideMerge(NodePlatformCrypto.layer),
      );
      const sharedAuth = EnvironmentAuth.layer.pipe(Layer.provideMerge(sharedStorage));

      yield* Effect.gen(function* () {
        const auth = yield* EnvironmentAuth.EnvironmentAuth;
        const secretStore = yield* ServerSecretStore.ServerSecretStore;
        const sessionStore = yield* SessionStore.SessionStore;

        const httpLayer = HttpRouter.serve(
          HttpApiBuilder.layer(AuthTestApi).pipe(
            Layer.provide(AuthHttp.layer),
            Layer.provide(AuthHttp.layerAuthenticatedAuth),
            Layer.provide(
              Layer.mergeAll(
                Layer.succeed(EnvironmentAuth.EnvironmentAuth, auth),
                Layer.succeed(SessionStore.SessionStore, sessionStore),
                Layer.succeed(ServerSecretStore.ServerSecretStore, secretStore),
                Layer.succeed(ServerConfig.ServerConfig, config),
                NodeServices.layer,
                NodePlatformCrypto.layer,
              ),
            ),
          ),
          { disableLogger: true },
        ).pipe(
          Layer.provideMerge(NodeHttpServer.layerTest),
          Layer.provide(Layer.mergeAll(NodeServices.layer, NodePlatformCrypto.layer)),
        );

        yield* Effect.gen(function* () {
          const httpServer = yield* HttpServer.HttpServer;
          const port = (httpServer.address as NetAddress.InetAddress).port;

          const allowedHost = "mini.example.ts.net";
          const attestationSecret = "synthetic-local-proxy-attestation-secret-1234";
          const attestationSha256 = NodeCrypto.createHash("sha256")
            .update(attestationSecret)
            .digest("hex");

          // Configure local server attested HTTPS proxy ingress fixture (no external tunnel/service).
          yield* secretStore.set(
            DEV_NAMED_TALK_PROXY_INGRESS_SECRET_KEY,
            new TextEncoder().encode(
              JSON.stringify({
                version: 1,
                allowedHosts: [allowedHost],
                ingressAttestationSha256: attestationSha256,
              }),
            ),
          );

          const desktopOwner = yield* auth.issueSession({
            subject: "desktop-bootstrap",
            scopes: AuthStandardClientScopes,
          });
          const nonDesktopAdmin = yield* auth.issueSession({
            subject: "cli-issued-session",
            scopes: AuthStandardClientScopes,
          });

          const localOwnerHeaders = {
            host: `127.0.0.1:${port}`,
            "content-type": "application/json",
            authorization: `Bearer ${desktopOwner.token}`,
          };
          const attestedHttpsIngressHeaders = {
            host: allowedHost,
            "x-forwarded-proto": "https",
            "x-forwarded-host": allowedHost,
            [DEV_NAMED_TALK_INGRESS_ATTESTATION_HEADER]: attestationSecret,
          };

          const enrollPath = "/api/auth/named-talk/enroll";
          const enrollUrl = `https://${allowedHost}${enrollPath}`;
          const mintPath = "/api/auth/websocket-ticket/voice-named-talk";
          const mintUrl = `https://${allowedHost}${mintPath}`;
          const now = yield* DateTime.now;
          const iat = Math.floor(now.epochMilliseconds / 1_000);

          // 1. Pairing opt-in gate checks (explicit local desktop owner + narrow scopes only)
          const broadOptInRes = yield* Effect.promise(() =>
            rawLoopbackRequest({
              port,
              method: "POST",
              path: "/api/auth/pairing-token",
              headers: localOwnerHeaders,
              body: encodeJson({
                label: "Too broad",
                scopes: AuthStandardClientScopes,
                namedTalkEnrollment: true,
              }),
            }),
          );
          expect(broadOptInRes.status).toBe(403);
          expect(JSON.parse(broadOptInRes.body)).toMatchObject({
            reason: "named_talk_management_not_allowed",
          });

          const readOnlyOptInRes = yield* Effect.promise(() =>
            rawLoopbackRequest({
              port,
              method: "POST",
              path: "/api/auth/pairing-token",
              headers: localOwnerHeaders,
              body: encodeJson({
                label: "Read only",
                scopes: [AuthOrchestrationReadScope],
                namedTalkEnrollment: true,
              }),
            }),
          );
          expect(readOnlyOptInRes.status).toBe(403);

          const proxiedOwnerOptInRes = yield* Effect.promise(() =>
            rawLoopbackRequest({
              port,
              method: "POST",
              path: "/api/auth/pairing-token",
              headers: {
                ...localOwnerHeaders,
                "x-forwarded-for": "203.0.113.9",
              },
              body: encodeJson({
                label: "Proxied attempt",
                scopes: [AuthOrchestrationReadScope, AuthOrchestrationOperateScope],
                namedTalkEnrollment: true,
              }),
            }),
          );
          expect(proxiedOwnerOptInRes.status).toBe(403);

          const nonDesktopOptInRes = yield* Effect.promise(() =>
            rawLoopbackRequest({
              port,
              method: "POST",
              path: "/api/auth/pairing-token",
              headers: {
                ...localOwnerHeaders,
                authorization: `Bearer ${nonDesktopAdmin.token}`,
              },
              body: encodeJson({
                label: "Non desktop",
                scopes: [AuthOrchestrationReadScope, AuthOrchestrationOperateScope],
                namedTalkEnrollment: true,
              }),
            }),
          );
          expect(nonDesktopOptInRes.status).toBe(403);

          // Valid explicit local-owner opt-in pairing link with narrow thread-only scopes:
          const optInLinkRes = yield* Effect.promise(() =>
            rawLoopbackRequest({
              port,
              method: "POST",
              path: "/api/auth/pairing-token",
              headers: localOwnerHeaders,
              body: encodeJson({
                label: "Jonathan iPhone",
                scopes: [AuthOrchestrationReadScope, AuthOrchestrationOperateScope],
                namedTalkEnrollment: true,
              }),
            }),
          );
          expect(optInLinkRes.status).toBe(200);
          const optInLink = JSON.parse(optInLinkRes.body) as { id: string; credential: string };

          // 2. Redeem opt-in pairing link -> automatic verified device-key enrollment on connect
          const tokenExchangeRes = yield* Effect.promise(() =>
            rawLoopbackRequest({
              port,
              method: "POST",
              path: "/oauth/token",
              headers: {
                ...attestedHttpsIngressHeaders,
                "content-type": "application/x-www-form-urlencoded",
              },
              body: new URLSearchParams({
                grant_type: AuthTokenExchangeGrantType,
                subject_token: optInLink.credential,
                subject_token_type: AuthEnvironmentBootstrapTokenType,
                requested_token_type: AuthAccessTokenType,
              }).toString(),
            }),
          );
          expect(tokenExchangeRes.status).toBe(200);
          const tokenPayload = JSON.parse(tokenExchangeRes.body) as { access_token: string };
          expect(tokenPayload.access_token.length).toBeGreaterThan(10);

          const phoneKeyA = makeDpopKey();
          const attackerKey = makeDpopKey();

          // Missing DPoP proof on /enroll fails closed (401 + WWW-Authenticate: DPoP).
          const missingDpopEnrollRes = yield* Effect.promise(() =>
            rawLoopbackRequest({
              port,
              method: "POST",
              path: enrollPath,
              headers: {
                ...attestedHttpsIngressHeaders,
                "content-type": "application/json",
                authorization: `Bearer ${tokenPayload.access_token}`,
              },
              body: encodeJson({ requestOwnerApproval: false }),
            }),
          );
          expect(missingDpopEnrollRes.status).toBe(401);
          expect(missingDpopEnrollRes.headers["www-authenticate"]).toBe("DPoP");

          // Wrong ingress (plaintext http) fails closed (403).
          const insecureEnrollRes = yield* Effect.promise(() =>
            rawLoopbackRequest({
              port,
              method: "POST",
              path: enrollPath,
              headers: {
                host: allowedHost,
                "x-forwarded-proto": "http",
                "x-forwarded-host": allowedHost,
                [DEV_NAMED_TALK_INGRESS_ATTESTATION_HEADER]: attestationSecret,
                "content-type": "application/json",
                authorization: `Bearer ${tokenPayload.access_token}`,
                dpop: phoneKeyA.sign({
                  method: "POST",
                  url: `http://${allowedHost}${enrollPath}`,
                  token: tokenPayload.access_token,
                  iat,
                }),
              },
              body: encodeJson({ requestOwnerApproval: false }),
            }),
          );
          expect(insecureEnrollRes.status).toBe(403);

          // Valid live ES256 DPoP proof over attested HTTPS consumes pre-approval -> enrolled!
          const enrollProofA = phoneKeyA.sign({
            method: "POST",
            url: enrollUrl,
            token: tokenPayload.access_token,
            iat,
          });
          const autoEnrollRes = yield* Effect.promise(() =>
            rawLoopbackRequest({
              port,
              method: "POST",
              path: enrollPath,
              headers: {
                ...attestedHttpsIngressHeaders,
                "content-type": "application/json",
                authorization: `Bearer ${tokenPayload.access_token}`,
                dpop: enrollProofA,
              },
              body: encodeJson({ requestOwnerApproval: false }),
            }),
          );
          expect(autoEnrollRes.status).toBe(200);
          expect(JSON.parse(autoEnrollRes.body)).toMatchObject({
            status: "enrolled",
            host: allowedHost,
          });

          // Replaying the same DPoP proof fails closed (401 replay).
          const replayEnrollRes = yield* Effect.promise(() =>
            rawLoopbackRequest({
              port,
              method: "POST",
              path: enrollPath,
              headers: {
                ...attestedHttpsIngressHeaders,
                "content-type": "application/json",
                authorization: `Bearer ${tokenPayload.access_token}`,
                dpop: enrollProofA,
              },
              body: encodeJson({ requestOwnerApproval: false }),
            }),
          );
          expect(replayEnrollRes.status).toBe(401);
          expect(JSON.parse(replayEnrollRes.body)).toMatchObject({
            dpopFailureReason: "replay",
          });

          // Immediately mints dedicated one-use voice-named-talk ticket with bound phoneKeyA:
          const mintRes = yield* Effect.promise(() =>
            rawLoopbackRequest({
              port,
              method: "POST",
              path: mintPath,
              headers: {
                ...attestedHttpsIngressHeaders,
                authorization: `Bearer ${tokenPayload.access_token}`,
                dpop: phoneKeyA.sign({
                  method: "POST",
                  url: mintUrl,
                  token: tokenPayload.access_token,
                  iat,
                }),
              },
            }),
          );
          expect(mintRes.status).toBe(200);
          const { ticket } = JSON.parse(mintRes.body) as { ticket: string };

          // Ticket is bound to phoneKeyA's thumbprint and strictly single-use:
          const wsUpgradeBaseUrl = `https://${allowedHost}/ws/voice-realtime`;
          const makeWsUpgradeRequest = (key: ReturnType<typeof makeDpopKey>) => {
            const dpop = key.sign({
              method: "GET",
              url: wsUpgradeBaseUrl,
              token: ticket,
              iat,
            });
            const url = new URL(wsUpgradeBaseUrl);
            url.searchParams.set("wsTicket", ticket);
            url.searchParams.set("dpop", dpop);
            return HttpServerRequest.fromWeb(
              new Request(url.toString(), {
                method: "GET",
                headers: {
                  host: allowedHost,
                  "x-forwarded-proto": "https",
                },
              }),
            );
          };

          const wrongKeyConsume = yield* Effect.result(
            auth.authenticateWebSocketUpgrade(
              makeWsUpgradeRequest(attackerKey),
              "voice-named-talk",
            ),
          );
          expect(wrongKeyConsume._tag).toBe("Failure");

          const firstConsume = yield* auth.authenticateWebSocketUpgrade(
            makeWsUpgradeRequest(phoneKeyA),
            "voice-named-talk",
          );
          expect(firstConsume.subject).toBe(PAIRED_NAMED_TALK_SUBJECT);
          expect(firstConsume.webSocketTicket?.audience).toBe("voice-named-talk");

          const replayTicketConsume = yield* Effect.result(
            auth.authenticateWebSocketUpgrade(makeWsUpgradeRequest(phoneKeyA), "voice-named-talk"),
          );
          expect(replayTicketConsume._tag).toBe("Failure");

          // 3. Key rotation never silently overwrites; requires explicit local-owner approval
          const phoneKeyB = makeDpopKey();
          const rotateEnrollRes = yield* Effect.promise(() =>
            rawLoopbackRequest({
              port,
              method: "POST",
              path: enrollPath,
              headers: {
                ...attestedHttpsIngressHeaders,
                "content-type": "application/json",
                authorization: `Bearer ${tokenPayload.access_token}`,
                dpop: phoneKeyB.sign({
                  method: "POST",
                  url: enrollUrl,
                  token: tokenPayload.access_token,
                  iat,
                }),
              },
              body: encodeJson({ requestOwnerApproval: true }),
            }),
          );
          expect(rotateEnrollRes.status).toBe(200);
          const rotatePending = JSON.parse(rotateEnrollRes.body) as {
            status: string;
            enrollmentId: string;
            verificationCode: string;
            isKeyRotation: boolean;
          };
          expect(rotatePending.status).toBe("pending_owner_approval");
          expect(rotatePending.isKeyRotation).toBe(true);
          expect(rotatePending.verificationCode).toMatch(/^[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}$/);

          // Before owner approves rotation, phoneKeyB is still rejected and phoneKeyA still works:
          const preRotateMintB = yield* Effect.promise(() =>
            rawLoopbackRequest({
              port,
              method: "POST",
              path: mintPath,
              headers: {
                ...attestedHttpsIngressHeaders,
                authorization: `Bearer ${tokenPayload.access_token}`,
                dpop: phoneKeyB.sign({
                  method: "POST",
                  url: mintUrl,
                  token: tokenPayload.access_token,
                  iat,
                }),
              },
            }),
          );
          expect(preRotateMintB.status).toBe(401);
          expect(JSON.parse(preRotateMintB.body)).toMatchObject({
            dpopFailureReason: "key_mismatch",
          });

          // Paired device cannot self-approve or list pending verification codes:
          const remoteListRes = yield* Effect.promise(() =>
            rawLoopbackRequest({
              port,
              method: "GET",
              path: "/api/auth/named-talk/devices",
              headers: {
                ...attestedHttpsIngressHeaders,
                authorization: `Bearer ${tokenPayload.access_token}`,
              },
            }),
          );
          expect(remoteListRes.status).toBe(403);

          // Local desktop owner sees pending rotation with matching verification code & NO raw thumbprint:
          const ownerListRes = yield* Effect.promise(() =>
            rawLoopbackRequest({
              port,
              method: "GET",
              path: "/api/auth/named-talk/devices",
              headers: localOwnerHeaders,
            }),
          );
          expect(ownerListRes.status).toBe(200);
          expect(ownerListRes.body).not.toContain(phoneKeyA.thumbprint);
          expect(ownerListRes.body).not.toContain(phoneKeyB.thumbprint);
          expect(ownerListRes.body).not.toContain(attestationSha256);
          const ownerList = JSON.parse(ownerListRes.body) as {
            ownerAuthorized: boolean;
            devices: Array<{
              sessionId: string;
              status: string;
              pendingEnrollment?: { enrollmentId: string; verificationCode: string };
            }>;
          };
          expect(ownerList.ownerAuthorized).toBe(true);
          const rotatedDevice = ownerList.devices.find(
            (d) => d.pendingEnrollment?.enrollmentId === rotatePending.enrollmentId,
          );
          expect(rotatedDevice).toBeDefined();
          expect(rotatedDevice?.pendingEnrollment?.verificationCode).toBe(
            rotatePending.verificationCode,
          );

          // Approve rotation as local desktop owner:
          const approveRotateRes = yield* Effect.promise(() =>
            rawLoopbackRequest({
              port,
              method: "POST",
              path: "/api/auth/named-talk/devices/approve",
              headers: localOwnerHeaders,
              body: encodeJson({
                sessionId: rotatedDevice!.sessionId,
                enrollmentId: rotatePending.enrollmentId,
              }),
            }),
          );
          expect(approveRotateRes.status).toBe(200);

          // Now phoneKeyB succeeds and old phoneKeyA is rejected:
          const postRotateMintB = yield* Effect.promise(() =>
            rawLoopbackRequest({
              port,
              method: "POST",
              path: mintPath,
              headers: {
                ...attestedHttpsIngressHeaders,
                authorization: `Bearer ${tokenPayload.access_token}`,
                dpop: phoneKeyB.sign({
                  method: "POST",
                  url: mintUrl,
                  token: tokenPayload.access_token,
                  iat,
                }),
              },
            }),
          );
          expect(postRotateMintB.status).toBe(200);

          const postRotateMintA = yield* Effect.promise(() =>
            rawLoopbackRequest({
              port,
              method: "POST",
              path: mintPath,
              headers: {
                ...attestedHttpsIngressHeaders,
                authorization: `Bearer ${tokenPayload.access_token}`,
                dpop: phoneKeyA.sign({
                  method: "POST",
                  url: mintUrl,
                  token: tokenPayload.access_token,
                  iat,
                }),
              },
            }),
          );
          expect(postRotateMintA.status).toBe(401);

          // 4. Default-off legacy paired phone -> not_preapproved on auto, owner approval on request
          const legacyLinkRes = yield* Effect.promise(() =>
            rawLoopbackRequest({
              port,
              method: "POST",
              path: "/api/auth/pairing-token",
              headers: localOwnerHeaders,
              body: encodeJson({
                label: "Legacy iPhone",
                scopes: [AuthOrchestrationReadScope, AuthOrchestrationOperateScope],
              }),
            }),
          );
          expect(legacyLinkRes.status).toBe(200);
          const legacyLink = JSON.parse(legacyLinkRes.body) as { credential: string };
          const legacyTokenRes = yield* Effect.promise(() =>
            rawLoopbackRequest({
              port,
              method: "POST",
              path: "/oauth/token",
              headers: {
                ...attestedHttpsIngressHeaders,
                "content-type": "application/x-www-form-urlencoded",
              },
              body: new URLSearchParams({
                grant_type: AuthTokenExchangeGrantType,
                subject_token: legacyLink.credential,
                subject_token_type: AuthEnvironmentBootstrapTokenType,
                requested_token_type: AuthAccessTokenType,
              }).toString(),
            }),
          );
          const legacyToken = (JSON.parse(legacyTokenRes.body) as { access_token: string })
            .access_token;
          const legacyKey = makeDpopKey();

          // Best-effort initial pairing check (`requestOwnerApproval: false`) does NOT grant Talk or create pending request:
          const legacyAutoRes = yield* Effect.promise(() =>
            rawLoopbackRequest({
              port,
              method: "POST",
              path: enrollPath,
              headers: {
                ...attestedHttpsIngressHeaders,
                "content-type": "application/json",
                authorization: `Bearer ${legacyToken}`,
                dpop: legacyKey.sign({
                  method: "POST",
                  url: enrollUrl,
                  token: legacyToken,
                  iat,
                }),
              },
              body: encodeJson({ requestOwnerApproval: false }),
            }),
          );
          expect(legacyAutoRes.status).toBe(200);
          expect(JSON.parse(legacyAutoRes.body)).toEqual({ status: "not_preapproved" });

          // Requesting owner approval creates pending verification code:
          const legacyReqRes = yield* Effect.promise(() =>
            rawLoopbackRequest({
              port,
              method: "POST",
              path: enrollPath,
              headers: {
                ...attestedHttpsIngressHeaders,
                "content-type": "application/json",
                authorization: `Bearer ${legacyToken}`,
                dpop: legacyKey.sign({
                  method: "POST",
                  url: enrollUrl,
                  token: legacyToken,
                  iat,
                }),
              },
              body: encodeJson({ requestOwnerApproval: true }),
            }),
          );
          expect(legacyReqRes.status).toBe(200);
          const legacyPending = JSON.parse(legacyReqRes.body) as {
            status: string;
            enrollmentId: string;
            verificationCode: string;
            isKeyRotation: boolean;
          };
          expect(legacyPending.status).toBe("pending_owner_approval");
          expect(legacyPending.isKeyRotation).toBe(false);

          // Owner lists, approves, then revokes Named Talk:
          const ownerList2 = JSON.parse(
            (yield* Effect.promise(() =>
              rawLoopbackRequest({
                port,
                method: "GET",
                path: "/api/auth/named-talk/devices",
                headers: localOwnerHeaders,
              }),
            )).body,
          ) as {
            devices: Array<{
              sessionId: string;
              pendingEnrollment?: { enrollmentId: string };
            }>;
          };
          const legacyDevice = ownerList2.devices.find(
            (d) => d.pendingEnrollment?.enrollmentId === legacyPending.enrollmentId,
          );
          expect(legacyDevice).toBeDefined();

          // Wrong enrollmentId fails closed:
          const badApproveRes = yield* Effect.promise(() =>
            rawLoopbackRequest({
              port,
              method: "POST",
              path: "/api/auth/named-talk/devices/approve",
              headers: localOwnerHeaders,
              body: encodeJson({
                sessionId: legacyDevice!.sessionId,
                enrollmentId: "wrong-enrollment-id",
              }),
            }),
          );
          expect(badApproveRes.status).toBe(403);
          expect(JSON.parse(badApproveRes.body)).toMatchObject({
            reason: "named_talk_enrollment_not_found",
          });

          const approveLegacyRes = yield* Effect.promise(() =>
            rawLoopbackRequest({
              port,
              method: "POST",
              path: "/api/auth/named-talk/devices/approve",
              headers: localOwnerHeaders,
              body: encodeJson({
                sessionId: legacyDevice!.sessionId,
                enrollmentId: legacyPending.enrollmentId,
              }),
            }),
          );
          expect(approveLegacyRes.status).toBe(200);

          const legacyMintOk = yield* Effect.promise(() =>
            rawLoopbackRequest({
              port,
              method: "POST",
              path: mintPath,
              headers: {
                ...attestedHttpsIngressHeaders,
                authorization: `Bearer ${legacyToken}`,
                dpop: legacyKey.sign({
                  method: "POST",
                  url: mintUrl,
                  token: legacyToken,
                  iat,
                }),
              },
            }),
          );
          expect(legacyMintOk.status).toBe(200);

          // 5. Revocation (Named Talk revoke + full client revoke)
          const revokeTalkRes = yield* Effect.promise(() =>
            rawLoopbackRequest({
              port,
              method: "POST",
              path: "/api/auth/named-talk/devices/revoke",
              headers: localOwnerHeaders,
              body: encodeJson({ sessionId: legacyDevice!.sessionId }),
            }),
          );
          expect(revokeTalkRes.status).toBe(200);
          expect(JSON.parse(revokeTalkRes.body)).toEqual({ revoked: true });

          const legacyMintAfterRevoke = yield* Effect.promise(() =>
            rawLoopbackRequest({
              port,
              method: "POST",
              path: mintPath,
              headers: {
                ...attestedHttpsIngressHeaders,
                authorization: `Bearer ${legacyToken}`,
                dpop: legacyKey.sign({
                  method: "POST",
                  url: mintUrl,
                  token: legacyToken,
                  iat,
                }),
              },
            }),
          );
          expect(legacyMintAfterRevoke.status).toBe(403);

          // Full client session revocation also revokes Named Talk grant cleanly:
          const revokeClientRes = yield* Effect.promise(() =>
            rawLoopbackRequest({
              port,
              method: "POST",
              path: "/api/auth/clients/revoke",
              headers: localOwnerHeaders,
              body: encodeJson({ sessionId: rotatedDevice!.sessionId }),
            }),
          );
          expect(revokeClientRes.status).toBe(200);
          const rotatedMintAfterClientRevoke = yield* Effect.promise(() =>
            rawLoopbackRequest({
              port,
              method: "POST",
              path: mintPath,
              headers: {
                ...attestedHttpsIngressHeaders,
                authorization: `Bearer ${tokenPayload.access_token}`,
                dpop: phoneKeyB.sign({
                  method: "POST",
                  url: mintUrl,
                  token: tokenPayload.access_token,
                  iat,
                }),
              },
            }),
          );
          expect(rotatedMintAfterClientRevoke.status).toBe(401);
        }).pipe(Effect.provide(httpLayer));
      }).pipe(Effect.provide(sharedAuth));
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          layerDesktopDevConfig.pipe(Layer.provide(NodeServices.layer)),
          NodeServices.layer,
          NodePlatformCrypto.layer,
        ),
      ),
    ),
);

const makeNamedTalkTestHarness = (options?: {
  readonly wrapSecretStore?: (
    base: ServerSecretStore.ServerSecretStore["Service"],
  ) => ServerSecretStore.ServerSecretStore["Service"];
}) =>
  Effect.gen(function* () {
    const allowedHost = "paired-serialized-test.ts.net";
    const attestationSecret = "offline-synthetic-serialized-attestation";
    const attestationSha256 = NodeCrypto.createHash("sha256")
      .update(attestationSecret)
      .digest("hex");

    const config = yield* ServerConfig.ServerConfig;
    const sharedConfigLayer = Layer.succeed(ServerConfig.ServerConfig, config);
    const baseSecretStoreLayer = ServerSecretStore.layer.pipe(
      Layer.provide(
        Layer.mergeAll(sharedConfigLayer, NodeServices.layer, NodePlatformCrypto.layer),
      ),
    );
    const secretStoreLayer = options?.wrapSecretStore
      ? Layer.effect(
          ServerSecretStore.ServerSecretStore,
          Effect.map(ServerSecretStore.ServerSecretStore, options.wrapSecretStore),
        ).pipe(Layer.provide(baseSecretStoreLayer))
      : baseSecretStoreLayer;

    const sharedStorage = Layer.mergeAll(
      ManagedPolicy.layerTest(),
      SqlitePersistence.layerMemory,
      secretStoreLayer,
      ServerEnvironment.layerIdentity,
    ).pipe(
      Layer.provideMerge(sharedConfigLayer),
      Layer.provideMerge(NodeServices.layer),
      Layer.provideMerge(NodePlatformCrypto.layer),
    );
    const sharedAuth = EnvironmentAuth.layer.pipe(Layer.provideMerge(sharedStorage));

    const httpLayer = HttpRouter.serve(
      HttpApiBuilder.layer(AuthTestApi).pipe(
        Layer.provide(AuthHttp.layer),
        Layer.provide(AuthHttp.layerAuthenticatedAuth),
      ),
      { disableLogger: true },
    ).pipe(Layer.provideMerge(NodeHttpServer.layerTest));

    return {
      allowedHost,
      attestationSecret,
      attestationSha256,
      sharedAuth,
      httpLayer,
      attestedHttpsIngressHeaders: {
        host: allowedHost,
        "x-forwarded-proto": "https",
        "x-forwarded-host": allowedHost,
        [DEV_NAMED_TALK_INGRESS_ATTESTATION_HEADER]: attestationSecret,
      } as const,
      enrollPath: "/api/auth/named-talk/enroll",
      enrollUrl: `https://${allowedHost}/api/auth/named-talk/enroll`,
      mintPath: "/api/auth/websocket-ticket/voice-named-talk",
      mintUrl: `https://${allowedHost}/api/auth/websocket-ticket/voice-named-talk`,
    };
  });

const pairNarrowDevice = (input: {
  readonly port: number;
  readonly localOwnerHeaders: Readonly<Record<string, string>>;
  readonly label: string;
  readonly namedTalkEnrollment: boolean;
}) =>
  Effect.gen(function* () {
    const linkRes = yield* Effect.promise(() =>
      rawLoopbackRequest({
        port: input.port,
        method: "POST",
        path: "/api/auth/pairing-token",
        headers: input.localOwnerHeaders,
        body: encodeJson({
          label: input.label,
          scopes: [AuthOrchestrationReadScope, AuthOrchestrationOperateScope],
          ...(input.namedTalkEnrollment ? { namedTalkEnrollment: true } : {}),
        }),
      }),
    );
    expect(linkRes.status).toBe(200);
    const link = JSON.parse(linkRes.body) as { id: string; credential: string };

    const tokenRes = yield* Effect.promise(() =>
      rawLoopbackRequest({
        port: input.port,
        method: "POST",
        path: "/oauth/token",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: AuthTokenExchangeGrantType,
          subject_token: link.credential,
          subject_token_type: AuthEnvironmentBootstrapTokenType,
          requested_token_type: AuthAccessTokenType,
        }).toString(),
      }),
    );
    expect(tokenRes.status).toBe(200);
    const token = (JSON.parse(tokenRes.body) as { access_token: string }).access_token;

    const sessions = yield* SessionStore.SessionStore;
    const active = yield* sessions.listActive();
    const matched = active.find((entry) => entry.client.label === input.label);
    expect(matched).toBeDefined();
    return {
      token,
      sessionId: matched!.sessionId,
    };
  });

it.effect(
  "serializes concurrent pre-approved enrollment, concurrent repeat legacy enrollment, and concurrent owner approval without double-granting or orphaned codes",
  () =>
    Effect.gen(function* () {
      const harness = yield* makeNamedTalkTestHarness();
      yield* Effect.gen(function* () {
        const auth = yield* EnvironmentAuth.EnvironmentAuth;
        const secretStore = yield* ServerSecretStore.ServerSecretStore;
        const now = yield* DateTime.now;
        const iat = Math.floor(now.epochMilliseconds / 1_000);

        yield* secretStore.set(
          DEV_NAMED_TALK_PROXY_INGRESS_SECRET_KEY,
          new TextEncoder().encode(
            JSON.stringify({
              version: 1,
              allowedHosts: [harness.allowedHost],
              ingressAttestationSha256: harness.attestationSha256,
            }),
          ),
        );

        yield* Effect.gen(function* () {
          const server = yield* HttpServer.HttpServer;
          const port = (server.address as NetAddress.InetAddress).port;
          const ownerSession = yield* auth.issueSession({
            subject: "desktop-bootstrap",
            scopes: AuthStandardClientScopes,
          });
          const localOwnerHeaders = {
            host: `127.0.0.1:${port}`,
            authorization: `Bearer ${ownerSession.token}`,
            "content-type": "application/json",
          };

          // 1. Concurrent enrollment of two distinct synthetic keys against
          //    one single-use pre-approval: exactly one binds; the other sees
          //    not_preapproved and never overwrites the winner.
          const preApproved = yield* pairNarrowDevice({
            port,
            localOwnerHeaders,
            label: "Concurrent PreApproved iPhone",
            namedTalkEnrollment: true,
          });
          const keyA = makeDpopKey();
          const keyB = makeDpopKey();

          const [enrollA, enrollB] = yield* Effect.promise(() =>
            Promise.all([
              rawLoopbackRequest({
                port,
                method: "POST",
                path: harness.enrollPath,
                headers: {
                  ...harness.attestedHttpsIngressHeaders,
                  "content-type": "application/json",
                  authorization: `Bearer ${preApproved.token}`,
                  dpop: keyA.sign({
                    method: "POST",
                    url: harness.enrollUrl,
                    token: preApproved.token,
                    iat,
                  }),
                },
                body: encodeJson({ requestOwnerApproval: false }),
              }),
              rawLoopbackRequest({
                port,
                method: "POST",
                path: harness.enrollPath,
                headers: {
                  ...harness.attestedHttpsIngressHeaders,
                  "content-type": "application/json",
                  authorization: `Bearer ${preApproved.token}`,
                  dpop: keyB.sign({
                    method: "POST",
                    url: harness.enrollUrl,
                    token: preApproved.token,
                    iat,
                  }),
                },
                body: encodeJson({ requestOwnerApproval: false }),
              }),
            ]),
          );
          expect(enrollA.status).toBe(200);
          expect(enrollB.status).toBe(200);
          const bodyA = JSON.parse(enrollA.body) as { status: string };
          const bodyB = JSON.parse(enrollB.body) as { status: string };
          const statuses = [bodyA.status, bodyB.status].toSorted();
          expect(statuses).toEqual(["enrolled", "not_preapproved"]);

          const winningKey = bodyA.status === "enrolled" ? keyA : keyB;
          const losingKey = bodyA.status === "enrolled" ? keyB : keyA;

          const winnerMint = yield* Effect.promise(() =>
            rawLoopbackRequest({
              port,
              method: "POST",
              path: harness.mintPath,
              headers: {
                ...harness.attestedHttpsIngressHeaders,
                authorization: `Bearer ${preApproved.token}`,
                dpop: winningKey.sign({
                  method: "POST",
                  url: harness.mintUrl,
                  token: preApproved.token,
                  iat,
                }),
              },
            }),
          );
          expect(winnerMint.status).toBe(200);

          const loserMint = yield* Effect.promise(() =>
            rawLoopbackRequest({
              port,
              method: "POST",
              path: harness.mintPath,
              headers: {
                ...harness.attestedHttpsIngressHeaders,
                authorization: `Bearer ${preApproved.token}`,
                dpop: losingKey.sign({
                  method: "POST",
                  url: harness.mintUrl,
                  token: preApproved.token,
                  iat,
                }),
              },
            }),
          );
          expect(loserMint.status).toBe(401);
          expect(JSON.parse(loserMint.body)).toMatchObject({
            reason: "invalid_credential",
            dpopFailureReason: "key_mismatch",
          });

          // Repeat enrollment by the already-enrolled winning key is idempotent:
          const repeatWinnerEnroll = yield* Effect.promise(() =>
            rawLoopbackRequest({
              port,
              method: "POST",
              path: harness.enrollPath,
              headers: {
                ...harness.attestedHttpsIngressHeaders,
                "content-type": "application/json",
                authorization: `Bearer ${preApproved.token}`,
                dpop: winningKey.sign({
                  method: "POST",
                  url: harness.enrollUrl,
                  token: preApproved.token,
                  iat,
                }),
              },
              body: encodeJson({ requestOwnerApproval: true }),
            }),
          );
          expect(repeatWinnerEnroll.status).toBe(200);
          expect(JSON.parse(repeatWinnerEnroll.body)).toMatchObject({
            status: "enrolled",
            host: harness.allowedHost,
          });

          // 2. Concurrent repeat enrollment on a legacy paired session with
          //    the same key produces ONE shared enrollmentId + code, and
          //    concurrent owner approvals succeed exactly once.
          const legacy = yield* pairNarrowDevice({
            port,
            localOwnerHeaders,
            label: "Concurrent Legacy iPhone",
            namedTalkEnrollment: false,
          });
          const legacyKey = makeDpopKey();

          const [legacyReq1, legacyReq2] = yield* Effect.promise(() =>
            Promise.all([
              rawLoopbackRequest({
                port,
                method: "POST",
                path: harness.enrollPath,
                headers: {
                  ...harness.attestedHttpsIngressHeaders,
                  "content-type": "application/json",
                  authorization: `Bearer ${legacy.token}`,
                  dpop: legacyKey.sign({
                    method: "POST",
                    url: harness.enrollUrl,
                    token: legacy.token,
                    iat,
                  }),
                },
                body: encodeJson({ requestOwnerApproval: true }),
              }),
              rawLoopbackRequest({
                port,
                method: "POST",
                path: harness.enrollPath,
                headers: {
                  ...harness.attestedHttpsIngressHeaders,
                  "content-type": "application/json",
                  authorization: `Bearer ${legacy.token}`,
                  dpop: legacyKey.sign({
                    method: "POST",
                    url: harness.enrollUrl,
                    token: legacy.token,
                    iat,
                  }),
                },
                body: encodeJson({ requestOwnerApproval: true }),
              }),
            ]),
          );
          expect(legacyReq1.status).toBe(200);
          expect(legacyReq2.status).toBe(200);
          const pending1 = JSON.parse(legacyReq1.body) as {
            status: string;
            enrollmentId: string;
            verificationCode: string;
          };
          const pending2 = JSON.parse(legacyReq2.body) as {
            status: string;
            enrollmentId: string;
            verificationCode: string;
          };
          expect(pending1.status).toBe("pending_owner_approval");
          expect(pending2.status).toBe("pending_owner_approval");
          expect(pending1.enrollmentId).toBe(pending2.enrollmentId);
          expect(pending1.verificationCode).toBe(pending2.verificationCode);

          // Two concurrent approvals for the exact same (sessionId, enrollmentId):
          const [approve1, approve2] = yield* Effect.promise(() =>
            Promise.all([
              rawLoopbackRequest({
                port,
                method: "POST",
                path: "/api/auth/named-talk/devices/approve",
                headers: localOwnerHeaders,
                body: encodeJson({
                  sessionId: legacy.sessionId,
                  enrollmentId: pending1.enrollmentId,
                }),
              }),
              rawLoopbackRequest({
                port,
                method: "POST",
                path: "/api/auth/named-talk/devices/approve",
                headers: localOwnerHeaders,
                body: encodeJson({
                  sessionId: legacy.sessionId,
                  enrollmentId: pending1.enrollmentId,
                }),
              }),
            ]),
          );
          const approveStatuses = [approve1.status, approve2.status].toSorted((a, b) => a - b);
          expect(approveStatuses).toEqual([200, 403]);
          const rejectedApprove = approve1.status === 403 ? approve1 : approve2;
          expect(JSON.parse(rejectedApprove.body)).toMatchObject({
            reason: "named_talk_enrollment_not_found",
          });

          // Ordinary authenticated mint succeeds after the single winning approval:
          const legacyMintOk = yield* Effect.promise(() =>
            rawLoopbackRequest({
              port,
              method: "POST",
              path: harness.mintPath,
              headers: {
                ...harness.attestedHttpsIngressHeaders,
                authorization: `Bearer ${legacy.token}`,
                dpop: legacyKey.sign({
                  method: "POST",
                  url: harness.mintUrl,
                  token: legacy.token,
                  iat,
                }),
              },
            }),
          );
          expect(legacyMintOk.status).toBe(200);
        }).pipe(Effect.provide(harness.httpLayer));
      }).pipe(Effect.provide(harness.sharedAuth));
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          layerDesktopDevConfig.pipe(Layer.provide(NodeServices.layer)),
          NodeServices.layer,
          NodePlatformCrypto.layer,
        ),
      ),
    ),
);

it.live(
  "serializes revocation against in-flight approval, client revocation, and ticket minting, and fails closed on storage errors or corrupt grant files",
  () =>
    Effect.gen(function* () {
      let delayGrantWritesMs = 25;
      let failGrantWrites = false;
      let grantWriteIntercepts = 0;

      const harness = yield* makeNamedTalkTestHarness({
        wrapSecretStore: (base) => ({
          ...base,
          set: (name, value) =>
            Effect.gen(function* () {
              if (name.startsWith(DEV_NAMED_TALK_PAIRED_GRANT_PREFIX)) {
                grantWriteIntercepts += 1;
                if (delayGrantWritesMs > 0) {
                  yield* Effect.yieldNow;
                }
                if (failGrantWrites) {
                  return yield* new ServerSecretStore.SecretStorePersistError({
                    resource: `secret ${name}`,
                    cause: new Error("synthetic disk write failure"),
                  });
                }
              }
              return yield* base.set(name, value);
            }),
        }),
      });

      yield* Effect.gen(function* () {
        const auth = yield* EnvironmentAuth.EnvironmentAuth;
        const secretStore = yield* ServerSecretStore.ServerSecretStore;
        const serverConfig = yield* ServerConfig.ServerConfig;
        const sessionStore = yield* SessionStore.SessionStore;
        const now = yield* DateTime.now;
        const iat = Math.floor(now.epochMilliseconds / 1_000);

        yield* secretStore.set(
          DEV_NAMED_TALK_PROXY_INGRESS_SECRET_KEY,
          new TextEncoder().encode(
            JSON.stringify({
              version: 1,
              allowedHosts: [harness.allowedHost],
              ingressAttestationSha256: harness.attestationSha256,
            }),
          ),
        );

        yield* Effect.gen(function* () {
          const server = yield* HttpServer.HttpServer;
          const port = (server.address as NetAddress.InetAddress).port;
          const ownerSession = yield* auth.issueSession({
            subject: "desktop-bootstrap",
            scopes: AuthStandardClientScopes,
          });
          const localOwnerHeaders = {
            host: `127.0.0.1:${port}`,
            authorization: `Bearer ${ownerSession.token}`,
            "content-type": "application/json",
          };

          // 1. Race: in-flight approveNamedTalkDevice vs revokeNamedTalkDevice
          const raceDevice1 = yield* pairNarrowDevice({
            port,
            localOwnerHeaders,
            label: "Race Approve vs Revoke",
            namedTalkEnrollment: false,
          });
          const key1 = makeDpopKey();
          const pendingRes1 = yield* Effect.promise(() =>
            rawLoopbackRequest({
              port,
              method: "POST",
              path: harness.enrollPath,
              headers: {
                ...harness.attestedHttpsIngressHeaders,
                "content-type": "application/json",
                authorization: `Bearer ${raceDevice1.token}`,
                dpop: key1.sign({
                  method: "POST",
                  url: harness.enrollUrl,
                  token: raceDevice1.token,
                  iat,
                }),
              },
              body: encodeJson({ requestOwnerApproval: true }),
            }),
          );
          expect(pendingRes1.status).toBe(200);
          const pending1 = JSON.parse(pendingRes1.body) as { enrollmentId: string };

          // Launch approval and revocation concurrently (grant write is delayed by 25ms):
          const [approveRace, revokeRace] = yield* Effect.promise(() =>
            Promise.all([
              rawLoopbackRequest({
                port,
                method: "POST",
                path: "/api/auth/named-talk/devices/approve",
                headers: localOwnerHeaders,
                body: encodeJson({
                  sessionId: raceDevice1.sessionId,
                  enrollmentId: pending1.enrollmentId,
                }),
              }),
              rawLoopbackRequest({
                port,
                method: "POST",
                path: "/api/auth/named-talk/devices/revoke",
                headers: localOwnerHeaders,
                body: encodeJson({ sessionId: raceDevice1.sessionId }),
              }),
            ]),
          );
          expect(revokeRace.status).toBe(200);
          expect(JSON.parse(revokeRace.body)).toEqual({ revoked: true });
          // Either approve won first (200) and revoke immediately revoked the new grant,
          // or revoke won first and approve failed closed (403 named_talk_enrollment_not_found).
          expect([200, 403]).toContain(approveRace.status);
          if (approveRace.status === 403) {
            expect(JSON.parse(approveRace.body)).toMatchObject({
              reason: "named_talk_enrollment_not_found",
            });
          }

          // Post-race invariant: NEVER active, NEVER pending, mint ALWAYS rejected.
          const postRacePending1 = yield* readDevNamedTalkPendingEnrollment(
            secretStore,
            raceDevice1.sessionId,
          );
          expect(postRacePending1).toBeNull();
          const postRaceGrant1 = yield* readDevNamedTalkPairedGrant(
            Option.some(secretStore),
            raceDevice1.sessionId,
          );
          if (postRaceGrant1 !== null) {
            expect(postRaceGrant1.revokedAt).toBeDefined();
          }
          const postRaceMint1 = yield* Effect.promise(() =>
            rawLoopbackRequest({
              port,
              method: "POST",
              path: harness.mintPath,
              headers: {
                ...harness.attestedHttpsIngressHeaders,
                authorization: `Bearer ${raceDevice1.token}`,
                dpop: key1.sign({
                  method: "POST",
                  url: harness.mintUrl,
                  token: raceDevice1.token,
                  iat,
                }),
              },
            }),
          );
          expect(postRaceMint1.status).toBe(403);
          expect(JSON.parse(postRaceMint1.body)).toMatchObject({
            reason: "named_talk_ticket_not_allowed",
          });

          // 2. Race: in-flight approveNamedTalkDevice vs full revokeClient
          const raceDevice2 = yield* pairNarrowDevice({
            port,
            localOwnerHeaders,
            label: "Race Approve vs Client Revoke",
            namedTalkEnrollment: false,
          });
          const key2 = makeDpopKey();
          const pendingRes2 = yield* Effect.promise(() =>
            rawLoopbackRequest({
              port,
              method: "POST",
              path: harness.enrollPath,
              headers: {
                ...harness.attestedHttpsIngressHeaders,
                "content-type": "application/json",
                authorization: `Bearer ${raceDevice2.token}`,
                dpop: key2.sign({
                  method: "POST",
                  url: harness.enrollUrl,
                  token: raceDevice2.token,
                  iat,
                }),
              },
              body: encodeJson({ requestOwnerApproval: true }),
            }),
          );
          expect(pendingRes2.status).toBe(200);
          const pending2 = JSON.parse(pendingRes2.body) as { enrollmentId: string };

          const [approveClientRace, revokeClientRace] = yield* Effect.promise(() =>
            Promise.all([
              rawLoopbackRequest({
                port,
                method: "POST",
                path: "/api/auth/named-talk/devices/approve",
                headers: localOwnerHeaders,
                body: encodeJson({
                  sessionId: raceDevice2.sessionId,
                  enrollmentId: pending2.enrollmentId,
                }),
              }),
              rawLoopbackRequest({
                port,
                method: "POST",
                path: "/api/auth/clients/revoke",
                headers: localOwnerHeaders,
                body: encodeJson({ sessionId: raceDevice2.sessionId }),
              }),
            ]),
          );
          expect(revokeClientRace.status).toBe(200);
          expect([200, 403]).toContain(approveClientRace.status);
          const postRaceGrant2 = yield* readDevNamedTalkPairedGrant(
            Option.some(secretStore),
            raceDevice2.sessionId,
          );
          if (postRaceGrant2 !== null) {
            expect(postRaceGrant2.revokedAt).toBeDefined();
          }
          expect(
            yield* readDevNamedTalkPendingEnrollment(secretStore, raceDevice2.sessionId),
          ).toBeNull();
          const postClientRevokeMint = yield* Effect.promise(() =>
            rawLoopbackRequest({
              port,
              method: "POST",
              path: harness.mintPath,
              headers: {
                ...harness.attestedHttpsIngressHeaders,
                authorization: `Bearer ${raceDevice2.token}`,
                dpop: key2.sign({
                  method: "POST",
                  url: harness.mintUrl,
                  token: raceDevice2.token,
                  iat,
                }),
              },
            }),
          );
          expect(postClientRevokeMint.status).toBe(401);

          // 3. Race: in-flight ticket mint vs revokeNamedTalkDevice
          delayGrantWritesMs = 0;
          const raceDevice3 = yield* pairNarrowDevice({
            port,
            localOwnerHeaders,
            label: "Race Mint vs Revoke",
            namedTalkEnrollment: true,
          });
          const key3 = makeDpopKey();
          const enrolled3 = yield* Effect.promise(() =>
            rawLoopbackRequest({
              port,
              method: "POST",
              path: harness.enrollPath,
              headers: {
                ...harness.attestedHttpsIngressHeaders,
                "content-type": "application/json",
                authorization: `Bearer ${raceDevice3.token}`,
                dpop: key3.sign({
                  method: "POST",
                  url: harness.enrollUrl,
                  token: raceDevice3.token,
                  iat,
                }),
              },
              body: encodeJson({ requestOwnerApproval: false }),
            }),
          );
          expect(enrolled3.status).toBe(200);
          expect(JSON.parse(enrolled3.body)).toMatchObject({ status: "enrolled" });

          const [mintRace, revokeMintRace] = yield* Effect.promise(() =>
            Promise.all([
              rawLoopbackRequest({
                port,
                method: "POST",
                path: harness.mintPath,
                headers: {
                  ...harness.attestedHttpsIngressHeaders,
                  authorization: `Bearer ${raceDevice3.token}`,
                  dpop: key3.sign({
                    method: "POST",
                    url: harness.mintUrl,
                    token: raceDevice3.token,
                    iat,
                  }),
                },
              }),
              rawLoopbackRequest({
                port,
                method: "POST",
                path: "/api/auth/named-talk/devices/revoke",
                headers: localOwnerHeaders,
                body: encodeJson({ sessionId: raceDevice3.sessionId }),
              }),
            ]),
          );
          expect(revokeMintRace.status).toBe(200);
          expect(JSON.parse(revokeMintRace.body)).toEqual({ revoked: true });
          expect([200, 403]).toContain(mintRace.status);
          // Even if the ticket minted right before revocation, the upgrade admission check
          // reads the revoked grant and fails closed with grant-revoked:
          const postMintRevokedGrant = yield* readDevNamedTalkPairedGrant(
            Option.some(secretStore),
            raceDevice3.sessionId,
          );
          expect(postMintRevokedGrant?.revokedAt).toBeDefined();
          if (mintRace.status === 200) {
            const mintedTicket = (JSON.parse(mintRace.body) as { ticket: string }).ticket;
            const wsUpgradeBaseUrl = `https://${harness.allowedHost}/ws/voice-realtime`;
            const wsUrl = new URL(wsUpgradeBaseUrl);
            wsUrl.searchParams.set("wsTicket", mintedTicket);
            wsUrl.searchParams.set(
              "dpop",
              key3.sign({ method: "GET", url: wsUpgradeBaseUrl, token: mintedTicket, iat }),
            );
            const verifiedUpgradeSession = yield* auth.authenticateWebSocketUpgrade(
              HttpServerRequest.fromWeb(
                new Request(wsUrl.toString(), {
                  method: "GET",
                  headers: {
                    host: harness.allowedHost,
                    "x-forwarded-proto": "https",
                  },
                }),
              ),
              "voice-named-talk",
            );
            const upgradeDecision = authorizePairedDeviceNamedTalkRequest({
              config: serverConfig,
              environmentId: sessionStore.environmentId,
              nowMs: now.epochMilliseconds,
              grant: postMintRevokedGrant,
              ingress: {
                linkActive: false,
                confirmedOriginMatches: false,
                connectorRunning: false,
                connectorReadyConnections: null,
                connectorHostname: null,
              },
              session: verifiedUpgradeSession,
              request: {
                remoteAddress: "127.0.0.1",
                peerAddress: "127.0.0.1",
                headers: harness.attestedHttpsIngressHeaders,
              },
            });
            expect(upgradeDecision).toEqual({ allowed: false, reason: "grant-revoked" });
          }

          // 4. Fail-closed on storage write failure during revocation and on
          //    corrupt grant bytes during enrollment.
          const errorDevice = yield* pairNarrowDevice({
            port,
            localOwnerHeaders,
            label: "Storage Error & Corrupt Grant iPhone",
            namedTalkEnrollment: true,
          });
          const errKey = makeDpopKey();
          const errEnrolled = yield* Effect.promise(() =>
            rawLoopbackRequest({
              port,
              method: "POST",
              path: harness.enrollPath,
              headers: {
                ...harness.attestedHttpsIngressHeaders,
                "content-type": "application/json",
                authorization: `Bearer ${errorDevice.token}`,
                dpop: errKey.sign({
                  method: "POST",
                  url: harness.enrollUrl,
                  token: errorDevice.token,
                  iat,
                }),
              },
              body: encodeJson({ requestOwnerApproval: false }),
            }),
          );
          expect(errEnrolled.status).toBe(200);

          // Inject disk persistence error: revocation MUST fail with 500, NEVER falsely succeed:
          failGrantWrites = true;
          const failedRevoke = yield* Effect.promise(() =>
            rawLoopbackRequest({
              port,
              method: "POST",
              path: "/api/auth/named-talk/devices/revoke",
              headers: localOwnerHeaders,
              body: encodeJson({ sessionId: errorDevice.sessionId }),
            }),
          );
          expect(failedRevoke.status).toBe(500);
          expect(JSON.parse(failedRevoke.body)).toMatchObject({
            reason: "named_talk_device_update_failed",
          });
          failGrantWrites = false;

          // Corrupt grant bytes on disk: enroll MUST fail closed (500), never treat as missing;
          // revoke MUST clean up the corrupt file cleanly.
          yield* secretStore.set(
            devNamedTalkPairedGrantSecretKey(errorDevice.sessionId),
            new TextEncoder().encode("{not-valid-json"),
          );
          const enrollCorrupt = yield* Effect.promise(() =>
            rawLoopbackRequest({
              port,
              method: "POST",
              path: harness.enrollPath,
              headers: {
                ...harness.attestedHttpsIngressHeaders,
                "content-type": "application/json",
                authorization: `Bearer ${errorDevice.token}`,
                dpop: errKey.sign({
                  method: "POST",
                  url: harness.enrollUrl,
                  token: errorDevice.token,
                  iat,
                }),
              },
              body: encodeJson({ requestOwnerApproval: true }),
            }),
          );
          expect(enrollCorrupt.status).toBe(500);
          expect(JSON.parse(enrollCorrupt.body)).toMatchObject({
            reason: "named_talk_enrollment_failed",
          });

          const revokeCorrupt = yield* Effect.promise(() =>
            rawLoopbackRequest({
              port,
              method: "POST",
              path: "/api/auth/named-talk/devices/revoke",
              headers: localOwnerHeaders,
              body: encodeJson({ sessionId: errorDevice.sessionId }),
            }),
          );
          expect(revokeCorrupt.status).toBe(200);
          expect(JSON.parse(revokeCorrupt.body)).toEqual({ revoked: true });
          expect(grantWriteIntercepts).toBeGreaterThanOrEqual(4);
        }).pipe(Effect.provide(harness.httpLayer));
      }).pipe(Effect.provide(harness.sharedAuth));
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          layerDesktopDevConfig.pipe(Layer.provide(NodeServices.layer)),
          NodeServices.layer,
          NodePlatformCrypto.layer,
        ),
      ),
    ),
);

it.effect(
  "enforces strict key rotation transitions: rejects superseded/revoked rotation approvals, blocks non-rotation silent key overwrite, and allows fresh re-enrollment after revocation",
  () =>
    Effect.gen(function* () {
      const harness = yield* makeNamedTalkTestHarness();
      yield* Effect.gen(function* () {
        const auth = yield* EnvironmentAuth.EnvironmentAuth;
        const secretStore = yield* ServerSecretStore.ServerSecretStore;
        const sessionStore = yield* SessionStore.SessionStore;
        const now = yield* DateTime.now;
        const iat = Math.floor(now.epochMilliseconds / 1_000);

        yield* secretStore.set(
          DEV_NAMED_TALK_PROXY_INGRESS_SECRET_KEY,
          new TextEncoder().encode(
            JSON.stringify({
              version: 1,
              allowedHosts: [harness.allowedHost],
              ingressAttestationSha256: harness.attestationSha256,
            }),
          ),
        );

        yield* Effect.gen(function* () {
          const server = yield* HttpServer.HttpServer;
          const port = (server.address as NetAddress.InetAddress).port;
          const ownerSession = yield* auth.issueSession({
            subject: "desktop-bootstrap",
            scopes: AuthStandardClientScopes,
          });
          const localOwnerHeaders = {
            host: `127.0.0.1:${port}`,
            authorization: `Bearer ${ownerSession.token}`,
            "content-type": "application/json",
          };

          const device = yield* pairNarrowDevice({
            port,
            localOwnerHeaders,
            label: "Rotation State Machine iPhone",
            namedTalkEnrollment: true,
          });
          const keyA = makeDpopKey();
          const keyB = makeDpopKey();
          const keyC = makeDpopKey();

          // 1. Initial pre-approved enrollment binds Key A:
          const enrollA = yield* Effect.promise(() =>
            rawLoopbackRequest({
              port,
              method: "POST",
              path: harness.enrollPath,
              headers: {
                ...harness.attestedHttpsIngressHeaders,
                "content-type": "application/json",
                authorization: `Bearer ${device.token}`,
                dpop: keyA.sign({
                  method: "POST",
                  url: harness.enrollUrl,
                  token: device.token,
                  iat,
                }),
              },
              body: encodeJson({ requestOwnerApproval: false }),
            }),
          );
          expect(enrollA.status).toBe(200);
          expect(JSON.parse(enrollA.body)).toMatchObject({ status: "enrolled" });

          // 2. Key B requests rotation, then Key C supersedes with a newer rotation request:
          const rotBRes = yield* Effect.promise(() =>
            rawLoopbackRequest({
              port,
              method: "POST",
              path: harness.enrollPath,
              headers: {
                ...harness.attestedHttpsIngressHeaders,
                "content-type": "application/json",
                authorization: `Bearer ${device.token}`,
                dpop: keyB.sign({
                  method: "POST",
                  url: harness.enrollUrl,
                  token: device.token,
                  iat,
                }),
              },
              body: encodeJson({ requestOwnerApproval: true }),
            }),
          );
          expect(rotBRes.status).toBe(200);
          const rotB = JSON.parse(rotBRes.body) as {
            status: string;
            enrollmentId: string;
            isKeyRotation: boolean;
          };
          expect(rotB.status).toBe("pending_owner_approval");
          expect(rotB.isKeyRotation).toBe(true);

          const rotCRes = yield* Effect.promise(() =>
            rawLoopbackRequest({
              port,
              method: "POST",
              path: harness.enrollPath,
              headers: {
                ...harness.attestedHttpsIngressHeaders,
                "content-type": "application/json",
                authorization: `Bearer ${device.token}`,
                dpop: keyC.sign({
                  method: "POST",
                  url: harness.enrollUrl,
                  token: device.token,
                  iat,
                }),
              },
              body: encodeJson({ requestOwnerApproval: true }),
            }),
          );
          expect(rotCRes.status).toBe(200);
          const rotC = JSON.parse(rotCRes.body) as {
            status: string;
            enrollmentId: string;
            isKeyRotation: boolean;
          };
          expect(rotC.status).toBe("pending_owner_approval");
          expect(rotC.isKeyRotation).toBe(true);
          expect(rotC.enrollmentId).not.toBe(rotB.enrollmentId);

          // Stale rotation approval for Key B MUST fail closed:
          const staleApproveB = yield* Effect.promise(() =>
            rawLoopbackRequest({
              port,
              method: "POST",
              path: "/api/auth/named-talk/devices/approve",
              headers: localOwnerHeaders,
              body: encodeJson({
                sessionId: device.sessionId,
                enrollmentId: rotB.enrollmentId,
              }),
            }),
          );
          expect(staleApproveB.status).toBe(403);
          expect(JSON.parse(staleApproveB.body)).toMatchObject({
            reason: "named_talk_enrollment_not_found",
          });

          // Current rotation approval for Key C succeeds; Key C works and Key A is rejected:
          const approveC = yield* Effect.promise(() =>
            rawLoopbackRequest({
              port,
              method: "POST",
              path: "/api/auth/named-talk/devices/approve",
              headers: localOwnerHeaders,
              body: encodeJson({
                sessionId: device.sessionId,
                enrollmentId: rotC.enrollmentId,
              }),
            }),
          );
          expect(approveC.status).toBe(200);

          const mintC = yield* Effect.promise(() =>
            rawLoopbackRequest({
              port,
              method: "POST",
              path: harness.mintPath,
              headers: {
                ...harness.attestedHttpsIngressHeaders,
                authorization: `Bearer ${device.token}`,
                dpop: keyC.sign({
                  method: "POST",
                  url: harness.mintUrl,
                  token: device.token,
                  iat,
                }),
              },
            }),
          );
          expect(mintC.status).toBe(200);

          const mintOldA = yield* Effect.promise(() =>
            rawLoopbackRequest({
              port,
              method: "POST",
              path: harness.mintPath,
              headers: {
                ...harness.attestedHttpsIngressHeaders,
                authorization: `Bearer ${device.token}`,
                dpop: keyA.sign({
                  method: "POST",
                  url: harness.mintUrl,
                  token: device.token,
                  iat,
                }),
              },
            }),
          );
          expect(mintOldA.status).toBe(401);
          expect(JSON.parse(mintOldA.body)).toMatchObject({
            dpopFailureReason: "key_mismatch",
          });

          // 3. A stale non-rotation pending record (isKeyRotation: false) for a different key
          //    MUST fail closed and never silently overwrite active Key C:
          const nowIso = IsoDateTime.make(DateTime.formatIso(now));
          const futureIso = IsoDateTime.make(
            DateTime.formatIso(DateTime.makeUnsafe(now.epochMilliseconds + 60_000)),
          );
          yield* writeDevNamedTalkPendingEnrollment(secretStore, {
            version: 1,
            enrollmentId: "stale-non-rotation-id",
            verificationCode: "TEST-CODE",
            environmentId: sessionStore.environmentId,
            sessionId: device.sessionId,
            proofKeyThumbprint: keyB.thumbprint,
            allowedHost: harness.allowedHost,
            ingressMode: "attested-https-proxy",
            ingressAttestationSha256: harness.attestationSha256,
            createdAt: nowIso,
            expiresAt: futureIso,
            isKeyRotation: false,
          });
          const rejectSilentRotate = yield* Effect.promise(() =>
            rawLoopbackRequest({
              port,
              method: "POST",
              path: "/api/auth/named-talk/devices/approve",
              headers: localOwnerHeaders,
              body: encodeJson({
                sessionId: device.sessionId,
                enrollmentId: "stale-non-rotation-id",
              }),
            }),
          );
          expect(rejectSilentRotate.status).toBe(403);
          expect(JSON.parse(rejectSilentRotate.body)).toMatchObject({
            reason: "named_talk_enrollment_not_found",
          });
          // Stale non-rotation pending record was cleaned up and Key C remains active:
          expect(
            yield* secretStore.get(devNamedTalkPendingEnrollmentSecretKey(device.sessionId)),
          ).toEqual(Option.none());

          // 4. Rotation pending request invalidated by owner revocation, followed by fresh
          //    re-enrollment and owner approval:
          const rotB2Res = yield* Effect.promise(() =>
            rawLoopbackRequest({
              port,
              method: "POST",
              path: harness.enrollPath,
              headers: {
                ...harness.attestedHttpsIngressHeaders,
                "content-type": "application/json",
                authorization: `Bearer ${device.token}`,
                dpop: keyB.sign({
                  method: "POST",
                  url: harness.enrollUrl,
                  token: device.token,
                  iat,
                }),
              },
              body: encodeJson({ requestOwnerApproval: true }),
            }),
          );
          expect(rotB2Res.status).toBe(200);
          const rotB2 = JSON.parse(rotB2Res.body) as { enrollmentId: string };

          const revokeRes = yield* Effect.promise(() =>
            rawLoopbackRequest({
              port,
              method: "POST",
              path: "/api/auth/named-talk/devices/revoke",
              headers: localOwnerHeaders,
              body: encodeJson({ sessionId: device.sessionId }),
            }),
          );
          expect(revokeRes.status).toBe(200);

          const approveRevokedRot = yield* Effect.promise(() =>
            rawLoopbackRequest({
              port,
              method: "POST",
              path: "/api/auth/named-talk/devices/approve",
              headers: localOwnerHeaders,
              body: encodeJson({
                sessionId: device.sessionId,
                enrollmentId: rotB2.enrollmentId,
              }),
            }),
          );
          expect(approveRevokedRot.status).toBe(403);
          expect(JSON.parse(approveRevokedRot.body)).toMatchObject({
            reason: "named_talk_enrollment_not_found",
          });

          // Fresh re-enrollment after revocation creates a non-rotation pending request:
          const reEnrollRes = yield* Effect.promise(() =>
            rawLoopbackRequest({
              port,
              method: "POST",
              path: harness.enrollPath,
              headers: {
                ...harness.attestedHttpsIngressHeaders,
                "content-type": "application/json",
                authorization: `Bearer ${device.token}`,
                dpop: keyB.sign({
                  method: "POST",
                  url: harness.enrollUrl,
                  token: device.token,
                  iat,
                }),
              },
              body: encodeJson({ requestOwnerApproval: true }),
            }),
          );
          expect(reEnrollRes.status).toBe(200);
          const reEnroll = JSON.parse(reEnrollRes.body) as {
            status: string;
            enrollmentId: string;
            isKeyRotation: boolean;
          };
          expect(reEnroll.status).toBe("pending_owner_approval");
          expect(reEnroll.isKeyRotation).toBe(false);

          const approveReEnroll = yield* Effect.promise(() =>
            rawLoopbackRequest({
              port,
              method: "POST",
              path: "/api/auth/named-talk/devices/approve",
              headers: localOwnerHeaders,
              body: encodeJson({
                sessionId: device.sessionId,
                enrollmentId: reEnroll.enrollmentId,
              }),
            }),
          );
          expect(approveReEnroll.status).toBe(200);

          const mintAfterReEnroll = yield* Effect.promise(() =>
            rawLoopbackRequest({
              port,
              method: "POST",
              path: harness.mintPath,
              headers: {
                ...harness.attestedHttpsIngressHeaders,
                authorization: `Bearer ${device.token}`,
                dpop: keyB.sign({
                  method: "POST",
                  url: harness.mintUrl,
                  token: device.token,
                  iat,
                }),
              },
            }),
          );
          expect(mintAfterReEnroll.status).toBe(200);
        }).pipe(Effect.provide(harness.httpLayer));
      }).pipe(Effect.provide(harness.sharedAuth));
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          layerDesktopDevConfig.pipe(Layer.provide(NodeServices.layer)),
          NodeServices.layer,
          NodePlatformCrypto.layer,
        ),
      ),
    ),
);
