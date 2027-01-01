import { modelSelectionsEqual } from "@t3tools/shared/model";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  CommandId,
  isSecretReference,
  isValidGeminiLiveApiKey,
  LiveKitProjectUrl,
  VOICE_REALTIME_PATH,
  VOICE_REALTIME_MAX_COMMAND_BYTES,
  VoiceRealtimeCommand,
  type SecretReference,
  type VoiceRealtimeErrorCategory,
  type VoiceRealtimeEvent,
  type VoiceRealtimeFailureStage,
  type VoiceRealtimeProviderEndCause,
  type VoiceRealtimeProviderEvent,
  type VoiceRealtimeTransport,
  RunId,
  ThreadId,
  VoiceSessionError,
} from "@t3tools/contracts";
import * as SecretResolver from "@t3tools/secret-provider-core/server/SecretResolver";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- randomUUID for per-attempt diagnostic correlation.
import * as NodeCrypto from "node:crypto";
import * as Clock from "effect/Clock";
import * as Config from "effect/Config";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import { HttpClient, HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { ServerConfig } from "../config.ts";
import { ServerEnvironment } from "../environment/ServerEnvironment.ts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as CloudManagedEndpointRuntime from "../cloud/ManagedEndpointRuntime.ts";
import { requestUrl } from "../requestUrl.ts";
import {
  authorizeCloudConnectNamedTalkRequest,
  readNamedTalkWorker,
  authorizeDevNamedTalkRequest,
  authorizePairedDeviceNamedTalkRequest,
  createSingleUseTicketGuard,
  isDevNamedTalkNetworkExposed,
  makeNamedTalkOpener,
  NamedTalkStartupError,
  parseNamedTalkSpeechMode,
} from "./NamedLiveKitTalk.ts";
import {
  readCloudConnectNamedTalkIngressEvidence,
  readDevNamedTalkPairedGrant,
  withNamedTalkSessionLock,
} from "./namedTalkIngress.ts";
import { makeNamedTalkNowMap } from "./NamedTalkNowMap.ts";
import { bindNamedTalkThreadWork } from "./NamedTalkThreadWork.ts";
import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import { requireSettingsSecret } from "../secrets/settingsSecretValue.ts";
import * as ServerSettings from "../serverSettings.ts";
import { mintElevenRealtimeSecret } from "./ElevenRealtimeSecret.ts";
import { createLiveKitRoomCredentials } from "./LiveKitToken.ts";
import { openLiveKitVoiceBridge, type LiveKitVoiceBridge } from "./LiveKitVoiceBridge.ts";
import { classifyVoiceTurn } from "./turnFilter.ts";
import { bindRealtimeVoiceWork, realtimeVoiceText } from "./VoiceRealtimeWork.ts";
import { bindVoiceThreadWork } from "./VoiceThreadWork.ts";

export const LiveKitVoiceBridgeOpener = Context.Reference<typeof openLiveKitVoiceBridge>(
  "t3/voice/LiveKitVoiceBridgeOpener",
  { defaultValue: () => openLiveKitVoiceBridge },
);

// Superbot Talk is a permanent session: the production opener has no idle or max-lifetime
// cut-off (0 disables each). The client heartbeats the socket and reconnects quietly on drops.
export const NamedTalkOpener = Context.Reference("t3/voice/NamedTalkOpener", {
  defaultValue: () => makeNamedTalkOpener(undefined, { idleTimeoutMs: 0, maxLifetimeMs: 0 }),
});

const decode = Schema.decodeUnknownOption(Schema.fromJsonString(VoiceRealtimeCommand));
const isVoiceSessionError = Schema.is(VoiceSessionError);
const isNamedTalkStartupError = Schema.is(NamedTalkStartupError);
const isProviderInstanceDisabledError = Schema.is(
  ThreadManagement.ThreadManagementProviderInstanceDisabledError,
);
const MAX_OPERATIONS = 24;
const liveKitOverrideConfig = Config.String("T3_VOICE_LIVEKIT").pipe(Config.withDefault(""));

class VoiceRealtimeControlError {
  readonly _tag = "VoiceRealtimeControlError";
  readonly stage: VoiceRealtimeFailureStage;
  readonly category: VoiceRealtimeErrorCategory;
  readonly reason: string;
  readonly message: string;
  constructor(input: {
    readonly stage: VoiceRealtimeFailureStage;
    readonly category: VoiceRealtimeErrorCategory;
    readonly reason: string;
    readonly message: string;
  }) {
    this.stage = input.stage;
    this.category = input.category;
    this.reason = input.reason;
    this.message = input.message;
  }
}

function isVoiceRealtimeControlError(error: unknown): error is VoiceRealtimeControlError {
  return error instanceof VoiceRealtimeControlError;
}

function failureDiagnostics(reason: VoiceSessionError["reason"]): {
  readonly stage: VoiceRealtimeFailureStage;
  readonly category: VoiceRealtimeErrorCategory;
} {
  switch (reason) {
    case "not-configured":
      return { stage: "config", category: "not-configured" };
    case "zero-retention-unavailable":
      return { stage: "config", category: "zero-retention-unavailable" };
    case "livekit-not-configured":
      return { stage: "config", category: "livekit-not-configured" };
    case "unreadable-key":
      return { stage: "secret-read", category: "unreadable-key" };
    case "livekit-unreadable-key":
      return { stage: "secret-read", category: "livekit-unreadable-key" };
    case "rejected-key":
      return { stage: "elevenlabs-token", category: "rejected-key" };
    case "realtime-configuration-rejected":
      return { stage: "elevenlabs-token", category: "realtime-configuration-rejected" };
    case "rate-limit":
      return { stage: "elevenlabs-token", category: "rate-limit" };
    case "livekit-unavailable":
      return { stage: "livekit-bridge", category: "livekit-unavailable" };
    case "router-unavailable":
      return { stage: "turn-routing", category: "router-unavailable" };
    default:
      return { stage: "elevenlabs-token", category: "provider-unavailable" };
  }
}

function classifyStartFailure(error: unknown): {
  readonly stage: VoiceRealtimeFailureStage;
  readonly category: VoiceRealtimeErrorCategory;
  readonly reason: string;
  readonly message: string;
} {
  if (isVoiceRealtimeControlError(error)) {
    return {
      stage: error.stage,
      category: error.category,
      reason: error.reason,
      message: error.message,
    };
  }
  if (isVoiceSessionError(error)) {
    const diag = failureDiagnostics(error.reason);
    return {
      stage: diag.stage,
      category: diag.category,
      reason: error.reason,
      message: error.message,
    };
  }
  return {
    stage: "internal",
    category: "internal-error",
    reason: "internal-error",
    message: "An unexpected internal error prevented realtime voice from starting. Try again.",
  };
}

type BridgeMessage =
  | { readonly type: "provider-event"; readonly event: VoiceRealtimeProviderEvent }
  | {
      readonly type: "provider-warning";
      readonly category: VoiceRealtimeErrorCategory;
      readonly providerCode?: string;
    }
  | {
      readonly type: "provider-end";
      readonly cause: VoiceRealtimeProviderEndCause;
      readonly category?: VoiceRealtimeErrorCategory;
      readonly providerCode?: string;
    };

export const voiceRealtimeRouteLayer = Layer.unwrap(
  Effect.gen(function* () {
    const auth = yield* EnvironmentAuth.EnvironmentAuth;
    const settings = yield* ServerSettings.ServerSettingsService;
    const resolver = yield* SecretResolver.SecretResolver;
    const threads = yield* ThreadManagement.ThreadManagementService;
    const realtime = bindRealtimeVoiceWork(threads, yield* Scope.Scope);
    const http = yield* HttpClient.HttpClient;
    const openBridge = yield* LiveKitVoiceBridgeOpener;
    const openNamedTalk = yield* NamedTalkOpener;
    const config = yield* Effect.serviceOption(ServerConfig);
    const environment = yield* Effect.serviceOption(ServerEnvironment);
    const secretStore = yield* Effect.serviceOption(ServerSecretStore.ServerSecretStore);
    const projects = yield* Effect.serviceOption(ProjectStore.ProjectStoreV2);
    const managedEndpointRuntime = yield* Effect.serviceOption(
      CloudManagedEndpointRuntime.CloudManagedEndpointRuntime,
    );
    const configProvider = yield* ConfigProvider.ConfigProvider;
    const consumedWsTickets = createSingleUseTicketGuard();
    return HttpRouter.add(
      "GET",
      VOICE_REALTIME_PATH,
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest;
        const parsedRequestUrl = requestUrl(request);
        const rawWsTickets = Option.isSome(parsedRequestUrl)
          ? parsedRequestUrl.value.searchParams.getAll("wsTicket")
          : [];
        const rawDpopParams = Option.isSome(parsedRequestUrl)
          ? parsedRequestUrl.value.searchParams.getAll("dpop")
          : [];
        if (rawWsTickets.length > 1 || rawDpopParams.length > 1) {
          return HttpServerResponse.empty({ status: 401 });
        }
        const rawWsTicket = rawWsTickets[0]?.trim() ?? "";
        const hasDpopProof =
          (request.headers.dpop?.trim() ?? "") !== "" || (rawDpopParams[0]?.trim() ?? "") !== "";
        const {
          clusterBind,
          clusterThread,
          directory: namedTalkDirectory,
          workerKey: namedTalkWorkerKey,
          speechMode: namedTalkSpeechModeRaw,
          configured: namedTalk,
          standaloneEnvironmentId,
        } = yield* readNamedTalkWorker.pipe(
          Effect.provideService(ConfigProvider.ConfigProvider, configProvider),
        );
        const requestedTicketUse =
          namedTalk && rawWsTicket !== "" && hasDpopProof
            ? ("voice-named-talk" as const)
            : ("media" as const);
        const session = yield* auth
          .authenticateWebSocketUpgrade(request, requestedTicketUse)
          .pipe(Effect.result);
        if (session._tag === "Failure") return HttpServerResponse.empty({ status: 401 });
        if (
          ![AuthOrchestrationOperateScope, AuthOrchestrationReadScope].every((scope) =>
            session.success.scopes.includes(scope),
          )
        )
          return HttpServerResponse.empty({ status: 403 });
        let sharedOwnerId: string | undefined;
        if (namedTalk) {
          if (Option.isNone(config)) {
            return HttpServerResponse.empty({ status: 403 });
          }
          const admissionRequest = {
            remoteAddress: Option.getOrElse(request.remoteAddress, () => ""),
            peerAddress: Option.getOrElse(request.peerAddress, () => ""),
            headers: request.headers,
          };
          const desktopAdmission = authorizeDevNamedTalkRequest({
            config: config.value,
            session: session.success,
            request: admissionRequest,
          });
          if (!desktopAdmission.allowed) {
            if (Option.isNone(environment)) {
              yield* Effect.logWarning("Named LiveKit Talk upgrade rejected", {
                reason: desktopAdmission.reason,
                cloudReason: "missing-environment-identity",
                subject: session.success.subject,
                networkExposed: isDevNamedTalkNetworkExposed(config.value),
              });
              return HttpServerResponse.empty({ status: 403 });
            }
            const localEnvironmentId = yield* environment.value.getEnvironmentId;
            const ingress = yield* readCloudConnectNamedTalkIngressEvidence(
              secretStore,
              managedEndpointRuntime,
            );
            const cloudAdmission = authorizeCloudConnectNamedTalkRequest({
              standaloneEnvironmentId,
              config: config.value,
              environmentId: localEnvironmentId,
              ingress,
              session: session.success,
              request: admissionRequest,
            });
            if (cloudAdmission.allowed) {
              if (
                clusterBind &&
                config.value.mode === "web" &&
                config.value.devUrl === undefined &&
                standaloneEnvironmentId === localEnvironmentId
              )
                sharedOwnerId = ingress.linkedOwnerId;
              yield* Effect.logInfo("Named LiveKit Talk CloudLink owner upgrade admitted", {
                environmentId: localEnvironmentId,
                subject: session.success.subject,
                sessionMethod: session.success.method,
              });
            } else {
              const evaluatePairedAdmission = Effect.gen(function* () {
                const [grant, nowMs] = yield* Effect.all([
                  readDevNamedTalkPairedGrant(secretStore, session.success.sessionId),
                  Clock.currentTimeMillis,
                ]);
                return authorizePairedDeviceNamedTalkRequest({
                  config: config.value,
                  environmentId: localEnvironmentId,
                  nowMs,
                  grant,
                  ingress,
                  session: session.success,
                  request: admissionRequest,
                });
              });
              const pairedAdmission = yield* Option.isSome(secretStore)
                ? withNamedTalkSessionLock(
                    secretStore.value,
                    session.success.sessionId,
                    evaluatePairedAdmission,
                  )
                : evaluatePairedAdmission;
              if (!pairedAdmission.allowed) {
                yield* Effect.logWarning("Named LiveKit Talk upgrade rejected", {
                  reason: desktopAdmission.reason,
                  cloudReason: cloudAdmission.reason,
                  pairedReason: pairedAdmission.reason,
                  subject: session.success.subject,
                  networkExposed: isDevNamedTalkNetworkExposed(config.value),
                  ticketAudience: session.success.webSocketTicket?.audience ?? "none",
                });
                return HttpServerResponse.empty({ status: 403 });
              }
              yield* Effect.logInfo("Named LiveKit Talk paired device upgrade admitted", {
                environmentId: localEnvironmentId,
                subject: session.success.subject,
                sessionMethod: session.success.method,
                ingressMode: pairedAdmission.ingressMode,
              });
            }
          }
        }
        if (clusterBind && !sharedOwnerId) return HttpServerResponse.empty({ status: 403 });
        if (rawWsTicket !== "") {
          const nowMs = yield* Clock.currentTimeMillis;
          if (!consumedWsTickets.consume(rawWsTicket, nowMs)) {
            yield* Effect.logWarning("Voice realtime WebSocket ticket replay rejected", {
              subject: session.success.subject,
            });
            return HttpServerResponse.empty({ status: 401 });
          }
        }
        yield* Effect.scoped(
          Effect.gen(function* () {
            const scope = yield* Scope.Scope;
            const socket = yield* request.upgrade;
            const reader = yield* socket.reader;
            const writer = yield* socket.writer;
            const send = (event: VoiceRealtimeEvent) =>
              writer.write(JSON.stringify(event)).pipe(Effect.ignore);
            const read = Effect.fnUntraced(function* (frame: unknown) {
              if (typeof frame !== "string") {
                return yield* Effect.fail(
                  new VoiceRealtimeControlError({
                    stage: "command-validation",
                    category: "invalid-argument",
                    reason: "non-text-frame",
                    message: "The realtime voice command was invalid.",
                  }),
                );
              }
              if (new TextEncoder().encode(frame).byteLength > VOICE_REALTIME_MAX_COMMAND_BYTES) {
                return yield* Effect.fail(
                  new VoiceRealtimeControlError({
                    stage: "command-validation",
                    category: "invalid-argument",
                    reason: "frame-too-large",
                    message: "The realtime voice command exceeded the size limit.",
                  }),
                );
              }
              const command = decode(frame);
              if (command._tag === "None") {
                return yield* Effect.fail(
                  new VoiceRealtimeControlError({
                    stage: "command-validation",
                    category: "invalid-argument",
                    reason: "invalid-command",
                    message: "The realtime voice command was invalid.",
                  }),
                );
              }
              return command.value;
            });
            const resolve = Effect.fn("VoiceRealtime.resolve")(function* (threadId: ThreadId) {
              const inspected = yield* realtime.inspect(threadId);
              switch (inspected.status) {
                case "ok":
                  return {
                    target: { projectId: inspected.thread.projectId, threadId },
                    title: realtimeVoiceText(inspected.thread.title, 120),
                    modelSelection: inspected.thread.modelSelection,
                  };
                case "not-found":
                  return yield* Effect.fail(
                    new VoiceRealtimeControlError({
                      stage: "thread-resolution",
                      category: "thread-not-found",
                      reason: "thread-not-found",
                      message:
                        "This chat isn’t saved on the server yet or no longer exists. Send a message or open an existing chat, then try Talk again.",
                    }),
                  );
                case "archived":
                  return yield* Effect.fail(
                    new VoiceRealtimeControlError({
                      stage: "thread-resolution",
                      category: "thread-archived",
                      reason: "thread-archived",
                      message: "This chat is archived. Unarchive it before starting voice here.",
                    }),
                  );
                case "deleted":
                  return yield* Effect.fail(
                    new VoiceRealtimeControlError({
                      stage: "thread-resolution",
                      category: "thread-deleted",
                      reason: "thread-deleted",
                      message: "This chat was deleted and can’t start a voice conversation.",
                    }),
                  );
                case "ineligible":
                  return yield* Effect.fail(
                    new VoiceRealtimeControlError({
                      stage: "thread-resolution",
                      category: "thread-ineligible",
                      reason: inspected.kind,
                      message:
                        "Voice conversations aren’t available in side chats or subagent threads. Switch to a regular chat and try again.",
                    }),
                  );
              }
            });

            const bridgeEnded = yield* Deferred.make<void>();
            let activeBridge: LiveKitVoiceBridge | undefined;
            let namedSession: Awaited<ReturnType<typeof openNamedTalk>> | undefined;
            let lastObservedGeminiVoice: string | undefined;
            let activeAttemptId = `va-${NodeCrypto.randomUUID().slice(0, 12)}`;
            let selectedTransport: VoiceRealtimeTransport = "livekit";
            let effectiveTransport: VoiceRealtimeTransport = "livekit";

            const start = Effect.fn("VoiceRealtime.start")(function* (
              command: VoiceRealtimeCommand,
            ) {
              if (command.type !== "start") {
                return yield* Effect.fail(
                  new VoiceRealtimeControlError({
                    stage: "command-validation",
                    category: "invalid-argument",
                    reason: "expected-start",
                    message: "Realtime voice must start with a valid start command.",
                  }),
                );
              }
              if (command.attemptId) activeAttemptId = command.attemptId;
              yield* Effect.annotateCurrentSpan({
                "voice.attempt_id": activeAttemptId,
                "voice.phase": "start",
              });
              yield* Effect.logInfo("Realtime voice attempt started", {
                attemptId: activeAttemptId,
                phase: "start",
              });
              const selected = yield* resolve(command.threadId);
              const {
                elevenLabs,
                liveKitVoice,
                superbotThreadId,
                superbotThreadIdsByProject,
                voiceRouterThreadId,
              } = yield* settings.getSettings;
              const liveKitFlag = (yield* liveKitOverrideConfig.pipe(
                Effect.provideService(ConfigProvider.ConfigProvider, configProvider),
                Effect.orElseSucceed(() => ""),
              )).trim();
              const liveKitDisabled = liveKitFlag === "0";
              const liveKitForced = liveKitFlag !== "" && liveKitFlag !== "0";
              const isLiveKitProjectUrl = Schema.is(LiveKitProjectUrl);
              const hasLiveKitValue = (
                value: typeof liveKitVoice.projectUrl | typeof liveKitVoice.apiKey,
              ) => isSecretReference(value) || (typeof value === "string" && value.trim() !== "");
              const hasAnyLiveKitConfig =
                hasLiveKitValue(liveKitVoice.projectUrl) ||
                hasLiveKitValue(liveKitVoice.apiKey) ||
                hasLiveKitValue(liveKitVoice.apiSecret);
              const liveKitConfigured =
                hasLiveKitValue(liveKitVoice.projectUrl) &&
                hasLiveKitValue(liveKitVoice.apiKey) &&
                hasLiveKitValue(liveKitVoice.apiSecret);
              const useLiveKit =
                namedTalk ||
                command.requireNamedAgent ||
                !elevenLabs.enabled ||
                command.requiredTransport === "livekit" ||
                (command.requiredTransport !== "direct-elevenlabs" &&
                  !liveKitDisabled &&
                  (liveKitForced || (liveKitVoice.enabled && hasAnyLiveKitConfig)));
              selectedTransport = useLiveKit ? "livekit" : "direct-elevenlabs";
              effectiveTransport = selectedTransport;
              yield* Effect.annotateCurrentSpan({
                "voice.transport": selectedTransport,
              });

              if (command.requiredTransport && command.requiredTransport !== selectedTransport) {
                return yield* Effect.fail(
                  new VoiceRealtimeControlError({
                    stage: "config",
                    category: "not-configured",
                    reason: "transport-unavailable",
                    message: "The requested voice transport is unavailable on this environment.",
                  }),
                );
              }
              if (!namedTalk && (command.requireNamedAgent || !elevenLabs.enabled)) {
                return yield* Effect.fail(
                  new VoiceRealtimeControlError({
                    stage: "named-dispatch",
                    category: "livekit-unavailable",
                    reason: "named-talk-unavailable",
                    message: "Gemini Live requires a Named Talk worker on this environment.",
                  }),
                );
              }
              if (
                useLiveKit &&
                !namedTalk &&
                (liveKitDisabled || (!liveKitForced && !liveKitVoice.enabled))
              ) {
                return yield* new VoiceSessionError({ reason: "livekit-not-configured" });
              }
              if (!namedTalk && (elevenLabs.apiKey === "" || !elevenLabs.voiceId))
                return yield* new VoiceSessionError({ reason: "not-configured" });
              if (
                !namedTalk &&
                (elevenLabs.zeroRetention || elevenLabs.serverLocation !== "global")
              )
                return yield* new VoiceSessionError({ reason: "zero-retention-unavailable" });

              if (!useLiveKit) {
                const key = yield* requireSettingsSecret(resolver, elevenLabs.apiKey).pipe(
                  Effect.tapError((cause) =>
                    Effect.logWarning("Failed to resolve ElevenLabs API key", {
                      attemptId: activeAttemptId,
                      reason: cause._tag,
                    }),
                  ),
                  Effect.mapError(() => new VoiceSessionError({ reason: "unreadable-key" })),
                );
                const value = yield* mintElevenRealtimeSecret(
                  Redacted.make(key),
                  elevenLabs.voiceId,
                ).pipe(Effect.provideService(HttpClient.HttpClient, http));
                yield* Effect.annotateCurrentSpan({
                  "voice.phase": "ready",
                  "voice.transport": effectiveTransport,
                });
                yield* Effect.logInfo("Realtime voice attempt ready", {
                  attemptId: activeAttemptId,
                  phase: "ready",
                  selectedTransport,
                  effectiveTransport,
                  sdkReady: true,
                  bridgeReady: false,
                });
                yield* send({
                  type: "ready",
                  value,
                  threadId: command.threadId,
                  attemptId: activeAttemptId,
                  selectedTransport,
                  effectiveTransport,
                  sdkReady: true,
                  bridgeReady: false,
                });
                yield* send({ type: "target", threadId: command.threadId, title: selected.title });
                return selected;
              }

              // Fail closed: never silently fall back to direct ElevenLabs when LiveKit is selected.
              if (!liveKitConfigured) {
                return yield* new VoiceSessionError({ reason: "livekit-not-configured" });
              }
              if (namedTalk && !clusterBind && !hasLiveKitValue(liveKitVoice.geminiApiKey)) {
                return yield* Effect.fail(
                  new VoiceRealtimeControlError({
                    stage: "config",
                    category: "not-configured",
                    reason: "gemini-key-missing",
                    message:
                      "Add your Gemini Live API key in Settings → Voice to start Named LiveKit Talk. Fallback to ElevenLabs, Chirp, or fixtures is disabled.",
                  }),
                );
              }

              // Batch all secret references into one resolver.read call so external vaults prompt at most once,
              // while also accepting server-stored literal credentials matching ElevenLabs.
              const refs: Array<SecretReference> = [];
              let elevenRefIndex: number | undefined;
              let liveKitUrlRefIndex: number | undefined;
              let liveKitKeyRefIndex: number | undefined;
              let liveKitSecretRefIndex: number | undefined;
              let geminiRefIndex: number | undefined;
              if (!namedTalk && isSecretReference(elevenLabs.apiKey)) {
                elevenRefIndex = refs.length;
                refs.push(elevenLabs.apiKey);
              }
              if (isSecretReference(liveKitVoice.projectUrl)) {
                liveKitUrlRefIndex = refs.length;
                refs.push(liveKitVoice.projectUrl);
              }
              if (isSecretReference(liveKitVoice.apiKey)) {
                liveKitKeyRefIndex = refs.length;
                refs.push(liveKitVoice.apiKey);
              }
              if (isSecretReference(liveKitVoice.apiSecret)) {
                liveKitSecretRefIndex = refs.length;
                refs.push(liveKitVoice.apiSecret);
              }
              if (namedTalk && !clusterBind && isSecretReference(liveKitVoice.geminiApiKey)) {
                geminiRefIndex = refs.length;
                refs.push(liveKitVoice.geminiApiKey);
              }
              const hasLiveKitRefs =
                liveKitUrlRefIndex !== undefined ||
                liveKitKeyRefIndex !== undefined ||
                liveKitSecretRefIndex !== undefined;

              const resolved =
                refs.length > 0
                  ? yield* resolver.read(refs).pipe(
                      Effect.tapError((cause) =>
                        Effect.logWarning("Failed to resolve LiveKit/Gemini voice secrets", {
                          attemptId: activeAttemptId,
                          cause,
                        }),
                      ),
                      Effect.mapError(() =>
                        namedTalk && geminiRefIndex !== undefined
                          ? new VoiceRealtimeControlError({
                              stage: "secret-read",
                              category: hasLiveKitRefs
                                ? "livekit-unreadable-key"
                                : "unreadable-key",
                              reason: hasLiveKitRefs
                                ? "named-talk-secret-unreadable"
                                : "gemini-key-unreadable",
                              message: hasLiveKitRefs
                                ? "Couldn’t read the LiveKit or Gemini Live credentials from their secret source. Unlock the vault or update the credentials in Settings → Voice."
                                : "Couldn’t read the Gemini Live API key from its secret source. Unlock the vault or save the key directly in Settings → Voice.",
                            })
                          : new VoiceSessionError({ reason: "livekit-unreadable-key" }),
                      ),
                    )
                  : [];
              const elevenKey =
                elevenRefIndex === undefined
                  ? (elevenLabs.apiKey as string)
                  : resolved[elevenRefIndex];
              const rawLiveKitUrl =
                liveKitUrlRefIndex === undefined
                  ? (liveKitVoice.projectUrl as string)
                  : resolved[liveKitUrlRefIndex];
              const liveKitKey =
                liveKitKeyRefIndex === undefined
                  ? (liveKitVoice.apiKey as string)
                  : resolved[liveKitKeyRefIndex];
              const liveKitSecret =
                liveKitSecretRefIndex === undefined
                  ? (liveKitVoice.apiSecret as string)
                  : resolved[liveKitSecretRefIndex];
              if (
                rawLiveKitUrl === undefined ||
                rawLiveKitUrl.trim() === "" ||
                liveKitKey === undefined ||
                liveKitKey.trim() === "" ||
                liveKitSecret === undefined ||
                liveKitSecret.trim() === ""
              ) {
                return yield* new VoiceSessionError({ reason: "livekit-unreadable-key" });
              }
              const liveKitProjectUrl = rawLiveKitUrl.trim().replace(/\/$/, "");
              if (!isLiveKitProjectUrl(liveKitProjectUrl)) {
                return yield* new VoiceSessionError({ reason: "livekit-not-configured" });
              }

              if (namedTalk) {
                const rawGeminiApiKey = clusterBind
                  ? undefined
                  : geminiRefIndex === undefined
                    ? (liveKitVoice.geminiApiKey as string)
                    : resolved[geminiRefIndex];
                if (
                  !clusterBind &&
                  (rawGeminiApiKey === undefined || rawGeminiApiKey.trim() === "")
                ) {
                  return yield* Effect.fail(
                    new VoiceRealtimeControlError({
                      stage: "secret-read",
                      category: "unreadable-key",
                      reason: "gemini-key-unreadable",
                      message:
                        "Couldn’t read the Gemini Live API key from its secret source. Unlock the vault or save the key directly in Settings → Voice.",
                    }),
                  );
                }
                const geminiApiKey = rawGeminiApiKey?.trim() ?? "";
                if (!clusterBind && !isValidGeminiLiveApiKey(geminiApiKey)) {
                  return yield* Effect.fail(
                    new VoiceRealtimeControlError({
                      stage: "config",
                      category: "not-configured",
                      reason: "gemini-key-invalid",
                      message:
                        "The configured Gemini Live API key is invalid. Update it in Settings → Voice.",
                    }),
                  );
                }
                if (Option.isNone(environment)) {
                  return yield* new VoiceSessionError({ reason: "livekit-unavailable" });
                }
                const environmentId = yield* environment.value.getEnvironmentId;
                const projectSuperbotThreadId =
                  superbotThreadIdsByProject?.[selected.target.projectId] ?? null;
                if (
                  clusterBind &&
                  (clusterThread !== selected.target.threadId ||
                    projectSuperbotThreadId !== selected.target.threadId)
                ) {
                  return yield* Effect.fail(
                    new VoiceRealtimeControlError({
                      stage: "thread-resolution",
                      category: "invalid-argument",
                      reason: "cluster-project-superbot",
                      message:
                        "Cluster voice requires the selected project's configured Superbot thread.",
                    }),
                  );
                }
                const configuredSuperbotCandidates = [
                  projectSuperbotThreadId,
                  superbotThreadId,
                  voiceRouterThreadId,
                ].filter((id): id is ThreadId => id !== null);
                let activeConfiguredSuperbotThreadId: ThreadId | null = null;
                for (const candidate of configuredSuperbotCandidates) {
                  if (candidate === selected.target.threadId) {
                    activeConfiguredSuperbotThreadId = candidate;
                    break;
                  }
                  const inspected = yield* realtime.inspect(candidate);
                  if (inspected.status === "ok") {
                    activeConfiguredSuperbotThreadId = candidate;
                    break;
                  }
                }
                if (
                  activeConfiguredSuperbotThreadId !== null &&
                  selected.target.threadId !== activeConfiguredSuperbotThreadId
                ) {
                  return yield* Effect.fail(
                    new VoiceRealtimeControlError({
                      stage: "thread-resolution",
                      category: "thread-ineligible",
                      reason: "named-talk-thread",
                      message:
                        "Named Talk is bound to the durable Superbot thread and cannot target a regular task thread.",
                    }),
                  );
                }
                yield* Effect.logInfo("Named LiveKit Talk selected", {
                  attemptId: activeAttemptId,
                  environmentId,
                  threadId: selected.target.threadId,
                });
                if (
                  command.modelSelection &&
                  !modelSelectionsEqual(command.modelSelection, selected.modelSelection)
                ) {
                  return yield* Effect.fail(
                    new VoiceRealtimeControlError({
                      stage: "thread-resolution",
                      category: "invalid-argument",
                      reason: "named-talk-model",
                      message: "Save the selected model for this chat before starting Named Talk.",
                    }),
                  );
                }
                const requestedSpeechMode =
                  namedTalkSpeechModeRaw === ""
                    ? "gemini-live"
                    : parseNamedTalkSpeechMode(namedTalkSpeechModeRaw);
                if (
                  namedTalkDirectory === "" ||
                  namedTalkWorkerKey === "" ||
                  requestedSpeechMode !== "gemini-live"
                ) {
                  return yield* Effect.fail(
                    new VoiceRealtimeControlError({
                      stage: "config",
                      category: "not-configured",
                      reason: "named-talk-unavailable",
                      message:
                        requestedSpeechMode !== "gemini-live"
                          ? "Named LiveKit Talk only supports gemini-live on the enabled Dev route. Fallback to ElevenLabs, Chirp, or fixtures is disabled."
                          : "Named LiveKit Talk configuration is incomplete on this server.",
                    }),
                  );
                }
                const run = Effect.runPromiseWith(yield* Effect.context<never>());
                const ended = () => {
                  void run(Deferred.succeed(bridgeEnded, undefined));
                };
                yield* Effect.addFinalizer(() =>
                  Effect.promise(() => namedSession?.stop() ?? Promise.resolve()),
                );
                const scopedProjectId =
                  projectSuperbotThreadId !== null &&
                  selected.target.threadId === projectSuperbotThreadId
                    ? selected.target.projectId
                    : null;
                const nowMap = yield* makeNamedTalkNowMap({
                  threads,
                  target: selected.target,
                  scopedProjectId,
                  superbot: { title: selected.title, modelSelection: selected.modelSelection },
                  environmentLabel: yield* environment.value.getDescriptor.pipe(
                    Effect.map((descriptor) => descriptor.label),
                    Effect.catchCause(() => Effect.succeed(String(environmentId))),
                  ),
                  project: Option.isNone(projects)
                    ? null
                    : yield* projects.value.getShell(selected.target.projectId).pipe(
                        Effect.map(Option.getOrNull),
                        Effect.catchCause(() => Effect.succeed(null)),
                      ),
                });
                namedSession = yield* Effect.tryPromise({
                  try: (signal) =>
                    openNamedTalk({
                      clusterBind,
                      sharedOwnerId,
                      onHandoff: () => {
                        void run(
                          send({ type: "provider-event", event: { type: "t3.named-handoff" } }),
                        ).then(ended, ended);
                      },
                      directory: namedTalkDirectory,
                      workerKey: namedTalkWorkerKey,
                      environmentId,
                      threadId: selected.target.threadId,
                      modelSelection: selected.modelSelection,
                      title: selected.title,
                      expectedSpeechMode: "gemini-live",
                      url: liveKitProjectUrl,
                      apiKey: liveKitKey,
                      apiSecret: liveKitSecret,
                      geminiApiKey,
                      geminiVoice: liveKitVoice.geminiVoice,
                      ...(command.resumeTalkSessionId !== undefined
                        ? { resumeTalkSessionId: command.resumeTalkSessionId }
                        : {}),
                      signal,
                      nowSeconds: () =>
                        run(Effect.map(Clock.currentTimeMillis, (now) => now / 1000)),
                      isBusy: () =>
                        run(
                          Effect.gen(function* () {
                            const targetBusy = yield* threads
                              .getProjectThreadRecords(selected.target, ["runs"])
                              .pipe(
                                Effect.map((records) =>
                                  records.runs.some(
                                    (threadRun) =>
                                      !ThreadManagement.isTerminalRunStatus(threadRun.status),
                                  ),
                                ),
                                Effect.orElseSucceed(() => false),
                              );
                            if (targetBusy) return true;
                            if (typeof threads.getShellSnapshot !== "function") return false;
                            return yield* threads
                              .getShellSnapshot({
                                location: "active",
                                ...(scopedProjectId !== null ? { projectId: scopedProjectId } : {}),
                                unsettledOnly: true,
                              })
                              .pipe(
                                Effect.map((snapshot) =>
                                  snapshot.threads.some(
                                    (thread) =>
                                      thread.activeRunId !== null &&
                                      (scopedProjectId === null ||
                                        thread.projectId === scopedProjectId),
                                  ),
                                ),
                                Effect.orElseSucceed(() => false),
                              );
                          }),
                        ),
                      onAcknowledgment: () => {
                        void run(send({ type: "provider-event", event: { type: "t3.named-ack" } }));
                      },
                      onRun: () => {
                        void run(send({ type: "provider-event", event: { type: "t3.named-run" } }));
                      },
                      onTranscript: (entry) => {
                        void run(
                          send({
                            type: "provider-event",
                            event: {
                              type: `t3.named-transcript.${entry.role}`,
                              item_id: entry.id.slice(0, 128),
                              transcript: entry.text,
                              confirmed: true,
                            },
                          }),
                        );
                      },
                      submit: bindNamedTalkThreadWork(
                        threads,
                        realtime,
                        selected.target,
                        selected.title,
                        selected.modelSelection,
                      ),
                      ended,
                      interruptTask: (task) =>
                        run(
                          Effect.gen(function* () {
                            const shell = yield* threads.getThreadShell(
                              ThreadId.make(task.threadId),
                            );
                            if (shell === null) return yield* Effect.fail("task-unavailable");
                            const result = yield* threads.interruptThread({
                              projectId: shell.projectId,
                              threadId: shell.id,
                              runId: RunId.make(task.runId),
                              commandId: CommandId.make(`named-talk-command:${task.turnId}`),
                              reason: "Voice command",
                            });
                            if (result.type !== "interrupt_requested") {
                              return yield* Effect.fail("task-not-running");
                            }
                          }),
                        ),
                      onLocalTurn: (exchange) => {
                        void run(nowMap.noteLocalTurn(exchange));
                      },
                      audit: (event, details) => {
                        void run(
                          Effect.logInfo("Named LiveKit Talk", {
                            event,
                            attemptId: activeAttemptId,
                            ...details,
                          }),
                        );
                      },
                    }),
                  catch: (error) => {
                    const stage = isNamedTalkStartupError(error) ? error.stage : "named-dispatch";
                    const startupReason = isNamedTalkStartupError(error)
                      ? error.reason
                      : "dispatch-failed";
                    const message =
                      startupReason === "speech-mode-mismatch"
                        ? "The named LiveKit Talk worker (t3-superbot-local) is not running in gemini-live mode. Fallback to ElevenLabs, Chirp, or fixtures is disabled."
                        : startupReason === "concurrent-session"
                          ? "Another named LiveKit Talk session is already active on this Dev server. End it before starting a new Talk session."
                          : startupReason === "worker-auth"
                            ? "The named LiveKit Talk worker did not authenticate in time. Check that t3-superbot-local is running with matching credentials."
                            : startupReason === "config"
                              ? "Named LiveKit Talk configuration is incomplete on this server."
                              : "Could not connect to the named LiveKit Talk worker (t3-superbot-local). Check LiveKit connectivity and worker status.";
                    return new VoiceRealtimeControlError({
                      stage,
                      category: stage === "config" ? "not-configured" : "livekit-unavailable",
                      reason: "named-talk-unavailable",
                      message,
                    });
                  },
                });
                const activeNamedSession = namedSession;
                const publishNowMap = activeNamedSession.publishNowMap;
                if (publishNowMap !== undefined) {
                  yield* nowMap.run(publishNowMap).pipe(
                    Effect.catchCause((cause) =>
                      Effect.logWarning("Named Talk now map stopped", { cause }),
                    ),
                    Effect.forkIn(scope),
                  );
                }
                lastObservedGeminiVoice = liveKitVoice.geminiVoice;
                const settingsChanges = yield* settings.subscribeChanges;
                yield* settingsChanges.pipe(
                  Stream.runForEach((nextSettings) =>
                    Effect.sync(() => {
                      const nextVoice = nextSettings.liveKitVoice.geminiVoice;
                      if (nextVoice === lastObservedGeminiVoice) return;
                      lastObservedGeminiVoice = nextVoice;
                      activeNamedSession.setVoice?.(nextVoice);
                    }),
                  ),
                  Effect.forkIn(scope),
                );
                yield* send({
                  type: "room-ready",
                  url: liveKitProjectUrl,
                  token: namedSession.token,
                  threadId: command.threadId,
                  inputTrack: namedSession.inputTrack,
                  outputTrack: namedSession.outputTrack,
                  attemptId: activeAttemptId,
                  selectedTransport,
                  effectiveTransport,
                  namedAgent: true,
                  namedSpeechMode: namedSession.speechMode,
                  ...(namedSession.talkSessionId !== undefined
                    ? { talkSessionId: namedSession.talkSessionId }
                    : {}),
                });
                yield* send({ type: "target", threadId: command.threadId, title: selected.title });
                yield* send({ type: "provider-event", event: { type: "session.created" } });
                return selected;
              }
              if (elevenKey === undefined || elevenKey.trim() === "") {
                return yield* new VoiceSessionError({ reason: "unreadable-key" });
              }
              const elevenClientSecret = yield* mintElevenRealtimeSecret(
                Redacted.make(elevenKey),
                elevenLabs.voiceId,
              ).pipe(Effect.provideService(HttpClient.HttpClient, http));

              const nowSeconds = (yield* Clock.currentTimeMillis) / 1000;
              const room = createLiveKitRoomCredentials({
                apiKey: liveKitKey,
                apiSecret: liveKitSecret,
                nowSeconds,
              });
              const bridgeQueue = yield* Queue.unbounded<BridgeMessage>();
              yield* Effect.addFinalizer(() =>
                Effect.promise(async () => {
                  await activeBridge?.stop().catch(() => undefined);
                }),
              );

              const bridge = yield* Effect.tryPromise({
                try: (signal) =>
                  openBridge({
                    url: liveKitProjectUrl,
                    peerToken: room.peerToken,
                    participant: room.browserIdentity,
                    inputTrack: room.inputTrack,
                    outputTrack: room.outputTrack,
                    elevenClientSecret,
                    signal,
                    onEvent: (event) => {
                      Queue.offerUnsafe(bridgeQueue, { type: "provider-event", event });
                    },
                    onRecoverableError: (details) => {
                      Queue.offerUnsafe(bridgeQueue, {
                        type: "provider-warning",
                        category: details.category,
                        ...(details.providerCode === undefined
                          ? {}
                          : { providerCode: details.providerCode }),
                      });
                    },
                    onEnd: (cause, category, providerCode) => {
                      Queue.offerUnsafe(bridgeQueue, {
                        type: "provider-end",
                        cause,
                        ...(category === undefined ? {} : { category }),
                        ...(providerCode === undefined ? {} : { providerCode }),
                      });
                    },
                  }),
                catch: () => new VoiceSessionError({ reason: "livekit-unavailable" }),
              }).pipe(
                Effect.timeout("15 seconds"),
                Effect.mapError((error) =>
                  isVoiceSessionError(error)
                    ? error
                    : new VoiceSessionError({ reason: "livekit-unavailable" }),
                ),
              );
              activeBridge = bridge;

              yield* Effect.annotateCurrentSpan({
                "voice.phase": "ready",
                "voice.transport": effectiveTransport,
              });
              yield* Effect.logInfo("Realtime voice attempt ready", {
                attemptId: activeAttemptId,
                phase: "ready",
                selectedTransport,
                effectiveTransport,
                sdkReady: true,
                bridgeReady: true,
              });
              yield* send({
                type: "room-ready",
                url: liveKitProjectUrl,
                token: room.browserToken,
                threadId: command.threadId,
                inputTrack: room.inputTrack,
                outputTrack: room.outputTrack,
                attemptId: activeAttemptId,
                selectedTransport,
                effectiveTransport,
                sdkReady: true,
                bridgeReady: true,
              });
              yield* send({ type: "target", threadId: command.threadId, title: selected.title });

              yield* Effect.gen(function* () {
                while (true) {
                  const message = yield* Queue.take(bridgeQueue);
                  if (message.type === "provider-warning") {
                    yield* Effect.logWarning("Realtime voice provider recoverable error", {
                      attemptId: activeAttemptId,
                      phase: "provider-ws",
                      selectedTransport,
                      effectiveTransport,
                      stage: "provider-ws",
                      category: message.category,
                      ...(message.providerCode === undefined
                        ? {}
                        : { providerCode: message.providerCode }),
                    }).pipe(
                      Effect.withSpan("VoiceRealtime.bridgeWarning", {
                        attributes: {
                          "voice.attempt_id": activeAttemptId,
                          "voice.transport": effectiveTransport,
                          "voice.stage": "provider-ws",
                          "voice.category": message.category,
                          ...(message.providerCode === undefined
                            ? {}
                            : { "voice.provider_code": message.providerCode }),
                        },
                      }),
                    );
                    continue;
                  }
                  if (message.type === "provider-end") {
                    const stage: VoiceRealtimeFailureStage =
                      message.cause === "room-closed" ? "livekit-bridge" : "provider-ws";
                    const category: VoiceRealtimeErrorCategory =
                      message.category ??
                      (message.cause === "provider-idle-timeout"
                        ? "session-idle-timeout"
                        : message.cause === "room-closed"
                          ? "room-closed"
                          : message.cause === "invalid-event"
                            ? "invalid-event"
                            : message.cause === "input-backpressure"
                              ? "input-backpressure"
                              : "provider-rejected");
                    yield* Effect.logWarning("Realtime voice bridge ended", {
                      attemptId: activeAttemptId,
                      phase: stage,
                      selectedTransport,
                      effectiveTransport,
                      stage,
                      category,
                      cause: message.cause,
                      ...(message.providerCode === undefined
                        ? {}
                        : { providerCode: message.providerCode }),
                    }).pipe(
                      Effect.withSpan("VoiceRealtime.bridgeEnd", {
                        attributes: {
                          "voice.attempt_id": activeAttemptId,
                          "voice.transport": effectiveTransport,
                          "voice.stage": stage,
                          "voice.category": category,
                          "voice.cause": message.cause,
                          ...(message.providerCode === undefined
                            ? {}
                            : { "voice.provider_code": message.providerCode }),
                        },
                      }),
                    );
                    yield* send({
                      type: "provider-end",
                      cause: message.cause,
                      attemptId: activeAttemptId,
                      selectedTransport,
                      effectiveTransport,
                      stage,
                      category,
                      ...(message.providerCode === undefined
                        ? {}
                        : { providerCode: message.providerCode }),
                    });
                    yield* Deferred.succeed(bridgeEnded, undefined);
                    return;
                  }
                  yield* send(message);
                }
              }).pipe(Effect.forkIn(scope));

              return selected;
            });

            let binding: Effect.Success<ReturnType<typeof start>> | undefined;
            // Chats the user chose to talk to in this connection; a spoken turn goes nowhere else.
            const selectedChats = new Set<ThreadId>();
            const operations = new Set<string>();
            const fail = (
              operationId?: string,
              reason?: Extract<VoiceRealtimeEvent, { type: "error" }>["reason"],
              message = "That voice action is unavailable in this conversation.",
              options?: {
                readonly stage?: VoiceRealtimeFailureStage;
                readonly category?: VoiceRealtimeErrorCategory;
              },
            ) =>
              send({
                type: "error",
                attemptId: activeAttemptId,
                selectedTransport,
                effectiveTransport,
                stage: options?.stage ?? "turn-routing",
                ...(options?.category === undefined ? {} : { category: options.category }),
                ...(operationId === undefined ? {} : { operationId }),
                ...(reason === undefined ? {} : { reason }),
                message,
              });

            const reportFailure = Effect.fnUntraced(function* (error: unknown) {
              const diag = classifyStartFailure(error);
              yield* Effect.annotateCurrentSpan({
                "voice.attempt_id": activeAttemptId,
                "voice.phase": diag.stage,
                "voice.stage": diag.stage,
                "voice.category": diag.category,
                "voice.transport": selectedTransport,
              });
              yield* Effect.logWarning("Realtime voice attempt failed", {
                attemptId: activeAttemptId,
                phase: diag.stage,
                selectedTransport,
                effectiveTransport,
                stage: diag.stage,
                category: diag.category,
                reason: diag.reason,
              });
              yield* send({
                type: "error",
                attemptId: activeAttemptId,
                selectedTransport,
                effectiveTransport,
                stage: diag.stage,
                category: diag.category,
                message: diag.message,
              });
            });

            const readLoop = Effect.gen(function* () {
              while (true) {
                const pulled =
                  namedTalk && binding === undefined
                    ? yield* reader.pull.pipe(Effect.timeoutOption("30 seconds"))
                    : Option.some(yield* reader.pull);
                if (Option.isNone(pulled)) return;
                for (const frame of pulled.value) {
                  const parsed = yield* read(frame).pipe(Effect.result);
                  if (parsed._tag === "Failure") {
                    yield* reportFailure(parsed.failure);
                    return;
                  }
                  const command = parsed.success;
                  if (command.type === "stop") return;
                  if (command.type === "keepalive") {
                    if (binding !== undefined) {
                      yield* send({ type: "provider-event", event: { type: "t3.keepalive" } });
                    }
                    continue;
                  }
                  if (binding === undefined) {
                    const started = yield* start(command).pipe(Effect.result);
                    if (started._tag === "Failure") {
                      yield* reportFailure(started.failure);
                      return;
                    }
                    binding = started.success;
                    selectedChats.add(binding.target.threadId);
                    continue;
                  }
                  if (namedSession) {
                    if (command.type === "start") {
                      yield* reportFailure(
                        new VoiceRealtimeControlError({
                          stage: "command-validation",
                          category: "invalid-argument",
                          reason: "duplicate-start",
                          message: "Realtime voice is already started on this connection.",
                        }),
                      );
                      return;
                    }
                    if (command.type === "interrupt") {
                      namedSession.interrupt();
                      yield* send({
                        type: "provider-event",
                        event: { type: "t3.named-interrupted" },
                      });
                    }
                    if (command.type === "set-voice") {
                      lastObservedGeminiVoice = command.voice;
                      namedSession.setVoice?.(command.voice);
                    }
                    if (command.type === "select" && command.threadId !== binding.target.threadId) {
                      yield* fail(
                        undefined,
                        undefined,
                        "Start a new Talk session to change chats.",
                      );
                      return;
                    }
                    continue;
                  }
                  if (command.type === "set-voice") {
                    continue;
                  }
                  if (command.type === "start") {
                    yield* reportFailure(
                      new VoiceRealtimeControlError({
                        stage: "command-validation",
                        category: "invalid-argument",
                        reason: "duplicate-start",
                        message: "Realtime voice is already started on this connection.",
                      }),
                    );
                    return;
                  }
                  if (command.type === "select") {
                    if (
                      selectedChats.size >= MAX_OPERATIONS &&
                      !selectedChats.has(command.threadId)
                    ) {
                      yield* fail(undefined, undefined, undefined, {
                        stage: "turn-routing",
                        category: "router-unavailable",
                      });
                      continue;
                    }
                    const selected = yield* resolve(command.threadId).pipe(Effect.result);
                    if (selected._tag === "Failure") {
                      const diag = classifyStartFailure(selected.failure);
                      yield* Effect.logWarning("Realtime voice thread switch failed", {
                        attemptId: activeAttemptId,
                        phase: diag.stage,
                        selectedTransport,
                        effectiveTransport,
                        stage: diag.stage,
                        category: diag.category,
                        reason: diag.reason,
                      });
                      yield* fail(undefined, undefined, diag.message, {
                        stage: diag.stage,
                        category: diag.category,
                      });
                      continue;
                    }
                    binding = selected.success;
                    selectedChats.add(command.threadId);
                    yield* send({
                      type: "target",
                      threadId: command.threadId,
                      title: binding.title,
                    });
                    continue;
                  }
                  if (command.type === "speak") {
                    if (activeBridge !== undefined) {
                      activeBridge.speak(command.resultId, command.text);
                    }
                    continue;
                  }
                  if (command.type === "interrupt") {
                    if (activeBridge !== undefined) {
                      activeBridge.interrupt(command.reason);
                    }
                    continue;
                  }
                  const { operationId } = command;
                  const threadId = command.threadId ?? binding.target.threadId;
                  const submitting = command.type === "submit";
                  if (submitting && !selectedChats.has(threadId)) {
                    yield* fail(operationId, "operation-rejected");
                    continue;
                  }
                  const selected =
                    threadId === binding.target.threadId
                      ? binding
                      : yield* resolve(threadId).pipe(
                          // Only a resolved thread-state rejection means the chat is unavailable;
                          // any other error is a storage/read failure and says nothing about the turn.
                          Effect.catch((error) =>
                            Effect.succeed(
                              isVoiceRealtimeControlError(error) || isVoiceSessionError(error)
                                ? ("gone" as const)
                                : ("unread" as const),
                            ),
                          ),
                        );
                  if (selected === "gone" || selected === "unread") {
                    const archived =
                      selected === "gone" && !submitting
                        ? yield* realtime.isArchived(threadId).pipe(Effect.option)
                        : undefined;
                    // A deleted chat owes no reply, so the client stops asking. An archived chat
                    // may return, and a failed read is retried on the next connection.
                    yield* fail(
                      operationId,
                      submitting
                        ? "operation-rejected"
                        : archived === undefined || archived._tag === "None"
                          ? undefined
                          : archived.value
                            ? "chat-archived"
                            : "operation-not-found",
                    );
                    continue;
                  }
                  const { target, title } = selected;
                  const work = bindVoiceThreadWork(threads, target);
                  const operation = `${threadId}:${operationId}`;
                  if (operations.size >= MAX_OPERATIONS && !operations.has(operation)) {
                    yield* fail(operationId, submitting ? "operation-rejected" : undefined);
                    continue;
                  }
                  const text =
                    command.type === "submit" ? realtimeVoiceText(command.text, 4000) : undefined;
                  if (text === "[credential removed]") {
                    yield* fail(operationId, "operation-rejected");
                    continue;
                  }
                  // Listening sounds are not turns: they would cost a model call and an answer.
                  if (text !== undefined && classifyVoiceTurn(text, false).kind !== "utterance") {
                    yield* fail(operationId, "not-a-turn");
                    continue;
                  }
                  // A recovered turn is found by the message its own operation wrote in that chat,
                  // so a reconnect can only hear replies to what the user said there.
                  const submitResult = yield* Effect.gen(function* () {
                    if (text !== undefined) {
                      return yield* work.submit(
                        operationId,
                        text,
                        command.type === "submit" ? command.modelSelection : undefined,
                      );
                    }
                    const recovered = yield* work.recover(operationId);
                    if (recovered === null) return "not-found" as const;
                    if (recovered.runId === null) return null;
                    return yield* work.status(recovered.runId);
                  }).pipe(Effect.result);
                  if (submitResult._tag === "Failure") {
                    if (isProviderInstanceDisabledError(submitResult.failure)) {
                      yield* Effect.logWarning("Realtime voice turn rejected: provider disabled", {
                        attemptId: activeAttemptId,
                        stage: "turn-routing",
                        reason: "provider-instance-disabled",
                      });
                      yield* fail(
                        operationId,
                        "operation-rejected",
                        "The selected provider for this chat is disabled. Choose an enabled provider and try again.",
                      );
                      continue;
                    }
                    yield* fail(operationId, undefined, "T3 could not send that to the chat.");
                    continue;
                  }
                  const receipt = submitResult.success;
                  if (receipt === "not-found") {
                    yield* fail(
                      operationId,
                      "operation-not-found",
                      "T3 did not receive that turn.",
                    );
                    continue;
                  }
                  if (receipt === null) {
                    yield* fail(operationId, undefined, "T3 could not send that to the chat.");
                    continue;
                  }
                  yield* send({
                    type: "receipt",
                    operationId,
                    runId: receipt.runId,
                    status: receipt.status,
                    threadId,
                  });
                  if (operations.has(operation)) continue;
                  operations.add(operation);
                  // The orchestrator can move a turn's message to another run after the receipt: a
                  // steer that missed its turn starts a new one, and a queued turn can be promoted
                  // into the running one. The reply owed is the one from the run that has the
                  // message when the watched run ends, so the watch follows it there.
                  const deliver: (runId: RunId) => Effect.Effect<void> = Effect.fn(
                    "VoiceRealtime.deliver",
                  )(function* (runId) {
                    const result = yield* yield* realtime.watch({ target, runId, title });
                    // A steer decided just as its turn finished is re-homed when its effect runs,
                    // which can be after the run is seen to end. A stuck effect must not hold back
                    // a reply that is already here, so the wait is bounded.
                    yield* work.steerSettled(operationId).pipe(Effect.timeoutOption("10 seconds"));
                    const moved = yield* work.recover(operationId).pipe(
                      Effect.map((message) => message?.runId ?? null),
                      Effect.orElseSucceed(() => null),
                    );
                    const next =
                      moved === null || moved === runId
                        ? null
                        : yield* work.status(moved).pipe(Effect.orElseSucceed(() => null));
                    if (next !== null) {
                      yield* send({
                        type: "receipt",
                        operationId,
                        runId: next.runId,
                        status: next.status,
                        threadId,
                      });
                      return yield* deliver(next.runId);
                    }
                    yield* result
                      ? send({ ...result, operationId })
                      : fail(
                          operationId,
                          undefined,
                          "T3 could not deliver that reply. Reconnect to try again.",
                        );
                  });
                  yield* deliver(receipt.runId).pipe(Effect.forkIn(scope));
                }
              }
            });

            yield* Effect.raceFirst(readLoop, Deferred.await(bridgeEnded));
          }).pipe(
            // Named Talk stays open as long as the client keeps it; the client heartbeats it.
            (effect) => (namedTalk ? effect : Effect.timeout(effect, "310 seconds")),
            Effect.catch((caught) => {
              const error: unknown = caught;
              // Provider or storage errors may contain request details; log only redacted metadata.
              if (isVoiceRealtimeControlError(error)) {
                return Effect.logWarning("Realtime voice connection ended", {
                  stage: error.stage,
                  category: error.category,
                  reason: error.reason,
                });
              }
              if (isVoiceSessionError(error)) {
                return Effect.logWarning("Realtime voice connection ended", {
                  reason: error.reason,
                });
              }
              return Effect.void;
            }),
          ),
        );
        return HttpServerResponse.empty();
      }),
    );
  }),
);
