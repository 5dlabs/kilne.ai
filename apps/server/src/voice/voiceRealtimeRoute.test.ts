// @effect-diagnostics-next-line nodeBuiltinImport:off -- Test Sec-WebSocket-Key generation.
import * as NodeCrypto from "node:crypto";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- Raw HTTP upgrade handshake header probe in tests.
import * as NodeHttp from "node:http";
import * as NodePlatformCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as FileSystem from "effect/FileSystem";
import * as Redacted from "effect/Redacted";
import { connectNamedTalkWorker } from "../../../livekit-agent/src/namedTalkClient.ts";
import { ServerConfig } from "../config.ts";
import {
  ServerEnvironment,
  ServerEnvironmentIdentity,
  layerIdentity,
} from "../environment/ServerEnvironment.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import {
  DEV_NAMED_TALK_INGRESS_ATTESTATION_HEADER,
  devNamedTalkPairedGrantSecretKey,
  makeNamedTalkOpener,
  PAIRED_NAMED_TALK_SUBJECT,
} from "./NamedLiveKitTalk.ts";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthSessionId,
  DEFAULT_SERVER_SETTINGS,
  EnvironmentHttpApi,
  EnvironmentId,
  AuthStandardClientScopes,
  ProjectId,
  ProviderInstanceId,
  RunId,
  SecretProviderId,
  ThreadId,
  VOICE_REALTIME_PATH,
  VoiceRealtimeEvent,
} from "@t3tools/contracts";
import { it } from "@effect/vitest";
import * as SecretResolver from "@t3tools/secret-provider-core/server/SecretResolver";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import {
  FetchHttpClient,
  HttpClient,
  HttpClientResponse,
  HttpRouter,
  HttpServer,
} from "effect/http";
import type * as NetAddress from "effect/net/NetAddress";
import { expect, vi } from "vite-plus/test";
import * as AuthHttp from "../auth/http.ts";
import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import * as SessionStore from "../auth/SessionStore.ts";
import { makeDpopKey } from "../auth/dpop.testkit.ts";
import {
  CLOUD_ENDPOINT_CONFIRMED_ORIGIN,
  CLOUD_ENDPOINT_RUNTIME_CONFIG,
  CLOUD_LINK_REVOKED,
  CLOUD_LINKED_USER_ID,
} from "../cloud/config.ts";
import * as CloudManagedEndpointRuntime from "../cloud/ManagedEndpointRuntime.ts";
import * as DateTime from "effect/DateTime";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as ServerSettings from "../serverSettings.ts";
import type { OpenLiveKitVoiceBridgeInput } from "./LiveKitVoiceBridge.ts";
import {
  LiveKitVoiceBridgeOpener,
  NamedTalkOpener,
  voiceRealtimeRouteLayer,
} from "./voiceRealtimeRoute.ts";

const decode = Schema.decodeUnknownSync(Schema.fromJsonString(VoiceRealtimeEvent));
const primary = ThreadId.make("voice-primary");
const other = ThreadId.make("voice-other");
const archived = ThreadId.make("voice-archived");
const unreadable = ThreadId.make("voice-unreadable");
const projectId = ProjectId.make("voice-project");
const runId = RunId.make("run:thread:primary%3A1");
const laterRunId = RunId.make("run:thread:primary%3A2");
const shell = (id: ThreadId) =>
  ({ id, projectId, title: id, archivedAt: null, deletedAt: null, lineage: {} }) as never;

function connection(url: string) {
  const socket = new WebSocket(url);
  const received: Array<VoiceRealtimeEvent> = [];
  // Named Talk transcript lines arrive interleaved with turn events; tests read them separately.
  const transcripts: Array<{
    readonly type: string;
    readonly item_id?: string | undefined;
    readonly transcript?: string | undefined;
  }> = [];
  let waiting: ReturnType<typeof Promise.withResolvers<VoiceRealtimeEvent>> | undefined;
  socket.addEventListener("close", ({ code }) => {
    waiting?.reject(new Error(`Voice socket closed before the next event (code ${code})`));
    waiting = undefined;
  });
  socket.addEventListener("message", ({ data }) => {
    const frame = decode(data);
    if (frame.type === "provider-event" && frame.event.type.startsWith("t3.named-transcript.")) {
      transcripts.push(frame.event);
      return;
    }
    if (waiting) {
      waiting.resolve(frame);
      waiting = undefined;
    } else received.push(frame);
  });
  return {
    socket,
    transcripts,
    opened: new Promise((resolve) => socket.addEventListener("open", resolve)),
    closed: new Promise((resolve) => socket.addEventListener("close", resolve)),
    send: (command: object) => socket.send(JSON.stringify(command)),
    next: () => {
      const next = received.shift();
      if (next) return Promise.resolve(next);
      if (socket.readyState === WebSocket.CLOSED) {
        return Promise.reject(new Error("No remaining events on closed voice socket"));
      }
      waiting = Promise.withResolvers();
      return waiting.promise;
    },
  };
}

it.live(
  "sends a spoken turn to the chat as the user's own message and returns that chat's reply, also after a reconnect",
  () => {
    const finish = Promise.withResolvers<void>();
    const sent: Array<ThreadManagement.ThreadManagementSendInput> = [];
    // The run that holds each turn's message; the orchestrator can move it after the receipt.
    const owner = new Map<string, RunId>();
    const routes = voiceRealtimeRouteLayer.pipe(
      Layer.provide(
        Layer.mergeAll(
          Layer.mock(EnvironmentAuth.EnvironmentAuth)({
            authenticateWebSocketUpgrade: () =>
              Effect.succeed({
                sessionId: AuthSessionId.make("voice-session"),
                subject: "fixture",
                method: "browser-session-cookie",
                scopes: AuthStandardClientScopes,
              }),
          }),
          Layer.mock(SecretResolver.SecretResolver)({}),
          ServerSettings.layerTest({
            elevenLabs: { enabled: true, apiKey: "fixture-key", voiceId: "VoiceFixture01" },
          }),
          Layer.succeed(
            HttpClient.HttpClient,
            HttpClient.make((request) =>
              Effect.succeed(
                HttpClientResponse.fromWeb(request, Response.json({ value: "fixture-ephemeral" })),
              ),
            ),
          ),
          Layer.mock(ThreadManagement.ThreadManagementService)({
            getThreadShell: (id) =>
              id === unreadable
                ? Effect.fail(new Error("storage is busy") as never)
                : Effect.succeed(
                    id === primary || id === other
                      ? shell(id)
                      : id === archived
                        ? ({ ...(shell(id) as object), archivedAt: "2026-01-01" } as never)
                        : null,
                  ),
            sendToThread: (input) =>
              Effect.sync(() => {
                // A replayed command starts nothing new, as the orchestrator's receipts ensure.
                if (!sent.some(({ commandId }) => commandId === input.commandId)) {
                  sent.push(input);
                  owner.set(input.messageId, runId);
                }
                return {
                  message: { id: input.messageId },
                  run: { id: runId, status: "running" },
                  delivery: "started",
                } as never;
              }),
            getProjectThreadRecords: (_, fields, filter) =>
              Effect.sync(
                () =>
                  (fields.includes("runs" as never)
                    ? { runs: (filter?.runIds ?? []).map((id) => ({ id, status: "running" })) }
                    : {
                        messages: filter?.messageIds
                          ? sent
                              .filter(({ messageId }) => filter.messageIds?.includes(messageId))
                              .map(({ messageId }) => ({
                                id: messageId,
                                runId: owner.get(messageId),
                              }))
                          : filter?.messageRunIds?.includes(laterRunId)
                            ? [{ streaming: false, text: "The lint is fixed too." }]
                            : [
                                { streaming: false, text: "Looking at the log." },
                                { streaming: false, text: "The **build** passed. See `ci.log`." },
                                { streaming: true, text: "partial" },
                              ],
                      }) as never,
              ),
            // The follow-up missed the run's turn. The orchestrator gives it a run of its own
            // only as its steer settles, which is after the first run was seen to end.
            awaitSteerSettled: (commandId) =>
              Effect.sync(() => {
                const late = sent.find((turn) => turn.commandId === commandId && turn !== sent[0]);
                if (late) owner.set(late.messageId, laterRunId);
              }),
            waitForThread: (input) =>
              Effect.promise(async () => {
                if (input.runId === runId) await finish.promise;
                return { timedOut: false, run: { id: input.runId, status: "completed" } } as never;
              }),
          }),
        ),
      ),
    );
    return Effect.gen(function* () {
      yield* Layer.build(HttpRouter.serve(routes, { disableLogger: true, disableListenLog: true }));
      const { port } = (yield* HttpServer.HttpServer).address as NetAddress.InetAddress;
      const url = `ws://127.0.0.1:${port}${VOICE_REALTIME_PATH}`;
      yield* Effect.promise(async () => {
        const live = connection(url);
        await live.opened;
        live.send({ type: "start", threadId: primary });
        expect(await live.next()).toMatchObject({
          type: "ready",
          threadId: primary,
          value: "fixture-ephemeral",
          selectedTransport: "direct-elevenlabs",
          effectiveTransport: "direct-elevenlabs",
          sdkReady: true,
          bridgeReady: false,
        });
        expect(await live.next()).toMatchObject({ type: "target", threadId: primary });

        // Only a chat the user chose to talk to takes a turn, and only real speech is one.
        for (const [operationId, threadId, text, reason] of [
          ["elsewhere", other, "Check the build", "operation-rejected"],
          ["hum", primary, "Mm-hmm.", "not-a-turn"],
          ["secret", primary, "The password is hunter2.", "operation-rejected"],
        ] as const) {
          live.send({ type: "submit", operationId, threadId, text });
          expect(await live.next()).toMatchObject({ type: "error", operationId, reason });
        }
        expect(sent).toEqual([]);

        const turn = {
          type: "submit",
          operationId: "turn",
          threadId: primary,
          text: " Did the build pass? ",
        };
        live.send(turn);
        expect(await live.next()).toEqual({
          type: "receipt",
          operationId: "turn",
          runId,
          status: "running",
          threadId: primary,
        });
        live.send(turn);
        expect(await live.next()).toMatchObject({ type: "receipt", operationId: "turn", runId });
        expect(sent).toHaveLength(1);
        expect(sent[0]).toMatchObject({
          threadId: primary,
          text: "[voice] Did the build pass?",
          mode: "auto",
          createdBy: "user",
          messageId: expect.stringMatching(/^voice-message:realtime:/),
        });
        expect(sent[0]).not.toHaveProperty("senderThreadId");
        // A follow-up steered into the same run gets that run's receipt.
        live.send({
          type: "submit",
          operationId: "late",
          threadId: primary,
          text: "And the lint?",
        });
        expect(await live.next()).toMatchObject({ type: "receipt", operationId: "late", runId });
        live.socket.close();
        await live.closed;

        // The session expired mid-run. A new connection, even one opened in another chat, hears
        // the reply to the turn spoken in the first.
        const resumed = connection(url);
        await resumed.opened;
        resumed.send({ type: "start", threadId: other });
        expect(await resumed.next()).toMatchObject({ type: "ready" });
        expect(await resumed.next()).toMatchObject({ type: "target", threadId: other });
        resumed.send({ type: "recover", operationId: "never-said", threadId: primary });
        expect(await resumed.next()).toMatchObject({
          type: "error",
          operationId: "never-said",
          reason: "operation-not-found",
        });
        // A chat that no longer exists owes nothing, and says so the same way. An archived
        // chat may come back, and a read that failed says nothing about the turn at all.
        for (const [threadId, reason] of [
          [ThreadId.make("gone"), "operation-not-found"],
          [archived, "chat-archived"],
          [unreadable, undefined],
        ] as const) {
          resumed.send({ type: "recover", operationId: "turn", threadId });
          const answer = await resumed.next();
          expect(answer).toMatchObject({ type: "error", operationId: "turn" });
          expect((answer as { reason?: string }).reason).toBe(reason);
        }
        resumed.send({ type: "recover", operationId: "turn", threadId: primary });
        expect(await resumed.next()).toMatchObject({ type: "receipt", runId, threadId: primary });
        resumed.send({ type: "recover", operationId: "late", threadId: primary });
        expect(await resumed.next()).toMatchObject({ type: "receipt", operationId: "late", runId });
        finish.resolve();
        expect(await resumed.next()).toEqual({
          type: "result",
          operationId: "turn",
          resultId: `voice-result:${runId}`,
          sourceRunId: runId,
          threadId: primary,
          threadTitle: primary,
          status: "completed",
          text: "The build passed. See ci.log.",
        });
        // The moved turn is not given the first run's reply: it is pointed at its own run's.
        expect(await resumed.next()).toEqual({
          type: "receipt",
          operationId: "late",
          runId: laterRunId,
          status: "running",
          threadId: primary,
        });
        expect(await resumed.next()).toMatchObject({
          type: "result",
          operationId: "late",
          sourceRunId: laterRunId,
          text: "The lint is fixed too.",
        });
        expect(sent).toHaveLength(2);
        resumed.send({ type: "stop" });
        await resumed.closed;
      });
    }).pipe(Effect.provide(NodeHttpServer.layerTest));
  },
);

it.live(
  "routes Realtime through LiveKit when configured, batches secret resolution, relays events, and stops cleanly",
  () => {
    const providerId = SecretProviderId.make("op-work");
    const secretReads: Array<ReadonlyArray<{ provider: string; reference: string }>> = [];
    const speakCalls: Array<{ resultId: string; text: string }> = [];
    const speakReceived = Promise.withResolvers<void>();
    const bridgeStopped = vi.fn(async () => undefined);
    let capturedBridgeInput: OpenLiveKitVoiceBridgeInput | undefined;

    const routes = voiceRealtimeRouteLayer.pipe(
      Layer.provide(
        Layer.mergeAll(
          Layer.mock(EnvironmentAuth.EnvironmentAuth)({
            authenticateWebSocketUpgrade: () =>
              Effect.succeed({
                sessionId: AuthSessionId.make("voice-lk"),
                subject: "fixture",
                method: "browser-session-cookie",
                scopes: AuthStandardClientScopes,
              }),
          }),
          Layer.mock(SecretResolver.SecretResolver)({
            read: (refs) =>
              Effect.sync(() => {
                secretReads.push(
                  refs.map((ref) => ({ provider: ref.provider, reference: ref.reference })),
                );
                return refs.map((ref) => {
                  if (ref.reference.endsWith("/eleven")) return "eleven-secret-key";
                  if (ref.reference.endsWith("/apiKey")) return "LK_API_KEY";
                  if (ref.reference.endsWith("/apiSecret")) return "LK_API_SECRET";
                  return undefined;
                });
              }),
          }),
          ServerSettings.layerTest({
            elevenLabs: {
              enabled: true,
              apiKey: { provider: providerId, reference: "op://Work/Voice/eleven" },
              voiceId: "VoiceFixture01",
            },
            liveKitVoice: {
              enabled: true,
              projectUrl: "wss://cto-fixture.livekit.cloud",
              apiKey: { provider: providerId, reference: "op://Work/LiveKit/apiKey" },
              apiSecret: { provider: providerId, reference: "op://Work/LiveKit/apiSecret" },
            },
          }),
          Layer.succeed(
            HttpClient.HttpClient,
            HttpClient.make((request) =>
              Effect.succeed(
                HttpClientResponse.fromWeb(request, Response.json({ value: "ek_livekit_fixture" })),
              ),
            ),
          ),
          Layer.mock(ThreadManagement.ThreadManagementService)({
            getThreadShell: (id) => Effect.succeed(id === primary ? shell(id) : null),
          }),
          Layer.succeed(LiveKitVoiceBridgeOpener, async (input) => {
            capturedBridgeInput = input;
            return {
              speak: (resultId, text) => {
                speakCalls.push({ resultId, text });
                speakReceived.resolve();
                return true;
              },
              interrupt: () => undefined,
              stop: bridgeStopped,
            };
          }),
        ),
      ),
    );

    return Effect.gen(function* () {
      yield* Layer.build(HttpRouter.serve(routes, { disableLogger: true, disableListenLog: true }));
      const { port } = (yield* HttpServer.HttpServer).address as NetAddress.InetAddress;
      const url = `ws://127.0.0.1:${port}${VOICE_REALTIME_PATH}`;
      yield* Effect.promise(async () => {
        const live = connection(url);
        try {
          await live.opened;
          live.send({ type: "start", threadId: primary, attemptId: "attempt-livekit-1" });

          const roomReady = await live.next();
          expect(roomReady).toMatchObject({
            type: "room-ready",
            url: "wss://cto-fixture.livekit.cloud",
            threadId: primary,
            inputTrack: "t3-voice-input",
            outputTrack: "t3-voice-output",
            attemptId: "attempt-livekit-1",
            selectedTransport: "livekit",
            effectiveTransport: "livekit",
            sdkReady: true,
            bridgeReady: true,
          });
          expect((roomReady as { token: string }).token.split(".")).toHaveLength(3);
          expect(await live.next()).toEqual({ type: "target", threadId: primary, title: primary });

          // All three secret references resolved in ONE batch call.
          expect(secretReads).toEqual([
            [
              { provider: providerId, reference: "op://Work/Voice/eleven" },
              { provider: providerId, reference: "op://Work/LiveKit/apiKey" },
              { provider: providerId, reference: "op://Work/LiveKit/apiSecret" },
            ],
          ]);
          expect(capturedBridgeInput?.elevenClientSecret).toBe("ek_livekit_fixture");

          // Bridge events relay over control socket.
          capturedBridgeInput!.onEvent({ type: "session.created" });
          expect(await live.next()).toEqual({
            type: "provider-event",
            event: { type: "session.created" },
          });

          // Client speak command reaches bridge.speak.
          live.send({ type: "speak", resultId: "voice-result:r1", text: "Hello from LiveKit." });
          await speakReceived.promise;
          capturedBridgeInput!.onEvent({
            type: "t3.playback.drained",
            response_id: "resp-1",
            confirmed: true,
          });
          expect(await live.next()).toEqual({
            type: "provider-event",
            event: { type: "t3.playback.drained", response_id: "resp-1", confirmed: true },
          });
          expect(speakCalls).toEqual([
            { resultId: "voice-result:r1", text: "Hello from LiveKit." },
          ]);

          // Bridge end relays provider-end with redacted diagnostics and closes socket + stops bridge cleanly.
          capturedBridgeInput!.onEnd(
            "provider-idle-timeout",
            "session-idle-timeout",
            "session_idle_timeout",
          );
          expect(await live.next()).toEqual({
            type: "provider-end",
            cause: "provider-idle-timeout",
            attemptId: "attempt-livekit-1",
            selectedTransport: "livekit",
            effectiveTransport: "livekit",
            stage: "provider-ws",
            category: "session-idle-timeout",
            providerCode: "session_idle_timeout",
          });
          await live.closed;
          expect(bridgeStopped).toHaveBeenCalledTimes(1);
        } finally {
          live.socket.close();
        }
      });
    }).pipe(Effect.provide(NodeHttpServer.layerTest));
  },
);

it.live(
  "requires explicit ElevenLabs opt-in, respects LiveKit transport settings, and rejects unavailable routes without fallback",
  () => {
    const providerId = SecretProviderId.make("op-work");
    const interruptCalls: Array<string> = [];
    const baseDeps = (
      liveKitVoice?: {
        enabled?: boolean;
        projectUrl?: string;
        apiKey?: string | { provider: SecretProviderId; reference: string };
        apiSecret?: string | { provider: SecretProviderId; reference: string };
      },
      optIn = true,
    ) =>
      Layer.mergeAll(
        Layer.mock(EnvironmentAuth.EnvironmentAuth)({
          authenticateWebSocketUpgrade: () =>
            Effect.succeed({
              sessionId: AuthSessionId.make("voice-flag"),
              subject: "fixture",
              method: "browser-session-cookie",
              scopes: AuthStandardClientScopes,
            }),
        }),
        Layer.mock(SecretResolver.SecretResolver)({}),
        ServerSettings.layerTest({
          elevenLabs: {
            ...(optIn ? { enabled: true } : {}),
            apiKey: "fixture-key",
            voiceId: "VoiceFixture01",
          },
          ...(liveKitVoice ? { liveKitVoice } : {}),
        }),
        Layer.succeed(
          HttpClient.HttpClient,
          HttpClient.make((request) =>
            Effect.succeed(
              HttpClientResponse.fromWeb(request, Response.json({ value: "fixture-direct" })),
            ),
          ),
        ),
        Layer.mock(ThreadManagement.ThreadManagementService)({
          getThreadShell: (id) => Effect.succeed(id === primary ? shell(id) : null),
        }),
        Layer.succeed(LiveKitVoiceBridgeOpener, async () => ({
          speak: () => true,
          interrupt: (reason) => {
            interruptCalls.push(reason);
          },
          stop: async () => undefined,
        })),
      );

    return Effect.gen(function* () {
      const defaultRoutes = voiceRealtimeRouteLayer.pipe(
        Layer.provide(
          baseDeps(
            {
              projectUrl: "wss://cto-fixture.livekit.cloud",
              apiKey: "LK_KEY",
              apiSecret: "LK_SECRET",
            },
            false,
          ),
        ),
      );
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* Layer.build(
            HttpRouter.serve(defaultRoutes, { disableLogger: true, disableListenLog: true }),
          );
          const { port } = (yield* HttpServer.HttpServer).address as NetAddress.InetAddress;
          yield* Effect.promise(async () => {
            const live = connection(`ws://127.0.0.1:${port}${VOICE_REALTIME_PATH}`);
            await live.opened;
            live.send({ type: "start", threadId: primary, requiredTransport: "livekit" });
            const event = await live.next();
            live.socket.close();
            expect(event).toMatchObject({
              type: "error",
              stage: "named-dispatch",
              category: "livekit-unavailable",
              selectedTransport: "livekit",
            });
            await live.closed;
          });
        }).pipe(Effect.provide(NodeHttpServer.layerTest)),
      );

      // An opted-in environment still cannot substitute direct speech for a Named Talk request.
      const unconfiguredRoutes = voiceRealtimeRouteLayer.pipe(Layer.provide(baseDeps()));
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* Layer.build(
            HttpRouter.serve(unconfiguredRoutes, { disableLogger: true, disableListenLog: true }),
          );
          const { port } = (yield* HttpServer.HttpServer).address as NetAddress.InetAddress;
          yield* Effect.promise(async () => {
            const named = connection(`ws://127.0.0.1:${port}${VOICE_REALTIME_PATH}`);
            await named.opened;
            named.send({
              type: "start",
              threadId: primary,
              requiredTransport: "livekit",
              requireNamedAgent: true,
            });
            expect(await named.next()).toMatchObject({
              type: "error",
              stage: "named-dispatch",
              category: "livekit-unavailable",
            });
            await named.closed;
            const live = connection(`ws://127.0.0.1:${port}${VOICE_REALTIME_PATH}`);
            await live.opened;
            live.send({ type: "start", threadId: primary, attemptId: "attempt-unconfigured" });
            expect(await live.next()).toEqual({
              type: "ready",
              value: "fixture-direct",
              threadId: primary,
              attemptId: "attempt-unconfigured",
              selectedTransport: "direct-elevenlabs",
              effectiveTransport: "direct-elevenlabs",
              sdkReady: true,
              bridgeReady: false,
            });
            live.send({ type: "stop" });
            await live.closed;
          });
        }).pipe(Effect.provide(NodeHttpServer.layerTest)),
      );

      // Stored LiveKit credentials with explicit enabled: false route through direct ElevenLabs.
      const optedOutDirectRoutes = voiceRealtimeRouteLayer.pipe(
        Layer.provide(
          baseDeps({
            enabled: false,
            projectUrl: "wss://cto-fixture.livekit.cloud",
            apiKey: { provider: providerId, reference: "op://Work/LiveKit/apiKey" },
            apiSecret: { provider: providerId, reference: "op://Work/LiveKit/apiSecret" },
          }),
        ),
      );
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* Layer.build(
            HttpRouter.serve(optedOutDirectRoutes, { disableLogger: true, disableListenLog: true }),
          );
          const { port } = (yield* HttpServer.HttpServer).address as NetAddress.InetAddress;
          yield* Effect.promise(async () => {
            const live = connection(`ws://127.0.0.1:${port}${VOICE_REALTIME_PATH}`);
            await live.opened;
            live.send({ type: "start", threadId: primary, attemptId: "attempt-direct-1" });
            expect(await live.next()).toEqual({
              type: "ready",
              value: "fixture-direct",
              threadId: primary,
              attemptId: "attempt-direct-1",
              selectedTransport: "direct-elevenlabs",
              effectiveTransport: "direct-elevenlabs",
              sdkReady: true,
              bridgeReady: false,
            });
            live.send({ type: "stop" });
            await live.closed;
          });
        }).pipe(Effect.provide(NodeHttpServer.layerTest)),
      );

      // Literal server-stored LiveKit credentials route through LiveKit by default (enabled omitted) and forward interrupts.
      const literalLiveKitRoutes = voiceRealtimeRouteLayer.pipe(
        Layer.provide(
          baseDeps({
            projectUrl: "wss://cto-fixture.livekit.cloud",
            apiKey: "LK_LITERAL_KEY",
            apiSecret: "LK_LITERAL_SECRET",
          }),
        ),
      );
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* Layer.build(
            HttpRouter.serve(literalLiveKitRoutes, { disableLogger: true, disableListenLog: true }),
          );
          const { port } = (yield* HttpServer.HttpServer).address as NetAddress.InetAddress;
          yield* Effect.promise(async () => {
            const live = connection(`ws://127.0.0.1:${port}${VOICE_REALTIME_PATH}`);
            await live.opened;
            live.send({ type: "start", threadId: primary, attemptId: "attempt-literal-lk" });
            const ready = await live.next();
            expect(ready).toMatchObject({
              type: "room-ready",
              attemptId: "attempt-literal-lk",
              selectedTransport: "livekit",
              effectiveTransport: "livekit",
              sdkReady: true,
              bridgeReady: true,
            });
            await live.next(); // target
            live.send({ type: "interrupt", reason: "speech-barge-in" });
            live.send({ type: "stop" });
            await live.closed;
            expect(interruptCalls).toEqual(["speech-barge-in"]);
          });
        }).pipe(Effect.provide(NodeHttpServer.layerTest)),
      );

      // Partial LiveKit config with default enabled: true fails closed (no silent fallback to direct ElevenLabs).
      const partialRoutes = voiceRealtimeRouteLayer.pipe(
        Layer.provide(
          baseDeps({
            projectUrl: "wss://cto-fixture.livekit.cloud",
          }),
        ),
      );
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* Layer.build(
            HttpRouter.serve(partialRoutes, { disableLogger: true, disableListenLog: true }),
          );
          const { port } = (yield* HttpServer.HttpServer).address as NetAddress.InetAddress;
          yield* Effect.promise(async () => {
            const live = connection(`ws://127.0.0.1:${port}${VOICE_REALTIME_PATH}`);
            await live.opened;
            live.send({ type: "start", threadId: primary, attemptId: "attempt-partial-lk" });
            expect(await live.next()).toEqual({
              type: "error",
              attemptId: "attempt-partial-lk",
              selectedTransport: "livekit",
              effectiveTransport: "livekit",
              stage: "config",
              category: "livekit-not-configured",
              message:
                "LiveKit is selected, but the LiveKit project URL, API key, or API secret is missing in Settings → Voice. Direct fallback is disabled.",
            });
            await live.closed;
          });
        }).pipe(Effect.provide(NodeHttpServer.layerTest)),
      );

      // T3_VOICE_LIVEKIT=0 overrides configured LiveKit and stays on direct ElevenLabs WS.
      const directRoutes = voiceRealtimeRouteLayer.pipe(
        Layer.provide(
          Layer.mergeAll(
            baseDeps({
              enabled: true,
              projectUrl: "wss://cto-fixture.livekit.cloud",
              apiKey: "LK_KEY",
              apiSecret: "LK_SECRET",
            }),
            ConfigProvider.layer(ConfigProvider.fromEnv({ env: { T3_VOICE_LIVEKIT: "0" } })),
          ),
        ),
      );
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* Layer.build(
            HttpRouter.serve(directRoutes, { disableLogger: true, disableListenLog: true }),
          );
          const { port } = (yield* HttpServer.HttpServer).address as NetAddress.InetAddress;
          yield* Effect.promise(async () => {
            const live = connection(`ws://127.0.0.1:${port}${VOICE_REALTIME_PATH}`);
            await live.opened;
            live.send({ type: "start", threadId: primary, attemptId: "attempt-override-0" });
            expect(await live.next()).toEqual({
              type: "ready",
              value: "fixture-direct",
              threadId: primary,
              attemptId: "attempt-override-0",
              selectedTransport: "direct-elevenlabs",
              effectiveTransport: "direct-elevenlabs",
              sdkReady: true,
              bridgeReady: false,
            });
            live.send({ type: "stop" });
            await live.closed;
          });
        }).pipe(Effect.provide(NodeHttpServer.layerTest)),
      );

      // T3_VOICE_LIVEKIT=1 without LiveKit config fails closed with redacted diagnostics.
      const forcedRoutes = voiceRealtimeRouteLayer.pipe(
        Layer.provide(
          Layer.mergeAll(
            baseDeps(),
            ConfigProvider.layer(ConfigProvider.fromEnv({ env: { T3_VOICE_LIVEKIT: "1" } })),
          ),
        ),
      );
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* Layer.build(
            HttpRouter.serve(forcedRoutes, { disableLogger: true, disableListenLog: true }),
          );
          const { port } = (yield* HttpServer.HttpServer).address as NetAddress.InetAddress;
          yield* Effect.promise(async () => {
            const live = connection(`ws://127.0.0.1:${port}${VOICE_REALTIME_PATH}`);
            await live.opened;
            live.send({ type: "start", threadId: primary, attemptId: "attempt-fail-closed" });
            expect(await live.next()).toEqual({
              type: "error",
              attemptId: "attempt-fail-closed",
              selectedTransport: "livekit",
              effectiveTransport: "livekit",
              stage: "config",
              category: "livekit-not-configured",
              message:
                "LiveKit is selected, but the LiveKit project URL, API key, or API secret is missing in Settings → Voice. Direct fallback is disabled.",
            });
            await live.closed;
          });
        }).pipe(Effect.provide(NodeHttpServer.layerTest)),
      );
    });
  },
);

it.live(
  "routes 3-field LiveKit 1Password references through LiveKit by default in one batch, respects explicit opt-out, and fails closed on locked or invalid references",
  () => {
    const providerId = SecretProviderId.make("personal");
    const secretReads: Array<ReadonlyArray<{ provider: string; reference: string }>> = [];
    let bridgeCalls = 0;
    let elevenMintCalls = 0;

    const makeDeps = (
      liveKitVoice: {
        enabled?: boolean;
        projectUrl: string | { provider: SecretProviderId; reference: string };
        apiKey: { provider: SecretProviderId; reference: string };
        apiSecret: { provider: SecretProviderId; reference: string };
      },
      readResult: ReadonlyArray<string | undefined>,
    ) =>
      Layer.mergeAll(
        Layer.mock(EnvironmentAuth.EnvironmentAuth)({
          authenticateWebSocketUpgrade: () =>
            Effect.succeed({
              sessionId: AuthSessionId.make("voice-opt-in"),
              subject: "fixture",
              method: "browser-session-cookie",
              scopes: AuthStandardClientScopes,
            }),
        }),
        Layer.mock(SecretResolver.SecretResolver)({
          read: (refs) =>
            Effect.sync(() => {
              secretReads.push(
                refs.map((ref) => ({ provider: ref.provider, reference: ref.reference })),
              );
              return readResult;
            }),
        }),
        ServerSettings.layerTest({
          elevenLabs: {
            enabled: true,
            apiKey: "fixture-eleven-literal",
            voiceId: "VoiceFixture01",
          },
          liveKitVoice,
        }),
        Layer.succeed(
          HttpClient.HttpClient,
          HttpClient.make((request) =>
            Effect.sync(() => {
              elevenMintCalls += 1;
              return HttpClientResponse.fromWeb(
                request,
                Response.json({ value: "fixture-direct-ephemeral" }),
              );
            }),
          ),
        ),
        Layer.mock(ThreadManagement.ThreadManagementService)({
          getThreadShell: (id) => Effect.succeed(id === primary ? shell(id) : null),
        }),
        Layer.succeed(LiveKitVoiceBridgeOpener, async () => {
          bridgeCalls += 1;
          return {
            speak: () => true,
            interrupt: () => undefined,
            stop: async () => undefined,
          };
        }),
      );

    const threeRefs = {
      projectUrl: { provider: providerId, reference: "op://Personal/item1234567890/project_url" },
      apiKey: { provider: providerId, reference: "op://Personal/item1234567890/api_key" },
      apiSecret: { provider: providerId, reference: "op://Personal/item1234567890/api_secret" },
    };

    return Effect.gen(function* () {
      // 1. Explicit enabled: false with all three 1Password refs stays on direct-elevenlabs,
      // never touches 1Password LiveKit refs, and never opens the LiveKit bridge.
      const savedButDisabledRoutes = voiceRealtimeRouteLayer.pipe(
        Layer.provide(
          makeDeps({ enabled: false, ...threeRefs }, [undefined, undefined, undefined]),
        ),
      );
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* Layer.build(
            HttpRouter.serve(savedButDisabledRoutes, {
              disableLogger: true,
              disableListenLog: true,
            }),
          );
          const { port } = (yield* HttpServer.HttpServer).address as NetAddress.InetAddress;
          yield* Effect.promise(async () => {
            const live = connection(`ws://127.0.0.1:${port}${VOICE_REALTIME_PATH}`);
            await live.opened;
            live.send({ type: "start", threadId: primary, attemptId: "attempt-saved-disabled" });
            expect(await live.next()).toEqual({
              type: "ready",
              value: "fixture-direct-ephemeral",
              threadId: primary,
              attemptId: "attempt-saved-disabled",
              selectedTransport: "direct-elevenlabs",
              effectiveTransport: "direct-elevenlabs",
              sdkReady: true,
              bridgeReady: false,
            });
            live.send({ type: "stop" });
            await live.closed;
          });
        }).pipe(Effect.provide(NodeHttpServer.layerTest)),
      );
      expect(secretReads).toHaveLength(0);
      expect(bridgeCalls).toBe(0);
      expect(elevenMintCalls).toBe(1);

      // 2. Default enabled (omitted) with locked/unreadable 1Password references fails closed (no direct fallback).
      const defaultUnreadableRoutes = voiceRealtimeRouteLayer.pipe(
        Layer.provide(makeDeps(threeRefs, [undefined, undefined, undefined])),
      );
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* Layer.build(
            HttpRouter.serve(defaultUnreadableRoutes, {
              disableLogger: true,
              disableListenLog: true,
            }),
          );
          const { port } = (yield* HttpServer.HttpServer).address as NetAddress.InetAddress;
          yield* Effect.promise(async () => {
            const live = connection(`ws://127.0.0.1:${port}${VOICE_REALTIME_PATH}`);
            await live.opened;
            live.send({
              type: "start",
              threadId: primary,
              attemptId: "attempt-default-locked-vault",
            });
            expect(await live.next()).toEqual({
              type: "error",
              attemptId: "attempt-default-locked-vault",
              selectedTransport: "livekit",
              effectiveTransport: "livekit",
              stage: "secret-read",
              category: "livekit-unreadable-key",
              message:
                "Couldn’t read the LiveKit credentials. Unlock the vault on this environment or update the credentials in Settings → Voice.",
            });
            await live.closed;
          });
        }).pipe(Effect.provide(NodeHttpServer.layerTest)),
      );
      expect(secretReads).toHaveLength(1);
      expect(secretReads[0]).toEqual([
        { provider: providerId, reference: "op://Personal/item1234567890/project_url" },
        { provider: providerId, reference: "op://Personal/item1234567890/api_key" },
        { provider: providerId, reference: "op://Personal/item1234567890/api_secret" },
      ]);
      expect(bridgeCalls).toBe(0);
      expect(elevenMintCalls).toBe(1);

      // 3. Default enabled (omitted) with malformed resolved projectUrl fails closed as livekit-not-configured.
      const invalidResolvedUrlRoutes = voiceRealtimeRouteLayer.pipe(
        Layer.provide(
          makeDeps(threeRefs, ["http://insecure.example.com", "LK_API_KEY", "LK_API_SECRET"]),
        ),
      );
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* Layer.build(
            HttpRouter.serve(invalidResolvedUrlRoutes, {
              disableLogger: true,
              disableListenLog: true,
            }),
          );
          const { port } = (yield* HttpServer.HttpServer).address as NetAddress.InetAddress;
          yield* Effect.promise(async () => {
            const live = connection(`ws://127.0.0.1:${port}${VOICE_REALTIME_PATH}`);
            await live.opened;
            live.send({
              type: "start",
              threadId: primary,
              attemptId: "attempt-invalid-resolved-url",
            });
            expect(await live.next()).toEqual({
              type: "error",
              attemptId: "attempt-invalid-resolved-url",
              selectedTransport: "livekit",
              effectiveTransport: "livekit",
              stage: "config",
              category: "livekit-not-configured",
              message:
                "LiveKit is selected, but the LiveKit project URL, API key, or API secret is missing in Settings → Voice. Direct fallback is disabled.",
            });
            await live.closed;
          });
        }).pipe(Effect.provide(NodeHttpServer.layerTest)),
      );
      expect(secretReads).toHaveLength(2);
      expect(bridgeCalls).toBe(0);
      expect(elevenMintCalls).toBe(1);

      // 4. Default enabled (omitted) with valid resolved 3-field references opens LiveKit bridge by default.
      const validResolvedRoutes = voiceRealtimeRouteLayer.pipe(
        Layer.provide(
          makeDeps(threeRefs, [
            "wss://t3-dev-fixture.livekit.cloud",
            "LK_API_KEY",
            "LK_API_SECRET",
          ]),
        ),
      );
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* Layer.build(
            HttpRouter.serve(validResolvedRoutes, {
              disableLogger: true,
              disableListenLog: true,
            }),
          );
          const { port } = (yield* HttpServer.HttpServer).address as NetAddress.InetAddress;
          yield* Effect.promise(async () => {
            const live = connection(`ws://127.0.0.1:${port}${VOICE_REALTIME_PATH}`);
            await live.opened;
            live.send({
              type: "start",
              threadId: primary,
              attemptId: "attempt-default-valid-3refs",
            });
            expect(await live.next()).toMatchObject({
              type: "room-ready",
              url: "wss://t3-dev-fixture.livekit.cloud",
              attemptId: "attempt-default-valid-3refs",
              selectedTransport: "livekit",
              effectiveTransport: "livekit",
              sdkReady: true,
              bridgeReady: true,
            });
            await live.next(); // target
            live.send({ type: "stop" });
            await live.closed;
          });
        }).pipe(Effect.provide(NodeHttpServer.layerTest)),
      );
      expect(secretReads).toHaveLength(3);
      expect(bridgeCalls).toBe(1);
      expect(elevenMintCalls).toBe(2);
    });
  },
);

it.live(
  "distinguishes thread resolution, command validation, and internal failures with redacted correlated logs",
  () => {
    const missingDraft = ThreadId.make("draft-unsaved-thread");
    const deletedThread = ThreadId.make("voice-deleted");
    const sideChatThread = ThreadId.make("voice-side-chat");
    const subagentThread = ThreadId.make("voice-provider-subagent");
    const internalBoom = ThreadId.make("voice-internal-boom");
    const capturedLogs: Array<unknown> = [];
    const testLogger = Logger.make(({ message, logLevel }) => {
      capturedLogs.push({ level: logLevel, message });
    });

    const routes = voiceRealtimeRouteLayer.pipe(
      Layer.provide(
        Layer.mergeAll(
          Layer.mock(EnvironmentAuth.EnvironmentAuth)({
            authenticateWebSocketUpgrade: () =>
              Effect.succeed({
                sessionId: AuthSessionId.make("voice-session-diag"),
                subject: "fixture",
                method: "browser-session-cookie",
                scopes: AuthStandardClientScopes,
              }),
          }),
          Layer.mock(SecretResolver.SecretResolver)({}),
          ServerSettings.layerTest({
            elevenLabs: {
              enabled: true,
              apiKey: "sk-secret-fixture-value",
              voiceId: "VoiceFixture01",
            },
          }),
          Layer.succeed(
            HttpClient.HttpClient,
            HttpClient.make((request) =>
              Effect.succeed(
                HttpClientResponse.fromWeb(request, Response.json({ value: "fixture-ephemeral" })),
              ),
            ),
          ),
          Layer.mock(ThreadManagement.ThreadManagementService)({
            getThreadShell: (id) => {
              if (id === internalBoom) {
                return Effect.fail(new Error("sqlite secret-db-detail failed") as never);
              }
              if (id === archived) {
                return Effect.succeed({
                  ...(shell(id) as object),
                  title: "Private archived title",
                  archivedAt: "2026-01-01T00:00:00.000Z",
                } as never);
              }
              if (id === deletedThread) {
                return Effect.succeed({
                  ...(shell(id) as object),
                  title: "Private deleted title",
                  deletedAt: "2026-01-01T00:00:00.000Z",
                } as never);
              }
              if (id === sideChatThread) {
                return Effect.succeed({
                  ...(shell(id) as object),
                  title: "Private side chat title",
                  lineage: { sideChat: true },
                } as never);
              }
              if (id === subagentThread) {
                return Effect.succeed({
                  ...(shell(id) as object),
                  title: "Private subagent title",
                  creationSource: "provider",
                  lineage: { relationshipToParent: "subagent" },
                } as never);
              }
              return Effect.succeed(null);
            },
          }),
        ),
      ),
    );

    return Effect.gen(function* () {
      yield* Layer.build(HttpRouter.serve(routes, { disableLogger: true, disableListenLog: true }));
      const { port } = (yield* HttpServer.HttpServer).address as NetAddress.InetAddress;
      const url = `ws://127.0.0.1:${port}${VOICE_REALTIME_PATH}`;

      yield* Effect.promise(async () => {
        for (const [threadId, attemptId, expectedStage, expectedCategory] of [
          [missingDraft, "att_missing_draft", "thread-resolution", "thread-not-found"],
          [archived, "att_archived_chat", "thread-resolution", "thread-archived"],
          [deletedThread, "att_deleted_chat", "thread-resolution", "thread-deleted"],
          [sideChatThread, "att_side_chat", "thread-resolution", "thread-ineligible"],
          [subagentThread, "att_subagent_chat", "thread-resolution", "thread-ineligible"],
          [internalBoom, "att_internal_boom", "internal", "internal-error"],
        ] as const) {
          const live = connection(url);
          await live.opened;
          live.send({ type: "start", threadId, attemptId });
          const errorEvent = await live.next();
          expect(errorEvent).toMatchObject({
            type: "error",
            attemptId,
            stage: expectedStage,
            category: expectedCategory,
          });
          expect(JSON.stringify(errorEvent)).not.toMatch(/secret|Private/);
          await live.closed;
        }

        // Invalid JSON frame returns command-validation / invalid-argument instead of dropping silently.
        const badJson = connection(url);
        await badJson.opened;
        badJson.socket.send("{not-json");
        expect(await badJson.next()).toMatchObject({
          type: "error",
          stage: "command-validation",
          category: "invalid-argument",
        });
        await badJson.closed;

        // Non-start first command returns command-validation / invalid-argument.
        const wrongFirst = connection(url);
        await wrongFirst.opened;
        wrongFirst.send({ type: "select", threadId: primary });
        expect(await wrongFirst.next()).toMatchObject({
          type: "error",
          stage: "command-validation",
          category: "invalid-argument",
        });
        await wrongFirst.closed;
      });

      const serializedLogs = JSON.stringify(capturedLogs);
      for (const attemptId of [
        "att_missing_draft",
        "att_archived_chat",
        "att_deleted_chat",
        "att_side_chat",
        "att_subagent_chat",
        "att_internal_boom",
      ]) {
        expect(serializedLogs).toContain(attemptId);
      }
      expect(serializedLogs).toContain("thread-not-found");
      expect(serializedLogs).toContain("thread-archived");
      expect(serializedLogs).toContain("thread-deleted");
      expect(serializedLogs).toContain("thread-ineligible");
      expect(serializedLogs).toContain("invalid-argument");
      expect(serializedLogs).toContain("internal-error");
      expect(serializedLogs).not.toMatch(/sk-secret-fixture-value|secret-db-detail|Private/);
    }).pipe(Effect.provide(Layer.mergeAll(NodeHttpServer.layerTest, Logger.layer([testLogger]))));
  },
);

it.live(
  "dispatches spoken turns with the chat's submitted modelSelection and rejects disabled providers without falling back",
  () => {
    const sent: Array<ThreadManagement.ThreadManagementSendInput> = [];
    const capturedLogs: Array<unknown> = [];
    const testLogger = Logger.make(({ message, logLevel }) => {
      capturedLogs.push({ level: logLevel, message });
    });
    const disabledInstance = ProviderInstanceId.make("synthetic-disabled-provider");
    const routes = voiceRealtimeRouteLayer.pipe(
      Layer.provide(
        Layer.mergeAll(
          Layer.mock(EnvironmentAuth.EnvironmentAuth)({
            authenticateWebSocketUpgrade: () =>
              Effect.succeed({
                sessionId: AuthSessionId.make("voice-model-session"),
                subject: "fixture",
                method: "browser-session-cookie",
                scopes: AuthStandardClientScopes,
              }),
          }),
          Layer.mock(SecretResolver.SecretResolver)({}),
          ServerSettings.layerTest({
            elevenLabs: {
              enabled: true,
              apiKey: "sk-synthetic-redacted",
              voiceId: "VoiceFixture01",
            },
          }),
          Layer.succeed(
            HttpClient.HttpClient,
            HttpClient.make((request) =>
              Effect.succeed(
                HttpClientResponse.fromWeb(request, Response.json({ value: "fixture-ephemeral" })),
              ),
            ),
          ),
          Layer.mock(ThreadManagement.ThreadManagementService)({
            getThreadShell: (id) => Effect.succeed(id === primary ? shell(id) : null),
            sendToThread: (input) => {
              if (input.modelSelection?.instanceId === disabledInstance) {
                return Effect.fail(
                  new ThreadManagement.ThreadManagementProviderInstanceDisabledError({
                    instanceId: disabledInstance,
                    projectId,
                  }),
                );
              }
              return Effect.sync(() => {
                sent.push(input);
                return {
                  message: { id: input.messageId },
                  run: { id: runId, status: "running" },
                  delivery: "started",
                } as never;
              });
            },
            awaitSteerSettled: () => Effect.void,
            getProjectThreadRecords: (_, fields, filter) =>
              Effect.succeed(
                (fields.includes("runs" as never)
                  ? { runs: (filter?.runIds ?? []).map((id) => ({ id, status: "completed" })) }
                  : {
                      messages: filter?.messageRunIds
                        ? [{ streaming: false, text: "Synthetic answer." }]
                        : [],
                    }) as never,
              ),
            waitForThread: (input) =>
              Effect.succeed({
                timedOut: false,
                run: { id: input.runId, status: "completed" },
              } as never),
          }),
        ),
      ),
    );

    return Effect.gen(function* () {
      yield* Layer.build(HttpRouter.serve(routes, { disableLogger: true, disableListenLog: true }));
      const { port } = (yield* HttpServer.HttpServer).address as NetAddress.InetAddress;
      const url = `ws://127.0.0.1:${port}${VOICE_REALTIME_PATH}`;

      yield* Effect.promise(async () => {
        const live = connection(url);
        await live.opened;
        live.send({ type: "start", threadId: primary, attemptId: "att_model_selection" });
        expect(await live.next()).toMatchObject({ type: "ready", threadId: primary });
        expect(await live.next()).toMatchObject({ type: "target", threadId: primary });

        const selectedModel = {
          instanceId: "synthetic-claude-work",
          model: "claude-sonnet-4-6",
          options: [{ id: "reasoningEffort", value: "high" }],
        };
        live.send({
          type: "submit",
          operationId: "op_selected_model",
          threadId: primary,
          text: "Summarize synthetic fixture status.",
          modelSelection: selectedModel,
        });
        expect(await live.next()).toMatchObject({
          type: "receipt",
          operationId: "op_selected_model",
          threadId: primary,
        });
        expect(await live.next()).toMatchObject({
          type: "result",
          operationId: "op_selected_model",
          threadId: primary,
        });
        expect(sent).toHaveLength(1);
        expect(sent[0]?.modelSelection).toEqual(selectedModel);

        // Disabled provider instance must fail closed without falling back to a stale model.
        live.send({
          type: "submit",
          operationId: "op_disabled_provider",
          threadId: primary,
          text: "Do not silently substitute a stale model.",
          modelSelection: {
            instanceId: disabledInstance,
            model: "synthetic-model-v1",
          },
        });
        expect(await live.next()).toMatchObject({
          type: "error",
          operationId: "op_disabled_provider",
          reason: "operation-rejected",
          stage: "turn-routing",
          message:
            "The selected provider for this chat is disabled. Choose an enabled provider and try again.",
        });
        expect(sent).toHaveLength(1);

        live.send({ type: "stop" });
        await live.closed;
      });

      const serializedLogs = JSON.stringify(capturedLogs);
      expect(serializedLogs).toContain("provider-instance-disabled");
      expect(serializedLogs).not.toMatch(/sk-synthetic-redacted|Do not silently substitute/);
    }).pipe(Effect.provide(Layer.mergeAll(NodeHttpServer.layerTest, Logger.layer([testLogger]))));
  },
);

it.live(
  "enforces media WebSocket auth (401) and orchestration read+operate scopes (403) before provisioning LiveKit or ElevenLabs",
  () => {
    let authMode: "unauthenticated" | "read-only" | "operate-only" = "unauthenticated";
    const channelsSeen: Array<string> = [];
    const httpCalls = vi.fn();
    const bridgeOpened = vi.fn();

    const routes = voiceRealtimeRouteLayer.pipe(
      Layer.provide(
        Layer.mergeAll(
          Layer.mock(EnvironmentAuth.EnvironmentAuth)({
            authenticateWebSocketUpgrade: (_request, channel) => {
              channelsSeen.push(channel);
              if (authMode === "unauthenticated") {
                return Effect.fail(new Error("missing-media-ticket") as never);
              }
              return Effect.succeed({
                sessionId: AuthSessionId.make("voice-auth-fixture"),
                subject: "fixture",
                method: "bearer-access-token",
                scopes:
                  authMode === "read-only"
                    ? [AuthOrchestrationReadScope]
                    : [AuthOrchestrationOperateScope],
              });
            },
          }),
          Layer.mock(SecretResolver.SecretResolver)({}),
          ServerSettings.layerTest({
            elevenLabs: { enabled: true, apiKey: "sk-synthetic-unused", voiceId: "VoiceFixture01" },
            liveKitVoice: {
              enabled: true,
              projectUrl: "wss://cto-fixture.livekit.cloud",
              apiKey: "LK_API_KEY",
              apiSecret: "LK_API_SECRET",
            },
          }),
          Layer.succeed(
            HttpClient.HttpClient,
            HttpClient.make((request) => {
              httpCalls(request.url);
              return Effect.succeed(
                HttpClientResponse.fromWeb(request, Response.json({ value: "unused" })),
              );
            }),
          ),
          Layer.mock(ThreadManagement.ThreadManagementService)({
            getThreadShell: (id) => Effect.succeed(id === primary ? shell(id) : null),
          }),
          Layer.succeed(LiveKitVoiceBridgeOpener, async () => {
            bridgeOpened();
            return {
              speak: () => true,
              interrupt: () => undefined,
              stop: async () => undefined,
            };
          }),
        ),
      ),
    );

    return Effect.gen(function* () {
      yield* Layer.build(HttpRouter.serve(routes, { disableLogger: true, disableListenLog: true }));
      const { port } = (yield* HttpServer.HttpServer).address as NetAddress.InetAddress;
      const httpUrl = `http://127.0.0.1:${port}${VOICE_REALTIME_PATH}`;
      const client = yield* HttpClient.HttpClient;

      authMode = "unauthenticated";
      expect((yield* client.get(httpUrl)).status).toBe(401);

      authMode = "read-only";
      expect((yield* client.get(httpUrl)).status).toBe(403);

      authMode = "operate-only";
      expect((yield* client.get(httpUrl)).status).toBe(403);

      expect(channelsSeen).toEqual(["media", "media", "media"]);
      expect(httpCalls).not.toHaveBeenCalled();
      expect(bridgeOpened).not.toHaveBeenCalled();
    }).pipe(Effect.provide(Layer.mergeAll(NodeHttpServer.layerTest, FetchHttpClient.layer)));
  },
);

it.live(
  "drives full LiveKit turn-routing lifecycle with short-lived mic-only token, server-derived thread binding, speak, interrupt, and reconnect recovery",
  () => {
    const finishFirst = Promise.withResolvers<void>();
    const sent: Array<ThreadManagement.ThreadManagementSendInput> = [];
    const speakCalls: Array<{ resultId: string; text: string }> = [];
    const interruptCalls: Array<string> = [];
    const speakReceived = Promise.withResolvers<void>();
    const interruptReceived = Promise.withResolvers<void>();
    const bridgeStopped = vi.fn(async () => undefined);
    let capturedBridgeInput: OpenLiveKitVoiceBridgeInput | undefined;

    const routes = voiceRealtimeRouteLayer.pipe(
      Layer.provide(
        Layer.mergeAll(
          Layer.mock(EnvironmentAuth.EnvironmentAuth)({
            authenticateWebSocketUpgrade: () =>
              Effect.succeed({
                sessionId: AuthSessionId.make("voice-lk-mobile-fixture"),
                subject: "mobile-fixture",
                method: "bearer-access-token",
                scopes: [AuthOrchestrationReadScope, AuthOrchestrationOperateScope],
              }),
          }),
          Layer.mock(SecretResolver.SecretResolver)({}),
          ServerSettings.layerTest({
            elevenLabs: { enabled: true, apiKey: "sk-synthetic-lk", voiceId: "VoiceFixture01" },
            liveKitVoice: {
              enabled: true,
              projectUrl: "wss://cto-fixture.livekit.cloud",
              apiKey: "LK_MOBILE_KEY",
              apiSecret: "LK_MOBILE_SECRET",
            },
          }),
          Layer.succeed(
            HttpClient.HttpClient,
            HttpClient.make((request) =>
              Effect.succeed(
                HttpClientResponse.fromWeb(
                  request,
                  Response.json({ value: "ek_lk_mobile_fixture" }),
                ),
              ),
            ),
          ),
          Layer.mock(ThreadManagement.ThreadManagementService)({
            getThreadShell: (id) =>
              Effect.succeed(id === primary || id === other ? shell(id) : null),
            sendToThread: (input) =>
              Effect.sync(() => {
                if (!sent.some(({ commandId }) => commandId === input.commandId)) {
                  sent.push(input);
                }
                return {
                  message: { id: input.messageId },
                  run: { id: runId, status: "running" },
                  delivery: "started",
                } as never;
              }),
            awaitSteerSettled: () => Effect.void,
            getProjectThreadRecords: (_, fields, filter) =>
              Effect.sync(
                () =>
                  (fields.includes("runs" as never)
                    ? { runs: (filter?.runIds ?? []).map((id) => ({ id, status: "completed" })) }
                    : {
                        messages: filter?.messageIds
                          ? sent
                              .filter(({ messageId }) => filter.messageIds?.includes(messageId))
                              .map(({ messageId }) => ({ id: messageId, runId }))
                          : [{ streaming: false, text: "LiveKit fixture reply." }],
                      }) as never,
              ),
            waitForThread: (input) =>
              Effect.promise(async () => {
                if (input.runId === runId) await finishFirst.promise;
                return { timedOut: false, run: { id: input.runId, status: "completed" } } as never;
              }),
          }),
          Layer.succeed(LiveKitVoiceBridgeOpener, async (input) => {
            capturedBridgeInput = input;
            return {
              speak: (resultId, text) => {
                speakCalls.push({ resultId, text });
                speakReceived.resolve();
                return true;
              },
              interrupt: (reason) => {
                interruptCalls.push(reason);
                interruptReceived.resolve();
              },
              stop: bridgeStopped,
            };
          }),
        ),
      ),
    );

    return Effect.gen(function* () {
      yield* Layer.build(HttpRouter.serve(routes, { disableLogger: true, disableListenLog: true }));
      const { port } = (yield* HttpServer.HttpServer).address as NetAddress.InetAddress;
      const url = `ws://127.0.0.1:${port}${VOICE_REALTIME_PATH}`;

      yield* Effect.promise(async () => {
        const first = connection(url);
        try {
          await first.opened;
          first.send({ type: "start", threadId: primary, attemptId: "att-lk-mobile-1" });
          const roomReady = await first.next();
          expect(roomReady).toMatchObject({
            type: "room-ready",
            url: "wss://cto-fixture.livekit.cloud",
            threadId: primary,
            attemptId: "att-lk-mobile-1",
            selectedTransport: "livekit",
            effectiveTransport: "livekit",
            sdkReady: true,
            bridgeReady: true,
          });
          // Verify short-lived room-scoped mic-only JWT grants.
          const tokenParts = (roomReady as { token: string }).token.split(".");
          expect(tokenParts).toHaveLength(3);
          const claims = JSON.parse(Buffer.from(tokenParts[1]!, "base64url").toString("utf8")) as {
            iss: string;
            exp: number;
            nbf: number;
            video: {
              roomJoin: boolean;
              room: string;
              roomCreate: boolean;
              roomAdmin: boolean;
              canPublish: boolean;
              canSubscribe: boolean;
              canPublishData: boolean;
              canPublishSources: ReadonlyArray<string>;
            };
          };
          expect(claims.iss).toBe("LK_MOBILE_KEY");
          expect(claims.exp - claims.nbf).toBeLessThanOrEqual(130);
          expect(claims.video).toMatchObject({
            roomJoin: true,
            roomCreate: false,
            roomAdmin: false,
            canPublish: true,
            canSubscribe: true,
            canPublishData: false,
            canPublishSources: ["microphone"],
          });
          expect(await first.next()).toEqual({ type: "target", threadId: primary, title: primary });

          // Cross-thread submit to an unselected chat is rejected by server-derived thread binding.
          first.send({
            type: "submit",
            operationId: "op-cross-thread",
            threadId: other,
            text: "Should be rejected.",
          });
          expect(await first.next()).toMatchObject({
            type: "error",
            operationId: "op-cross-thread",
            reason: "operation-rejected",
          });
          expect(sent).toEqual([]);

          // Valid submit to bound thread emits receipt, then disconnect before result finishes.
          first.send({
            type: "submit",
            operationId: "op-lk-1",
            threadId: primary,
            text: "Check mobile Talk routing.",
          });
          expect(await first.next()).toEqual({
            type: "receipt",
            operationId: "op-lk-1",
            runId,
            status: "running",
            threadId: primary,
          });

          first.send({ type: "stop" });
          await first.closed;
        } finally {
          first.socket.close();
        }

        // Complete the run while disconnected, then reconnect and recover + speak + interrupt.
        finishFirst.resolve();
        const second = connection(url);
        try {
          await second.opened;
          second.send({ type: "start", threadId: primary, attemptId: "att-lk-mobile-2" });
          expect(await second.next()).toMatchObject({
            type: "room-ready",
            threadId: primary,
            attemptId: "att-lk-mobile-2",
            effectiveTransport: "livekit",
          });
          expect(await second.next()).toEqual({
            type: "target",
            threadId: primary,
            title: primary,
          });

          capturedBridgeInput!.onEvent({ type: "session.created" });
          expect(await second.next()).toEqual({
            type: "provider-event",
            event: { type: "session.created" },
          });

          second.send({ type: "recover", operationId: "op-lk-1", threadId: primary });
          expect(await second.next()).toEqual({
            type: "receipt",
            operationId: "op-lk-1",
            runId,
            status: "completed",
            threadId: primary,
          });
          const recovered = await second.next();
          expect(recovered).toMatchObject({
            type: "result",
            operationId: "op-lk-1",
            sourceRunId: runId,
            threadId: primary,
            status: "completed",
            text: "LiveKit fixture reply.",
          });

          second.send({
            type: "speak",
            resultId: (recovered as { resultId: string }).resultId,
            text: "LiveKit fixture reply.",
          });
          await speakReceived.promise;
          expect(speakCalls).toEqual([
            {
              resultId: (recovered as { resultId: string }).resultId,
              text: "LiveKit fixture reply.",
            },
          ]);

          second.send({ type: "interrupt", reason: "manual-stop", responseId: "resp-lk-1" });
          await interruptReceived.promise;
          expect(interruptCalls).toEqual(["manual-stop"]);

          second.send({ type: "stop" });
          await second.closed;
          expect(bridgeStopped).toHaveBeenCalledTimes(2);
        } finally {
          second.socket.close();
        }
      });
    }).pipe(Effect.provide(NodeHttpServer.layerTest));
  },
);

it.live(
  "binds desktop Talk exclusively in gemini-live mode across two distinct chats/models with independent grounding and fail-closed negative controls",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const directory = yield* fs.makeTempDirectoryScoped({
        directory: "/tmp",
        prefix: "t3-talk-",
      });
      const environmentId = EnvironmentId.make("named-dev-fixture");
      const modelA = {
        instanceId: ProviderInstanceId.make("provider-a"),
        model: "gemini-4-neon",
      };
      const modelB = {
        instanceId: ProviderInstanceId.make("provider-b"),
        model: "claude-sonnet-4-6",
      };
      const otherRunId = RunId.make("run:thread:other:1");
      const key = "a".repeat(64);
      const cancelled = Promise.withResolvers<void>();
      const signalled = Promise.withResolvers<void>();
      let activeSubmissionCount = 0;
      const sent = vi.fn((input: ThreadManagement.ThreadManagementSendInput) => {
        activeSubmissionCount++;
        const assignedRunId =
          input.threadId === other ? otherRunId : activeSubmissionCount === 1 ? runId : laterRunId;
        return Effect.succeed({
          message: { id: input.messageId },
          run: { id: assignedRunId, status: "running" },
          delivery: "started",
        } as never);
      });
      const interrupt = vi.fn(() =>
        Effect.sync(() => {
          cancelled.resolve();
          return { type: "interrupt_requested" } as never;
        }),
      );
      const bridge = vi.fn(() => Promise.reject(new Error("Unexpected bridge fallback")));
      const mint = vi.fn(() => Effect.die("Unexpected provider token request"));
      const deleted = vi.fn(async (_room: string) => {});
      let job: Awaited<ReturnType<typeof connectNamedTalkWorker>> | undefined;
      let workerUnavailable = false;
      let announcedSpeechMode: "gemini-live" | "fixture" | "google-split" = "gemini-live";
      const releaseResultA = Promise.withResolvers<void>();
      const releaseResultB = Promise.withResolvers<void>();
      const dispatch = vi.fn(
        async (room: string, name: string, options?: { metadata?: string }) => {
          expect(name).toBe("t3-superbot-local");
          const metadata = JSON.parse(options?.metadata ?? "{}");
          expect(metadata).toEqual({
            protocol: "t3-dev-talk-v1",
            correlationId: expect.any(String),
            environmentId,
            threadId: expect.any(String),
          });
          if (workerUnavailable) throw new Error("Fixture dispatch unavailable");
          const env = {
            T3_DEV_NAMED_TALK_SOCKET_DIR: directory,
            T3_DEV_NAMED_TALK_WORKER_KEY: key,
            T3_DEV_NAMED_TALK_ENVIRONMENT_ID: environmentId,
          };
          await expect(
            connectNamedTalkWorker(metadata, room, {
              ...env,
              T3_DEV_NAMED_TALK_ENVIRONMENT_ID: "other",
            }),
          ).rejects.toThrow("binding");
          await expect(
            connectNamedTalkWorker(metadata, room, {
              ...env,
              T3_DEV_NAMED_TALK_WORKER_KEY: "b".repeat(64),
            }),
          ).rejects.toThrow("channel closed");
          job = await connectNamedTalkWorker(metadata, room, env);
          job.ready(
            () => signalled.resolve(),
            () => {},
            announcedSpeechMode,
          );
          return { id: "named-dispatch-fixture" } as never;
        },
      );
      const routes = voiceRealtimeRouteLayer.pipe(
        Layer.provide(
          Layer.mergeAll(
            Layer.effect(
              ServerConfig,
              Effect.map(ServerConfig, (config) => ({
                ...config,
                mode: "desktop",
                host: "127.0.0.1",
                devUrl: new URL("http://127.0.0.1:5173"),
                tailscaleServeEnabled: false,
              })),
            ).pipe(Layer.provide(ServerConfig.layerTest(directory, directory))),
            Layer.mock(ServerEnvironment)({ getEnvironmentId: Effect.succeed(environmentId) }),
            Layer.mock(EnvironmentAuth.EnvironmentAuth)({
              authenticateWebSocketUpgrade: () =>
                Effect.succeed({
                  sessionId: AuthSessionId.make("named-desktop-fixture"),
                  subject: "fixture",
                  method: "browser-session-cookie",
                  scopes: AuthStandardClientScopes,
                }),
            }),
            Layer.mock(SecretResolver.SecretResolver)({}),
            ServerSettings.layerTest({
              elevenLabs: {
                ...DEFAULT_SERVER_SETTINGS.elevenLabs,
                apiKey: "sk_should_never_be_used",
                voiceId: "VoiceShouldNeverBeUsed",
              },
              liveKitVoice: {
                enabled: true,
                projectUrl: "wss://cto-fixture.livekit.cloud",
                apiKey: "fixture-livekit-key",
                apiSecret: "fixture-livekit-secret",
                geminiApiKey: `AIza${"d".repeat(35)}`,
              },
            }),
            Layer.succeed(HttpClient.HttpClient, HttpClient.make(mint)),
            Layer.mock(ThreadManagement.ThreadManagementService)({
              getThreadShell: (id) =>
                Effect.succeed(
                  id === ThreadId.make("archived-thread")
                    ? ({
                        ...(shell(id) as object),
                        archivedAt: "2026-01-01T00:00:00.000Z",
                        modelSelection: modelA,
                      } as never)
                    : ({
                        ...(shell(id) as object),
                        modelSelection: id === other ? modelB : modelA,
                      } as never),
                ),
              sendToThread: sent,
              interruptThread: interrupt,
              waitForThread: (input) =>
                Effect.promise(async () => {
                  if (input.runId === otherRunId) {
                    await releaseResultB.promise;
                    return {
                      run: { id: otherRunId, status: "completed", modelSelection: modelB },
                      timedOut: false,
                    } as never;
                  }
                  if (input.runId === laterRunId) {
                    await releaseResultA.promise;
                    return {
                      run: { id: laterRunId, status: "completed", modelSelection: modelA },
                      timedOut: false,
                    } as never;
                  }
                  await cancelled.promise;
                  return { run: { id: runId, status: "interrupted" }, timedOut: false } as never;
                }),
              getProjectThreadRecords: (target) =>
                Effect.succeed({
                  messages:
                    target.threadId === other
                      ? [
                          {
                            runId: otherRunId,
                            role: "assistant",
                            streaming: false,
                            text: "Answer grounded in thread B with model B.",
                          },
                        ]
                      : [
                          { runId, role: "assistant", streaming: false, text: "Other run" },
                          {
                            runId: laterRunId,
                            role: "assistant",
                            streaming: false,
                            text: "Answer grounded in thread A with model A.",
                          },
                        ],
                } as never),
            }),
            Layer.succeed(LiveKitVoiceBridgeOpener, bridge),
            Layer.succeed(
              NamedTalkOpener,
              makeNamedTalkOpener(() => ({
                dispatch: { createDispatch: dispatch },
                rooms: { deleteRoom: deleted },
              })),
            ),
            ConfigProvider.layer(
              ConfigProvider.fromEnv({
                env: {
                  T3_DEV_NAMED_TALK_SOCKET_DIR: directory,
                  T3_DEV_NAMED_TALK_WORKER_KEY: key,
                },
              }),
            ),
          ),
        ),
      );
      yield* Layer.build(HttpRouter.serve(routes, { disableLogger: true, disableListenLog: true }));
      const { port } = (yield* HttpServer.HttpServer).address as NetAddress.InetAddress;
      const url = `ws://127.0.0.1:${port}${VOICE_REALTIME_PATH}`;
      yield* Effect.promise(async () => {
        // 1. Thread A with model A: start, verify single-use scoped token, concurrent denial, interruptible turn.
        const talkA = connection(url);
        await talkA.opened;
        talkA.send({
          type: "start",
          threadId: primary,
          modelSelection: modelA,
          attemptId: "named-thread-a",
        });
        const readyA = await talkA.next();
        expect(readyA).toMatchObject({
          type: "room-ready",
          threadId: primary,
          namedAgent: true,
          namedSpeechMode: "gemini-live",
          attemptId: "named-thread-a",
        });
        if (readyA.type !== "room-ready" || !job) throw new Error("Named worker did not start");
        const claims = JSON.parse(Buffer.from(readyA.token.split(".")[1]!, "base64url").toString());
        expect(claims.video).toMatchObject({
          room: dispatch.mock.calls[0]?.[0],
          roomJoin: true,
          roomAdmin: false,
          canPublishSources: ["microphone"],
          canPublishData: false,
        });
        expect(claims.exp - claims.nbf).toBeLessThanOrEqual(65);
        expect(await talkA.next()).toMatchObject({ type: "target", threadId: primary });
        expect(await talkA.next()).toMatchObject({
          type: "provider-event",
          event: { type: "session.created" },
        });

        // Concurrent second Talk attempt while thread A is active fails closed without interrupting thread A.
        const concurrent = connection(url);
        await concurrent.opened;
        concurrent.send({ type: "start", threadId: other, modelSelection: modelB });
        expect(await concurrent.next()).toMatchObject({
          type: "error",
          stage: "named-dispatch",
          category: "livekit-unavailable",
          message: expect.stringContaining("already active"),
        });
        await concurrent.closed;

        // Browser-side duplicate submit is ignored; worker-granted turn runs on thread A with model A and interrupts cleanly.
        talkA.send({
          type: "submit",
          operationId: "browser-duplicate",
          threadId: primary,
          text: "Do not submit this.",
        });
        const created = Promise.withResolvers<string>();
        const turnAInterrupt = job.client.submitTurn({
          threadId: primary,
          text: "Check thread A build.",
          turnId: "turn-a-1",
          onRunCreated: (run) => created.resolve(run.runId),
        });
        expect(await created.promise).toBe(runId);
        expect(await talkA.next()).toMatchObject({
          type: "provider-event",
          event: { type: "t3.named-ack" },
        });
        talkA.send({ type: "interrupt", reason: "manual-stop" });
        await signalled.promise;
        expect(await talkA.next()).toMatchObject({
          type: "provider-event",
          event: { type: "t3.named-interrupted" },
        });
        expect(await turnAInterrupt).toMatchObject({
          runId,
          modelSelection: modelA,
          status: "interrupted",
          text: "",
        });
        expect(sent).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({ threadId: primary, modelSelection: modelA, mode: "immediate" }),
        );
        expect(interrupt).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({ threadId: primary, runId }),
        );

        // Cross-thread select on an active named session fails closed and ends the session.
        talkA.send({ type: "select", threadId: other });
        expect(await talkA.next()).toMatchObject({
          type: "error",
          message: expect.stringContaining("Start a new Talk session to change chats"),
        });
        await talkA.closed;

        // 2. Thread B with distinct model B: independent dynamic binding and turn grounding.
        const talkB = connection(url);
        await talkB.opened;
        talkB.send({
          type: "start",
          threadId: other,
          modelSelection: modelB,
          attemptId: "named-thread-b",
        });
        expect(await talkB.next()).toMatchObject({
          type: "room-ready",
          threadId: other,
          namedAgent: true,
          namedSpeechMode: "gemini-live",
          attemptId: "named-thread-b",
        });
        expect(await talkB.next()).toMatchObject({ type: "target", threadId: other });
        expect(await talkB.next()).toMatchObject({
          type: "provider-event",
          event: { type: "session.created" },
        });
        if (!job) throw new Error("Missing worker for thread B");
        const answerB = vi.fn();
        const turnB = job.client.submitTurn({
          threadId: other,
          text: "Summarize thread B status.",
          turnId: "turn-b-1",
          onDelta: answerB,
        });
        expect(await talkB.next()).toMatchObject({ event: { type: "t3.named-ack" } });
        releaseResultB.resolve();
        expect(await talkB.next()).toMatchObject({ event: { type: "t3.named-run" } });
        expect(await turnB).toMatchObject({
          threadId: other,
          runId: otherRunId,
          modelSelection: modelB,
          status: "completed",
        });
        expect(answerB).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({
            runId: otherRunId,
            text: "Answer grounded in thread B with model B.",
          }),
        );
        expect(sent).toHaveBeenLastCalledWith(
          expect.objectContaining({ threadId: other, modelSelection: modelB, mode: "immediate" }),
        );
        talkB.send({ type: "stop" });
        await talkB.closed;

        // 3. Negative controls: archived thread and cross-model mismatches fail closed.
        for (const target of [
          { threadId: ThreadId.make("archived-thread") },
          { threadId: primary, modelSelection: modelB },
          { threadId: other, modelSelection: modelA },
        ]) {
          const rejected = connection(url);
          await rejected.opened;
          rejected.send({ type: "start", ...target });
          expect(await rejected.next()).toMatchObject({
            type: "error",
            stage: "thread-resolution",
          });
          await rejected.closed;
        }

        // 4. Reconnect to thread A: courtesy utterance ignored without T3 turn, grounded turn completes with model A.
        const reconnectedA = connection(url);
        await reconnectedA.opened;
        reconnectedA.send({ type: "start", threadId: primary });
        expect(await reconnectedA.next()).toMatchObject({
          type: "room-ready",
          threadId: primary,
          namedAgent: true,
          namedSpeechMode: "gemini-live",
        });
        await reconnectedA.next();
        await reconnectedA.next();
        reconnectedA.send({ type: "recover", operationId: "browser-duplicate", threadId: primary });
        if (!job) throw new Error("Missing worker on reconnect");
        const accepted = vi.fn();
        await job.client.submitTurn({
          threadId: primary,
          text: "Hello!",
          turnId: "courtesy",
          onAccepted: accepted,
        });
        expect(accepted).toHaveBeenCalledOnce();
        expect(await reconnectedA.next()).toMatchObject({ event: { type: "t3.named-ack" } });
        const answerA = vi.fn();
        const turnAComplete = job.client.submitTurn({
          threadId: primary,
          text: "Check thread A exact result.",
          turnId: "turn-a-2",
          onDelta: answerA,
        });
        expect(await reconnectedA.next()).toMatchObject({ event: { type: "t3.named-ack" } });
        expect(answerA).not.toHaveBeenCalled();
        releaseResultA.resolve();
        expect(await reconnectedA.next()).toMatchObject({ event: { type: "t3.named-run" } });
        expect(await turnAComplete).toMatchObject({
          threadId: primary,
          runId: laterRunId,
          modelSelection: modelA,
          status: "completed",
        });
        expect(answerA).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({
            runId: laterRunId,
            text: "Answer grounded in thread A with model A.",
          }),
        );
        reconnectedA.send({ type: "stop" });
        await reconnectedA.closed;

        // 4b. Reconnect after completion stays silent while idle and ignores recover without replaying the completed turn.
        const postCompletionReconnect = connection(url);
        await postCompletionReconnect.opened;
        postCompletionReconnect.send({ type: "start", threadId: primary });
        expect(await postCompletionReconnect.next()).toMatchObject({
          type: "room-ready",
          threadId: primary,
          namedAgent: true,
          namedSpeechMode: "gemini-live",
        });
        expect(await postCompletionReconnect.next()).toMatchObject({
          type: "target",
          threadId: primary,
        });
        expect(await postCompletionReconnect.next()).toMatchObject({
          type: "provider-event",
          event: { type: "session.created" },
        });
        const unexpectedPostReconnect: Array<unknown> = [];
        postCompletionReconnect.socket.addEventListener("message", ({ data }) => {
          unexpectedPostReconnect.push(decode(data));
        });
        postCompletionReconnect.send({
          type: "recover",
          operationId: "turn-a-2",
          threadId: primary,
        });
        postCompletionReconnect.send({ type: "stop" });
        await postCompletionReconnect.closed;
        expect(unexpectedPostReconnect).toEqual([]);

        // 5. Worker reporting fixture or Chirp (google-split) fails closed clearly with no fallback.
        for (const wrongMode of ["fixture", "google-split"] as const) {
          announcedSpeechMode = wrongMode;
          const rejectedMode = connection(url);
          await rejectedMode.opened;
          rejectedMode.send({ type: "start", threadId: primary });
          expect(await rejectedMode.next()).toMatchObject({
            type: "error",
            stage: "named-worker-auth",
            category: "livekit-unavailable",
            message: expect.stringContaining("not running in gemini-live mode"),
          });
          await rejectedMode.closed;
        }
        announcedSpeechMode = "gemini-live";

        // 6. Worker dispatch failure fails closed with no fallback to ElevenLabs.
        workerUnavailable = true;
        const unavailable = connection(url);
        await unavailable.opened;
        unavailable.send({ type: "start", threadId: primary });
        expect(await unavailable.next()).toMatchObject({
          type: "error",
          stage: "named-dispatch",
          category: "livekit-unavailable",
        });
        await unavailable.closed;

        expect(sent).toHaveBeenCalledTimes(3);
        expect(deleted).toHaveBeenCalledTimes(7);
        expect(bridge).not.toHaveBeenCalled();
        expect(mint).not.toHaveBeenCalled();
      });
    }).pipe(Effect.provide(NodeHttpServer.layerTest)),
);

it.live(
  "allows Gemini Live named Talk on local Dev web sessions without a fixed pilot thread",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const directory = yield* fs.makeTempDirectoryScoped({
        directory: "/tmp",
        prefix: "t3-web-talk-",
      });
      const environmentId = EnvironmentId.make("named-web-dev-fixture");
      const model = {
        instanceId: ProviderInstanceId.make("named-provider"),
        model: "selected-model",
      };
      const key = "e".repeat(64);
      const bridge = vi.fn(() =>
        Promise.reject(new Error("Unexpected ElevenLabs bridge fallback")),
      );
      const mint = vi.fn(() => Effect.die("Unexpected ElevenLabs secret mint"));

      const routes = voiceRealtimeRouteLayer.pipe(
        Layer.provide(
          Layer.mergeAll(
            Layer.effect(
              ServerConfig,
              Effect.map(ServerConfig, (config) => ({
                ...config,
                mode: "web" as const,
                host: "127.0.0.1",
                devUrl: new URL("http://127.0.0.1:5173"),
                tailscaleServeEnabled: false,
              })),
            ).pipe(Layer.provide(ServerConfig.layerTest(directory, directory))),
            Layer.mock(ServerEnvironment)({ getEnvironmentId: Effect.succeed(environmentId) }),
            Layer.mock(EnvironmentAuth.EnvironmentAuth)({
              authenticateWebSocketUpgrade: () =>
                Effect.succeed({
                  sessionId: AuthSessionId.make("named-web-fixture"),
                  subject: "fixture",
                  method: "browser-session-cookie",
                  scopes: AuthStandardClientScopes,
                }),
            }),
            Layer.mock(SecretResolver.SecretResolver)({}),
            ServerSettings.layerTest({
              elevenLabs: {
                ...DEFAULT_SERVER_SETTINGS.elevenLabs,
                apiKey: "sk_should_never_be_used",
                voiceId: "VoiceShouldNeverBeUsed",
              },
              liveKitVoice: {
                enabled: true,
                projectUrl: "wss://cto-fixture.livekit.cloud",
                apiKey: "fixture-livekit-key",
                apiSecret: "fixture-livekit-secret",
                geminiApiKey: `AIza${"w".repeat(35)}`,
              },
            }),
            Layer.succeed(HttpClient.HttpClient, HttpClient.make(mint)),
            Layer.mock(ThreadManagement.ThreadManagementService)({
              getThreadShell: (id) =>
                Effect.succeed({ ...(shell(id) as object), modelSelection: model } as never),
            }),
            Layer.succeed(LiveKitVoiceBridgeOpener, bridge),
            Layer.succeed(
              NamedTalkOpener,
              makeNamedTalkOpener(() => ({
                dispatch: {
                  createDispatch: async (room, _name, options) => {
                    const metadata = JSON.parse(options?.metadata ?? "{}") as Record<
                      string,
                      unknown
                    >;
                    const job = await connectNamedTalkWorker(metadata, room, {
                      T3_DEV_NAMED_TALK_SOCKET_DIR: directory,
                      T3_DEV_NAMED_TALK_WORKER_KEY: key,
                      T3_DEV_NAMED_TALK_ENVIRONMENT_ID: environmentId,
                    });
                    job.ready(
                      () => undefined,
                      () => undefined,
                      "gemini-live",
                    );
                    return { id: "web-dev-dispatch" } as never;
                  },
                },
                rooms: { deleteRoom: async () => undefined },
              })),
            ),
            ConfigProvider.layer(
              ConfigProvider.fromEnv({
                env: {
                  T3_DEV_NAMED_TALK_SOCKET_DIR: directory,
                  T3_DEV_NAMED_TALK_WORKER_KEY: key,
                  T3_DEV_NAMED_TALK_SPEECH_MODE: "gemini-live",
                },
              }),
            ),
          ),
        ),
      );

      yield* Layer.build(HttpRouter.serve(routes, { disableLogger: true, disableListenLog: true }));
      const { port } = (yield* HttpServer.HttpServer).address as NetAddress.InetAddress;
      const url = `ws://127.0.0.1:${port}${VOICE_REALTIME_PATH}`;
      yield* Effect.promise(async () => {
        const talk = connection(url);
        await talk.opened;
        talk.send({ type: "start", threadId: other, modelSelection: model });
        expect(await talk.next()).toMatchObject({
          type: "room-ready",
          threadId: other,
          namedAgent: true,
          namedSpeechMode: "gemini-live",
        });
        expect(await talk.next()).toMatchObject({ type: "target", threadId: other });
        expect(await talk.next()).toMatchObject({
          type: "provider-event",
          event: { type: "session.created" },
        });
        talk.send({ type: "stop" });
        await talk.closed;
      });
      expect(bridge).not.toHaveBeenCalled();
      expect(mint).not.toHaveBeenCalled();
    }).pipe(Effect.provide(NodeHttpServer.layerTest)),
);

it.live.each([
  {
    label: "partial worker key without socket directory",
    env: { T3_DEV_NAMED_TALK_WORKER_KEY: "e".repeat(64) } as Record<string, string>,
  },
  {
    label: "disallowed elevenlabs named speech mode",
    env: {
      T3_DEV_NAMED_TALK_SOCKET_DIR: "/tmp/unused",
      T3_DEV_NAMED_TALK_WORKER_KEY: "e".repeat(64),
      T3_DEV_NAMED_TALK_SPEECH_MODE: "elevenlabs",
    } as Record<string, string>,
  },
  {
    label: "disallowed chirp (google-split) named speech mode",
    env: {
      T3_DEV_NAMED_TALK_SOCKET_DIR: "/tmp/unused",
      T3_DEV_NAMED_TALK_WORKER_KEY: "e".repeat(64),
      T3_DEV_NAMED_TALK_SPEECH_MODE: "google-split",
    } as Record<string, string>,
  },
  {
    label: "disallowed fixture named speech mode",
    env: {
      T3_DEV_NAMED_TALK_SOCKET_DIR: "/tmp/unused",
      T3_DEV_NAMED_TALK_WORKER_KEY: "e".repeat(64),
      T3_DEV_NAMED_TALK_SPEECH_MODE: "fixture",
    } as Record<string, string>,
  },
])("fails closed without ElevenLabs fallback on $label", ({ env }) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const directory = yield* fs.makeTempDirectoryScoped({
      directory: "/tmp",
      prefix: "t3-bad-talk-",
    });
    const environmentId = EnvironmentId.make("named-bad-dev-fixture");
    const model = {
      instanceId: ProviderInstanceId.make("named-provider"),
      model: "selected-model",
    };
    const bridge = vi.fn(() => Promise.reject(new Error("Unexpected ElevenLabs bridge fallback")));
    const mint = vi.fn(() => Effect.die("Unexpected ElevenLabs secret mint"));

    const routes = voiceRealtimeRouteLayer.pipe(
      Layer.provide(
        Layer.mergeAll(
          Layer.effect(
            ServerConfig,
            Effect.map(ServerConfig, (config) => ({
              ...config,
              mode: "web" as const,
              host: "127.0.0.1",
              devUrl: new URL("http://127.0.0.1:5173"),
              tailscaleServeEnabled: false,
            })),
          ).pipe(Layer.provide(ServerConfig.layerTest(directory, directory))),
          Layer.mock(ServerEnvironment)({ getEnvironmentId: Effect.succeed(environmentId) }),
          Layer.mock(EnvironmentAuth.EnvironmentAuth)({
            authenticateWebSocketUpgrade: () =>
              Effect.succeed({
                sessionId: AuthSessionId.make("named-bad-fixture"),
                subject: "fixture",
                method: "browser-session-cookie",
                scopes: AuthStandardClientScopes,
              }),
          }),
          Layer.mock(SecretResolver.SecretResolver)({}),
          ServerSettings.layerTest({
            elevenLabs: {
              ...DEFAULT_SERVER_SETTINGS.elevenLabs,
              enabled: true,
              apiKey: "sk_should_never_be_used",
              voiceId: "VoiceShouldNeverBeUsed",
            },
            liveKitVoice: {
              enabled: true,
              projectUrl: "wss://cto-fixture.livekit.cloud",
              apiKey: "fixture-livekit-key",
              apiSecret: "fixture-livekit-secret",
              geminiApiKey: `AIza${"x".repeat(35)}`,
            },
          }),
          Layer.succeed(HttpClient.HttpClient, HttpClient.make(mint)),
          Layer.mock(ThreadManagement.ThreadManagementService)({
            getThreadShell: (id) =>
              Effect.succeed({ ...(shell(id) as object), modelSelection: model } as never),
          }),
          Layer.succeed(LiveKitVoiceBridgeOpener, bridge),
          ConfigProvider.layer(ConfigProvider.fromEnv({ env })),
        ),
      ),
    );

    yield* Layer.build(HttpRouter.serve(routes, { disableLogger: true, disableListenLog: true }));
    const { port } = (yield* HttpServer.HttpServer).address as NetAddress.InetAddress;
    yield* Effect.promise(async () => {
      const talk = connection(`ws://127.0.0.1:${port}${VOICE_REALTIME_PATH}`);
      await talk.opened;
      talk.send({ type: "start", threadId: primary, modelSelection: model });
      expect(await talk.next()).toMatchObject({
        type: "error",
        stage: "config",
        category: "not-configured",
      });
      await talk.closed;
    });
    expect(bridge).not.toHaveBeenCalled();
    expect(mint).not.toHaveBeenCalled();
  }).pipe(Effect.provide(NodeHttpServer.layerTest)),
);

it.live(
  "delivers T3-stored Gemini Live key without SecretResolver, applies rotation and removal immediately without restart, and never leaks raw keys",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const directory = yield* fs.makeTempDirectoryScoped({
        directory: "/tmp",
        prefix: "t3-gem-rot-",
      });
      const environmentId = EnvironmentId.make("named-gemini-rotation");
      const model = {
        instanceId: ProviderInstanceId.make("named-provider"),
        model: "selected-model",
      };
      const workerKey = "f".repeat(64);
      const geminiKeyV1 = `AIza${"v".repeat(35)}`;
      const geminiKeyV2 = `AQ.Ab8RN6${"r".repeat(44)}`;
      const secretResolverRead = vi.fn(() => Effect.die("SecretResolver must not be invoked"));
      const bridge = vi.fn(() =>
        Promise.reject(new Error("Unexpected ElevenLabs bridge fallback")),
      );
      const mint = vi.fn(() => Effect.die("Unexpected ElevenLabs secret mint"));
      const grantedKeys: Array<string | undefined> = [];
      const dispatchMetadatas: Array<string> = [];

      const settingsLayer = ServerSettings.layerTest({
        elevenLabs: {
          ...DEFAULT_SERVER_SETTINGS.elevenLabs,
          apiKey: "sk_should_never_be_used",
          voiceId: "VoiceShouldNeverBeUsed",
        },
        liveKitVoice: {
          enabled: true,
          projectUrl: "wss://cto-fixture.livekit.cloud",
          apiKey: "fixture-livekit-key",
          apiSecret: "fixture-livekit-secret",
          geminiApiKey: geminiKeyV1,
        },
      });
      const serverSettings = yield* ServerSettings.ServerSettingsService.pipe(
        Effect.provide(settingsLayer),
      );

      const routes = voiceRealtimeRouteLayer.pipe(
        Layer.provide(
          Layer.mergeAll(
            Layer.effect(
              ServerConfig,
              Effect.map(ServerConfig, (config) => ({
                ...config,
                mode: "desktop" as const,
                host: "127.0.0.1",
                devUrl: new URL("http://127.0.0.1:5173"),
                tailscaleServeEnabled: false,
              })),
            ).pipe(Layer.provide(ServerConfig.layerTest(directory, directory))),
            Layer.mock(ServerEnvironment)({ getEnvironmentId: Effect.succeed(environmentId) }),
            Layer.mock(EnvironmentAuth.EnvironmentAuth)({
              authenticateWebSocketUpgrade: () =>
                Effect.succeed({
                  sessionId: AuthSessionId.make("named-gemini-rotation-session"),
                  subject: "fixture",
                  method: "browser-session-cookie",
                  scopes: AuthStandardClientScopes,
                }),
            }),
            Layer.mock(SecretResolver.SecretResolver)({ read: secretResolverRead }),
            Layer.succeed(ServerSettings.ServerSettingsService, serverSettings),
            Layer.succeed(HttpClient.HttpClient, HttpClient.make(mint)),
            Layer.mock(ThreadManagement.ThreadManagementService)({
              getThreadShell: (id) =>
                Effect.succeed({ ...(shell(id) as object), modelSelection: model } as never),
            }),
            Layer.succeed(LiveKitVoiceBridgeOpener, bridge),
            Layer.succeed(
              NamedTalkOpener,
              makeNamedTalkOpener(() => ({
                dispatch: {
                  createDispatch: async (room, _name, options) => {
                    const rawMeta = options?.metadata ?? "{}";
                    dispatchMetadatas.push(rawMeta);
                    const metadata = JSON.parse(rawMeta) as Record<string, unknown>;
                    const job = await connectNamedTalkWorker(metadata, room, {
                      T3_DEV_NAMED_TALK_SOCKET_DIR: directory,
                      T3_DEV_NAMED_TALK_WORKER_KEY: workerKey,
                      T3_DEV_NAMED_TALK_ENVIRONMENT_ID: environmentId,
                    });
                    grantedKeys.push(job.geminiApiKey);
                    job.ready(
                      () => undefined,
                      () => undefined,
                      "gemini-live",
                    );
                    return { id: "rotation-dispatch" } as never;
                  },
                },
                rooms: { deleteRoom: async () => undefined },
              })),
            ),
            ConfigProvider.layer(
              ConfigProvider.fromEnv({
                env: {
                  T3_DEV_NAMED_TALK_SOCKET_DIR: directory,
                  T3_DEV_NAMED_TALK_WORKER_KEY: workerKey,
                  T3_DEV_NAMED_TALK_SPEECH_MODE: "gemini-live",
                },
              }),
            ),
          ),
        ),
      );

      yield* Layer.build(HttpRouter.serve(routes, { disableLogger: true, disableListenLog: true }));
      const { port } = (yield* HttpServer.HttpServer).address as NetAddress.InetAddress;
      const wsUrl = `ws://127.0.0.1:${port}${VOICE_REALTIME_PATH}`;

      // Session 1: receives key v1 without touching SecretResolver; WS frames never leak key v1.
      const seenFrames: Array<unknown> = [];
      yield* Effect.promise(async () => {
        const talk = connection(wsUrl);
        await talk.opened;
        talk.send({ type: "start", threadId: primary, modelSelection: model });
        const ready = await talk.next();
        const target = await talk.next();
        const created = await talk.next();
        seenFrames.push(ready, target, created);
        expect(ready).toMatchObject({ type: "room-ready", namedAgent: true });
        talk.send({ type: "stop" });
        await talk.closed;
      });
      expect(grantedKeys).toEqual([geminiKeyV1]);
      expect(secretResolverRead).not.toHaveBeenCalled();

      // Rotate key in T3 Settings -> Session 2 receives key v2 immediately with zero restart.
      yield* serverSettings.updateSettings({ liveKitVoice: { geminiApiKey: geminiKeyV2 } });
      yield* Effect.promise(async () => {
        const talk = connection(wsUrl);
        await talk.opened;
        talk.send({ type: "start", threadId: primary, modelSelection: model });
        const ready = await talk.next();
        seenFrames.push(ready);
        expect(ready).toMatchObject({ type: "room-ready", namedAgent: true });
        talk.send({ type: "stop" });
        await talk.closed;
      });
      expect(grantedKeys).toEqual([geminiKeyV1, geminiKeyV2]);

      // Remove key in T3 Settings -> Session 3 fails closed immediately without dispatching or falling back.
      yield* serverSettings.updateSettings({ liveKitVoice: { geminiApiKey: "" } });
      yield* Effect.promise(async () => {
        const talk = connection(wsUrl);
        await talk.opened;
        talk.send({ type: "start", threadId: primary, modelSelection: model });
        const err = await talk.next();
        seenFrames.push(err);
        expect(err).toMatchObject({
          type: "error",
          stage: "config",
          category: "not-configured",
        });
        await talk.closed;
      });

      const serializedFrames = JSON.stringify(seenFrames);
      const serializedMeta = JSON.stringify(dispatchMetadatas);
      expect(serializedFrames).not.toContain(geminiKeyV1);
      expect(serializedFrames).not.toContain(geminiKeyV2);
      expect(serializedMeta).not.toContain(geminiKeyV1);
      expect(serializedMeta).not.toContain(geminiKeyV2);
      expect(secretResolverRead).not.toHaveBeenCalled();
      expect(bridge).not.toHaveBeenCalled();
      expect(mint).not.toHaveBeenCalled();
    }).pipe(Effect.provide(NodeHttpServer.layerTest)),
);

it.live(
  "supports optional external secret reference for Gemini Live key and fails closed when unreadable without fallback",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const directory = yield* fs.makeTempDirectoryScoped({
        directory: "/tmp",
        prefix: "t3-gem-ref-",
      });
      const environmentId = EnvironmentId.make("named-gemini-ref");
      const model = {
        instanceId: ProviderInstanceId.make("named-provider"),
        model: "selected-model",
      };
      const workerKey = "9".repeat(64);
      const provider = SecretProviderId.make("personal");
      const geminiRef = { provider, reference: "op://Personal/Gemini/api_key" };
      const resolvedRefKey = `AIza${"p".repeat(35)}`;
      let shouldFailRead = true;
      const resolverRead = vi.fn(() =>
        shouldFailRead
          ? Effect.fail(new Error("1Password vault locked") as never)
          : Effect.succeed([resolvedRefKey]),
      );
      const grantedKeys: Array<string | undefined> = [];
      const bridge = vi.fn(() =>
        Promise.reject(new Error("Unexpected ElevenLabs bridge fallback")),
      );
      const mint = vi.fn(() => Effect.die("Unexpected ElevenLabs secret mint"));

      const routes = voiceRealtimeRouteLayer.pipe(
        Layer.provide(
          Layer.mergeAll(
            Layer.effect(
              ServerConfig,
              Effect.map(ServerConfig, (config) => ({
                ...config,
                mode: "desktop" as const,
                host: "127.0.0.1",
                devUrl: new URL("http://127.0.0.1:5173"),
                tailscaleServeEnabled: false,
              })),
            ).pipe(Layer.provide(ServerConfig.layerTest(directory, directory))),
            Layer.mock(ServerEnvironment)({ getEnvironmentId: Effect.succeed(environmentId) }),
            Layer.mock(EnvironmentAuth.EnvironmentAuth)({
              authenticateWebSocketUpgrade: () =>
                Effect.succeed({
                  sessionId: AuthSessionId.make("named-gemini-ref-session"),
                  subject: "fixture",
                  method: "browser-session-cookie",
                  scopes: AuthStandardClientScopes,
                }),
            }),
            Layer.mock(SecretResolver.SecretResolver)({ read: resolverRead }),
            ServerSettings.layerTest({
              elevenLabs: {
                ...DEFAULT_SERVER_SETTINGS.elevenLabs,
                apiKey: "sk_should_never_be_used",
                voiceId: "VoiceShouldNeverBeUsed",
              },
              liveKitVoice: {
                enabled: true,
                projectUrl: "wss://cto-fixture.livekit.cloud",
                apiKey: "fixture-livekit-key",
                apiSecret: "fixture-livekit-secret",
                geminiApiKey: geminiRef,
              },
            }),
            Layer.succeed(HttpClient.HttpClient, HttpClient.make(mint)),
            Layer.mock(ThreadManagement.ThreadManagementService)({
              getThreadShell: (id) =>
                Effect.succeed({ ...(shell(id) as object), modelSelection: model } as never),
            }),
            Layer.succeed(LiveKitVoiceBridgeOpener, bridge),
            Layer.succeed(
              NamedTalkOpener,
              makeNamedTalkOpener(() => ({
                dispatch: {
                  createDispatch: async (room, _name, options) => {
                    const metadata = JSON.parse(options?.metadata ?? "{}") as Record<
                      string,
                      unknown
                    >;
                    const job = await connectNamedTalkWorker(metadata, room, {
                      T3_DEV_NAMED_TALK_SOCKET_DIR: directory,
                      T3_DEV_NAMED_TALK_WORKER_KEY: workerKey,
                      T3_DEV_NAMED_TALK_ENVIRONMENT_ID: environmentId,
                    });
                    grantedKeys.push(job.geminiApiKey);
                    job.ready(
                      () => undefined,
                      () => undefined,
                      "gemini-live",
                    );
                    return { id: "ref-dispatch" } as never;
                  },
                },
                rooms: { deleteRoom: async () => undefined },
              })),
            ),
            ConfigProvider.layer(
              ConfigProvider.fromEnv({
                env: {
                  T3_DEV_NAMED_TALK_SOCKET_DIR: directory,
                  T3_DEV_NAMED_TALK_WORKER_KEY: workerKey,
                  T3_DEV_NAMED_TALK_SPEECH_MODE: "gemini-live",
                },
              }),
            ),
          ),
        ),
      );

      yield* Layer.build(HttpRouter.serve(routes, { disableLogger: true, disableListenLog: true }));
      const { port } = (yield* HttpServer.HttpServer).address as NetAddress.InetAddress;
      const wsUrl = `ws://127.0.0.1:${port}${VOICE_REALTIME_PATH}`;

      // When vault is locked/unreadable, fail closed at secret-read without dispatching or falling back.
      yield* Effect.promise(async () => {
        const talk = connection(wsUrl);
        await talk.opened;
        talk.send({ type: "start", threadId: primary, modelSelection: model });
        expect(await talk.next()).toMatchObject({
          type: "error",
          stage: "secret-read",
          category: "unreadable-key",
        });
        await talk.closed;
      });
      expect(grantedKeys).toEqual([]);

      // When vault is unlocked, explicit 1Password reference resolves and hands off cleanly.
      shouldFailRead = false;
      yield* Effect.promise(async () => {
        const talk = connection(wsUrl);
        await talk.opened;
        talk.send({ type: "start", threadId: primary, modelSelection: model });
        expect(await talk.next()).toMatchObject({
          type: "room-ready",
          namedAgent: true,
          namedSpeechMode: "gemini-live",
        });
        talk.send({ type: "stop" });
        await talk.closed;
      });
      expect(grantedKeys).toEqual([resolvedRefKey]);
      expect(resolverRead).toHaveBeenCalledTimes(2);
      expect(bridge).not.toHaveBeenCalled();
      expect(mint).not.toHaveBeenCalled();
    }).pipe(Effect.provide(NodeHttpServer.layerTest)),
);

it.live(
  "correlates Stop → Talk reconnect across distinct redacted attempt/room/dispatch IDs on the same durable Super Thread, releases first room lease, and rejects stale first-session worker events",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const directory = yield* fs.makeTempDirectoryScoped({
        directory: "/tmp",
        prefix: "t3-reconnect-",
      });
      const environmentId = EnvironmentId.make("named-reconnect-env");
      const durableSuperThread = ThreadId.make("thread:superbot-durable-reconnect");
      const model = {
        instanceId: ProviderInstanceId.make("named-provider"),
        model: "selected-model",
      };
      const workerKey = "b".repeat(64);
      const geminiKey = `AIza${"r".repeat(35)}`;
      const deletedRooms: Array<string> = [];
      const dispatched: Array<{
        readonly room: string;
        readonly dispatchId: string;
        readonly attemptId: string;
      }> = [];
      const workerJobs: Array<Awaited<ReturnType<typeof connectNamedTalkWorker>>> = [];
      const writtenTurns: Array<{ readonly threadId: ThreadId; readonly text: string }> = [];

      const routes = voiceRealtimeRouteLayer.pipe(
        Layer.provide(
          Layer.mergeAll(
            Layer.effect(
              ServerConfig,
              Effect.map(ServerConfig, (config) => ({
                ...config,
                mode: "desktop" as const,
                host: "127.0.0.1",
                devUrl: new URL("http://127.0.0.1:5173"),
                tailscaleServeEnabled: false,
              })),
            ).pipe(Layer.provide(ServerConfig.layerTest(directory, directory))),
            Layer.mock(ServerEnvironment)({ getEnvironmentId: Effect.succeed(environmentId) }),
            Layer.mock(EnvironmentAuth.EnvironmentAuth)({
              authenticateWebSocketUpgrade: () =>
                Effect.succeed({
                  sessionId: AuthSessionId.make("named-reconnect-session"),
                  subject: "fixture",
                  method: "browser-session-cookie",
                  scopes: AuthStandardClientScopes,
                }),
            }),
            Layer.mock(SecretResolver.SecretResolver)({}),
            ServerSettings.layerTest({
              superbotThreadId: durableSuperThread,
              liveKitVoice: {
                enabled: true,
                projectUrl: "wss://cto-fixture.livekit.cloud",
                apiKey: "fixture-livekit-key",
                apiSecret: "fixture-livekit-secret",
                geminiApiKey: geminiKey,
              },
            }),
            Layer.succeed(
              HttpClient.HttpClient,
              HttpClient.make(() => Effect.die("Unexpected ElevenLabs HTTP call")),
            ),
            Layer.mock(ThreadManagement.ThreadManagementService)({
              getThreadShell: (id) =>
                Effect.succeed(
                  id === durableSuperThread
                    ? ({
                        ...(shell(id) as object),
                        title: "Superbot",
                        modelSelection: model,
                      } as never)
                    : null,
                ),
              sendToThread: (input) =>
                Effect.sync(() => {
                  const runNumber = writtenTurns.length + 1;
                  const runId = `run-reconnect-${runNumber}`;
                  writtenTurns.push({ threadId: input.threadId, text: input.text });
                  return {
                    message: { id: input.messageId },
                    run: { id: runId, status: "running" },
                    delivery: "started",
                  } as never;
                }),
              waitForThread: (input) =>
                Effect.succeed({
                  run: { id: input.runId, status: "completed", modelSelection: model },
                  timedOut: false,
                } as never),
              getProjectThreadRecords: () =>
                Effect.succeed({
                  messages: writtenTurns.map((turn, index) => ({
                    runId: `run-reconnect-${index + 1}`,
                    role: "assistant",
                    streaming: false,
                    text: `Superbot reply for ${turn.text}`,
                  })),
                } as never),
            }),
            Layer.succeed(LiveKitVoiceBridgeOpener, () =>
              Promise.reject(new Error("Unexpected ElevenLabs bridge fallback")),
            ),
            Layer.succeed(
              NamedTalkOpener,
              makeNamedTalkOpener(() => ({
                dispatch: {
                  createDispatch: async (room, _name, options) => {
                    const metadata = JSON.parse(options?.metadata ?? "{}") as Record<
                      string,
                      unknown
                    >;
                    const dispatchId = `dispatch-reconnect-${dispatched.length + 1}`;
                    dispatched.push({
                      room,
                      dispatchId,
                      attemptId: String(metadata.correlationId ?? ""),
                    });
                    const job = await connectNamedTalkWorker(metadata, room, {
                      T3_DEV_NAMED_TALK_SOCKET_DIR: directory,
                      T3_DEV_NAMED_TALK_WORKER_KEY: workerKey,
                      T3_DEV_NAMED_TALK_ENVIRONMENT_ID: environmentId,
                    });
                    workerJobs.push(job);
                    job.ready(
                      () => undefined,
                      () => undefined,
                      "gemini-live",
                    );
                    return { id: dispatchId } as never;
                  },
                },
                rooms: {
                  deleteRoom: async (room) => {
                    deletedRooms.push(room);
                  },
                },
              })),
            ),
            ConfigProvider.layer(
              ConfigProvider.fromEnv({
                env: {
                  T3_DEV_NAMED_TALK_SOCKET_DIR: directory,
                  T3_DEV_NAMED_TALK_WORKER_KEY: workerKey,
                  T3_DEV_NAMED_TALK_SPEECH_MODE: "gemini-live",
                },
              }),
            ),
          ),
        ),
      );

      yield* Layer.build(HttpRouter.serve(routes, { disableLogger: true, disableListenLog: true }));
      const { port } = (yield* HttpServer.HttpServer).address as NetAddress.InetAddress;
      const wsUrl = `ws://127.0.0.1:${port}${VOICE_REALTIME_PATH}`;

      // Attempt 1: connect, write turn to durable Super Thread, then Stop (releasing room lease #1).
      yield* Effect.promise(async () => {
        const talk1 = connection(wsUrl);
        await talk1.opened;
        talk1.send({
          type: "start",
          threadId: durableSuperThread,
          attemptId: "attempt-reconnect-1",
          modelSelection: model,
        });
        expect(await talk1.next()).toMatchObject({
          type: "room-ready",
          attemptId: "attempt-reconnect-1",
          namedAgent: true,
          namedSpeechMode: "gemini-live",
        });
        expect(await talk1.next()).toMatchObject({
          type: "target",
          threadId: durableSuperThread,
        });
        expect(await talk1.next()).toMatchObject({
          type: "provider-event",
          event: { type: "session.created" },
        });
        const turn1 = workerJobs[0]!.client.submitTurn({
          threadId: durableSuperThread,
          text: "First attempt check",
          turnId: "turn-1",
        });
        expect(await talk1.next()).toMatchObject({
          type: "provider-event",
          event: { type: "t3.named-ack" },
        });
        expect(await talk1.next()).toMatchObject({
          type: "provider-event",
          event: { type: "t3.named-run" },
        });
        expect(await turn1).toMatchObject({
          status: "completed",
          text: "Superbot reply for [voice] First attempt check",
        });
        talk1.send({ type: "stop" });
        await talk1.closed;
      });

      expect(dispatched).toHaveLength(1);
      expect(deletedRooms).toEqual([dispatched[0]!.room]);

      // Attempt 2: reconnect on the same durable Super Thread, verify stale Attempt-1 worker event
      // cannot clear or affect Attempt 2, and confirm Attempt 2 writes to the same durable Super Thread.
      yield* Effect.promise(async () => {
        const talk2 = connection(wsUrl);
        await talk2.opened;
        talk2.send({
          type: "start",
          threadId: durableSuperThread,
          attemptId: "attempt-reconnect-2",
          modelSelection: model,
        });
        expect(await talk2.next()).toMatchObject({
          type: "room-ready",
          attemptId: "attempt-reconnect-2",
          namedAgent: true,
          namedSpeechMode: "gemini-live",
        });
        expect(await talk2.next()).toMatchObject({
          type: "target",
          threadId: durableSuperThread,
        });
        expect(await talk2.next()).toMatchObject({
          type: "provider-event",
          event: { type: "session.created" },
        });

        // Stale Attempt-1 worker turn submission after Attempt 2 started must fail closed without touching Attempt 2.
        await expect(
          workerJobs[0]!.client.submitTurn({
            threadId: durableSuperThread,
            text: "Stale attempt 1 message",
            turnId: "stale-turn-from-1",
          }),
        ).rejects.toThrow();

        const turn2 = workerJobs[1]!.client.submitTurn({
          threadId: durableSuperThread,
          text: "Second attempt check",
          turnId: "turn-2",
        });
        expect(await talk2.next()).toMatchObject({
          type: "provider-event",
          event: { type: "t3.named-ack" },
        });
        expect(await talk2.next()).toMatchObject({
          type: "provider-event",
          event: { type: "t3.named-run" },
        });
        expect(await turn2).toMatchObject({
          status: "completed",
          text: "Superbot reply for [voice] Second attempt check",
        });
        talk2.send({ type: "stop" });
        await talk2.closed;
      });

      expect(dispatched).toHaveLength(2);
      expect(dispatched[0]!.room).not.toBe(dispatched[1]!.room);
      expect(dispatched[0]!.dispatchId).not.toBe(dispatched[1]!.dispatchId);
      expect(dispatched[0]!.attemptId.length).toBeGreaterThan(0);
      expect(dispatched[1]!.attemptId.length).toBeGreaterThan(0);
      expect(dispatched[0]!.attemptId).not.toBe(dispatched[1]!.attemptId);
      expect(deletedRooms).toEqual([dispatched[0]!.room, dispatched[1]!.room]);
      expect(writtenTurns).toEqual([
        { threadId: durableSuperThread, text: "[voice] First attempt check" },
        { threadId: durableSuperThread, text: "[voice] Second attempt check" },
      ]);
    }).pipe(Effect.provide(NodeHttpServer.layerTest)),
);

it.live(
  "rejects regular task threads before LiveKit dispatch when an active durable Superbot thread is configured",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const directory = yield* fs.makeTempDirectoryScoped({
        directory: "/tmp",
        prefix: "t3-named-superbot-",
      });
      const environmentId = EnvironmentId.make("env-named-superbot-guard");
      const durableSuperThread = ThreadId.make("thread-superbot-durable-guard");
      const regularTaskThread = ThreadId.make("thread-desktop-superbot-harness-ui");
      const workerKey = "c".repeat(64);
      const geminiKey = "AIzaSyNamedGuardFixtureKey1234567890abcdef";
      const model = { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" };
      const dispatched: Array<string> = [];

      const routes = voiceRealtimeRouteLayer.pipe(
        Layer.provide(
          Layer.mergeAll(
            Layer.effect(
              ServerConfig,
              Effect.map(ServerConfig, (config) => ({
                ...config,
                mode: "desktop" as const,
                host: "127.0.0.1",
                devUrl: new URL("http://127.0.0.1:5173"),
                tailscaleServeEnabled: false,
              })),
            ).pipe(Layer.provide(ServerConfig.layerTest(directory, directory))),
            Layer.mock(ServerEnvironment)({ getEnvironmentId: Effect.succeed(environmentId) }),
            Layer.mock(EnvironmentAuth.EnvironmentAuth)({
              authenticateWebSocketUpgrade: () =>
                Effect.succeed({
                  sessionId: AuthSessionId.make("named-guard-session"),
                  subject: "fixture",
                  method: "browser-session-cookie",
                  scopes: AuthStandardClientScopes,
                }),
            }),
            Layer.mock(SecretResolver.SecretResolver)({}),
            ServerSettings.layerTest({
              superbotThreadId: durableSuperThread,
              liveKitVoice: {
                enabled: true,
                projectUrl: "wss://cto-fixture.livekit.cloud",
                apiKey: "fixture-livekit-key",
                apiSecret: "fixture-livekit-secret",
                geminiApiKey: geminiKey,
              },
            }),
            Layer.succeed(
              HttpClient.HttpClient,
              HttpClient.make(() => Effect.die("Unexpected ElevenLabs HTTP call")),
            ),
            Layer.mock(ThreadManagement.ThreadManagementService)({
              getThreadShell: (id) =>
                Effect.succeed(
                  id === durableSuperThread
                    ? ({
                        ...(shell(id) as object),
                        title: "Superbot",
                        modelSelection: model,
                      } as never)
                    : id === regularTaskThread
                      ? ({
                          ...(shell(id) as object),
                          title: "Desktop Superbot Harness UI",
                          modelSelection: model,
                        } as never)
                      : null,
                ),
            }),
            Layer.succeed(LiveKitVoiceBridgeOpener, () =>
              Promise.reject(new Error("Unexpected ElevenLabs bridge fallback")),
            ),
            Layer.succeed(
              NamedTalkOpener,
              makeNamedTalkOpener(() => ({
                dispatch: {
                  createDispatch: async (room, _name, options) => {
                    const metadata = JSON.parse(options?.metadata ?? "{}") as Record<
                      string,
                      unknown
                    >;
                    dispatched.push(String(metadata.threadId ?? ""));
                    const job = await connectNamedTalkWorker(metadata, room, {
                      T3_DEV_NAMED_TALK_SOCKET_DIR: directory,
                      T3_DEV_NAMED_TALK_WORKER_KEY: workerKey,
                      T3_DEV_NAMED_TALK_ENVIRONMENT_ID: environmentId,
                    });
                    job.ready(
                      () => undefined,
                      () => undefined,
                      "gemini-live",
                    );
                    return { id: `dispatch-guard-${dispatched.length}` } as never;
                  },
                },
                rooms: {
                  deleteRoom: async () => undefined,
                },
              })),
            ),
            ConfigProvider.layer(
              ConfigProvider.fromEnv({
                env: {
                  T3_DEV_NAMED_TALK_SOCKET_DIR: directory,
                  T3_DEV_NAMED_TALK_WORKER_KEY: workerKey,
                  T3_DEV_NAMED_TALK_SPEECH_MODE: "gemini-live",
                },
              }),
            ),
          ),
        ),
      );

      yield* Layer.build(HttpRouter.serve(routes, { disableLogger: true, disableListenLog: true }));
      const { port } = (yield* HttpServer.HttpServer).address as NetAddress.InetAddress;
      const wsUrl = `ws://127.0.0.1:${port}${VOICE_REALTIME_PATH}`;

      yield* Effect.promise(async () => {
        const regularAttempt = connection(wsUrl);
        await regularAttempt.opened;
        regularAttempt.send({
          type: "start",
          threadId: regularTaskThread,
          attemptId: "attempt-regular-rejected",
          modelSelection: model,
        });
        expect(await regularAttempt.next()).toMatchObject({
          type: "error",
          stage: "thread-resolution",
          category: "thread-ineligible",
        });
        await regularAttempt.closed;
      });

      expect(dispatched).toEqual([]);

      yield* Effect.promise(async () => {
        const superbotAttempt = connection(wsUrl);
        await superbotAttempt.opened;
        superbotAttempt.send({
          type: "start",
          threadId: durableSuperThread,
          attemptId: "attempt-superbot-accepted",
          modelSelection: model,
        });
        expect(await superbotAttempt.next()).toMatchObject({
          type: "room-ready",
          attemptId: "attempt-superbot-accepted",
          namedAgent: true,
          namedSpeechMode: "gemini-live",
        });
        expect(await superbotAttempt.next()).toMatchObject({
          type: "target",
          threadId: durableSuperThread,
        });
        expect(await superbotAttempt.next()).toMatchObject({
          type: "provider-event",
          event: { type: "session.created" },
        });
        superbotAttempt.send({ type: "stop" });
        await superbotAttempt.closed;
      });

      expect(dispatched).toEqual([durableSuperThread]);
    }).pipe(Effect.provide(NodeHttpServer.layerTest)),
);

function probeWebSocketUpgradeStatus(input: {
  readonly port: number;
  readonly path: string;
  readonly headers?: Record<string, string>;
}): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = NodeHttp.request({
      hostname: "127.0.0.1",
      port: input.port,
      path: input.path,
      method: "GET",
      headers: {
        Connection: "Upgrade",
        Upgrade: "websocket",
        "Sec-WebSocket-Version": "13",
        "Sec-WebSocket-Key": NodeCrypto.randomBytes(16).toString("base64"),
        ...input.headers,
      },
    });
    req.on("upgrade", (_res, socket) => {
      socket.destroy();
      resolve(101);
    });
    req.on("response", (res) => {
      res.resume();
      resolve(res.statusCode ?? 0);
    });
    req.on("error", reject);
    req.end();
  });
}

it.live(
  "admits authenticated loopback desktop-bootstrap Named Talk with Network access (0.0.0.0) enabled and rejects replay, revoked, wrong-scope, paired/cloud, spoofed-origin/host, and proxied requests before upgrade",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const directory = yield* fs.makeTempDirectoryScoped({
        directory: "/tmp",
        prefix: "t3-lan-desktop-",
      });
      const environmentId = EnvironmentId.make("env-lan-desktop-talk");
      const durableSuperThread = ThreadId.make("thread-superbot-lan-desktop");
      const workerKey = "e".repeat(64);
      const geminiKey = "AIzaSyLanDesktopNamedTalkKey1234567890abcd";
      const desktopBootstrapToken = "desktop-bootstrap-secret-lan-test";
      const model = { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" };
      const dispatched: Array<string> = [];
      const grantedKeys: Array<string | undefined> = [];

      const lanDesktopConfigLayer = Layer.effect(
        ServerConfig,
        Effect.map(ServerConfig, (config) => ({
          ...config,
          mode: "desktop" as const,
          host: "0.0.0.0",
          devUrl: new URL("http://127.0.0.1:5733/"),
          tailscaleServeEnabled: false,
          desktopBootstrapToken,
        })),
      ).pipe(Layer.provide(ServerConfig.layerTest(directory, directory)));

      const realAuthLayer = EnvironmentAuth.layer.pipe(
        Layer.provide(ManagedPolicy.layerTest()),
        Layer.provideMerge(SqlitePersistence.layerMemory),
        Layer.provide(ServerSecretStore.layer),
        Layer.provide(layerIdentity),
        Layer.provide(lanDesktopConfigLayer),
      );

      yield* Effect.gen(function* () {
        const auth = yield* EnvironmentAuth.EnvironmentAuth;
        const routes = voiceRealtimeRouteLayer.pipe(
          Layer.provide(
            Layer.mergeAll(
              lanDesktopConfigLayer,
              Layer.mock(ServerEnvironment)({ getEnvironmentId: Effect.succeed(environmentId) }),
              Layer.succeed(EnvironmentAuth.EnvironmentAuth, auth),
              Layer.mock(SecretResolver.SecretResolver)({}),
              ServerSettings.layerTest({
                superbotThreadId: durableSuperThread,
                liveKitVoice: {
                  enabled: true,
                  projectUrl: "wss://cto-fixture.livekit.cloud",
                  apiKey: "fixture-livekit-key",
                  apiSecret: "fixture-livekit-secret",
                  geminiApiKey: geminiKey,
                },
              }),
              Layer.succeed(
                HttpClient.HttpClient,
                HttpClient.make(() => Effect.die("Unexpected ElevenLabs HTTP call")),
              ),
              Layer.mock(ThreadManagement.ThreadManagementService)({
                getThreadShell: (id) =>
                  Effect.succeed(
                    id === durableSuperThread
                      ? ({
                          ...(shell(id) as object),
                          title: "Superbot",
                          modelSelection: model,
                        } as never)
                      : null,
                  ),
              }),
              Layer.succeed(LiveKitVoiceBridgeOpener, () =>
                Promise.reject(new Error("Unexpected ElevenLabs bridge fallback")),
              ),
              Layer.succeed(
                NamedTalkOpener,
                makeNamedTalkOpener(() => ({
                  dispatch: {
                    createDispatch: async (room, _name, options) => {
                      const metadata = JSON.parse(options?.metadata ?? "{}") as Record<
                        string,
                        unknown
                      >;
                      dispatched.push(String(metadata.threadId ?? ""));
                      const job = await connectNamedTalkWorker(metadata, room, {
                        T3_DEV_NAMED_TALK_SOCKET_DIR: directory,
                        T3_DEV_NAMED_TALK_WORKER_KEY: workerKey,
                        T3_DEV_NAMED_TALK_ENVIRONMENT_ID: environmentId,
                      });
                      grantedKeys.push(job.geminiApiKey);
                      job.ready(
                        () => undefined,
                        () => undefined,
                        "gemini-live",
                      );
                      return { id: `dispatch-lan-desktop-${dispatched.length}` } as never;
                    },
                  },
                  rooms: {
                    deleteRoom: async () => undefined,
                  },
                })),
              ),
              ConfigProvider.layer(
                ConfigProvider.fromEnv({
                  env: {
                    T3_DEV_NAMED_TALK_SOCKET_DIR: directory,
                    T3_DEV_NAMED_TALK_WORKER_KEY: workerKey,
                    T3_DEV_NAMED_TALK_SPEECH_MODE: "gemini-live",
                  },
                }),
              ),
            ),
          ),
        );

        yield* Layer.build(
          HttpRouter.serve(routes, { disableLogger: true, disableListenLog: true }),
        );
        const { port } = (yield* HttpServer.HttpServer).address as NetAddress.InetAddress;

        // 1. Mint a real desktop-bootstrap session (the only principal the local Electron app gets).
        yield* auth.createBrowserSession(desktopBootstrapToken, {
          deviceType: "desktop",
          os: "macOS",
          browser: "Electron",
        });
        const desktopSessions = yield* auth.listSessions();
        const desktopSession = desktopSessions.find(
          (entry) => entry.subject === "desktop-bootstrap",
        );
        expect(desktopSession).toBeDefined();
        const desktopSessionId = desktopSession!.sessionId;
        const desktopTicket1 = Redacted.value(
          (yield* auth.issueWebSocketTicket({ sessionId: desktopSessionId }, { use: "media" }))
            .ticket,
        );

        // Positive: loopback desktop-bootstrap Named Talk works even though host === "0.0.0.0".
        yield* Effect.promise(async () => {
          const talk = connection(
            `ws://127.0.0.1:${port}${VOICE_REALTIME_PATH}?wsTicket=${encodeURIComponent(desktopTicket1)}`,
          );
          await talk.opened;
          talk.send({
            type: "start",
            threadId: durableSuperThread,
            attemptId: "attempt-lan-desktop-ok",
            modelSelection: model,
          });
          expect(await talk.next()).toMatchObject({
            type: "room-ready",
            attemptId: "attempt-lan-desktop-ok",
            namedAgent: true,
            namedSpeechMode: "gemini-live",
          });
          expect(await talk.next()).toMatchObject({
            type: "target",
            threadId: durableSuperThread,
          });
          talk.send({ type: "stop" });
          await talk.closed;
        });
        expect(dispatched).toEqual([durableSuperThread]);
        expect(grantedKeys).toEqual([geminiKey]);

        // Positive raw upgrade check with Electron's exact Dev origin header.
        const desktopTicket2 = Redacted.value(
          (yield* auth.issueWebSocketTicket({ sessionId: desktopSessionId }, { use: "media" }))
            .ticket,
        );
        expect(
          yield* Effect.promise(() =>
            probeWebSocketUpgradeStatus({
              port,
              path: `${VOICE_REALTIME_PATH}?wsTicket=${encodeURIComponent(desktopTicket2)}`,
              headers: {
                Host: `127.0.0.1:${port}`,
                Origin: "http://127.0.0.1:5733",
              },
            }),
          ),
        ).toBe(101);

        // Negative: replaying the already-used desktop wsTicket fails with 401 before upgrade.
        expect(
          yield* Effect.promise(() =>
            probeWebSocketUpgradeStatus({
              port,
              path: `${VOICE_REALTIME_PATH}?wsTicket=${encodeURIComponent(desktopTicket1)}`,
              headers: {
                Host: `127.0.0.1:${port}`,
                Origin: "http://127.0.0.1:5733",
              },
            }),
          ),
        ).toBe(401);

        // Negative: anonymous / missing credentials fail with 401 before upgrade.
        expect(
          yield* Effect.promise(() =>
            probeWebSocketUpgradeStatus({
              port,
              path: VOICE_REALTIME_PATH,
              headers: {
                Host: `127.0.0.1:${port}`,
                Origin: "http://127.0.0.1:5733",
              },
            }),
          ),
        ).toBe(401);

        // Negative: duplicate wsTicket parameters fail with 401 before upgrade.
        const desktopTicket3 = Redacted.value(
          (yield* auth.issueWebSocketTicket({ sessionId: desktopSessionId }, { use: "media" }))
            .ticket,
        );
        expect(
          yield* Effect.promise(() =>
            probeWebSocketUpgradeStatus({
              port,
              path: `${VOICE_REALTIME_PATH}?wsTicket=${encodeURIComponent(desktopTicket3)}&wsTicket=${encodeURIComponent(desktopTicket3)}`,
              headers: {
                Host: `127.0.0.1:${port}`,
                Origin: "http://127.0.0.1:5733",
              },
            }),
          ),
        ).toBe(401);

        // Negative: paired iPhone / LAN client (one-time-token) fails with 403 even over loopback
        // and even with spoofed desktop headers.
        const pairedLink = yield* auth.issuePairingCredential({ label: "Jonathan iPhone" });
        yield* auth.createBrowserSession(pairedLink.credential, {
          deviceType: "mobile",
          os: "iOS",
          browser: "Expo",
        });
        const pairedSession = (yield* auth.listSessions()).find(
          (entry) => entry.subject === "one-time-token",
        );
        expect(pairedSession).toBeDefined();
        const pairedTicket = Redacted.value(
          (yield* auth.issueWebSocketTicket(
            { sessionId: pairedSession!.sessionId },
            { use: "media" },
          )).ticket,
        );
        expect(
          yield* Effect.promise(() =>
            probeWebSocketUpgradeStatus({
              port,
              path: `${VOICE_REALTIME_PATH}?wsTicket=${encodeURIComponent(pairedTicket)}`,
              headers: {
                Host: `127.0.0.1:${port}`,
                Origin: "http://127.0.0.1:5733",
                "X-Desktop-Bootstrap": "true",
              },
            }),
          ),
        ).toBe(403);

        // Negative: T3 Connect (cloud-connect) session fails with 403 before upgrade.
        const cloudSession = yield* auth.issueSession({
          subject: "cloud-connect",
          scopes: AuthStandardClientScopes,
          label: "Paired iPhone via T3 Connect",
        });
        const cloudTicket = Redacted.value(
          (yield* auth.issueWebSocketTicket(
            { sessionId: cloudSession.sessionId },
            { use: "media" },
          )).ticket,
        );
        expect(
          yield* Effect.promise(() =>
            probeWebSocketUpgradeStatus({
              port,
              path: `${VOICE_REALTIME_PATH}?wsTicket=${encodeURIComponent(cloudTicket)}`,
              headers: {
                Host: `127.0.0.1:${port}`,
                Origin: "http://127.0.0.1:5733",
              },
            }),
          ),
        ).toBe(403);

        // Negative: read-only session (missing AuthOrchestrationOperateScope) fails with 403.
        const readOnlySession = yield* auth.issueSession({
          subject: "desktop-bootstrap",
          scopes: [AuthOrchestrationReadScope],
          label: "Read-only session",
        });
        const readOnlyTicket = Redacted.value(
          (yield* auth.issueWebSocketTicket(
            { sessionId: readOnlySession.sessionId },
            { use: "media" },
          )).ticket,
        );
        expect(
          yield* Effect.promise(() =>
            probeWebSocketUpgradeStatus({
              port,
              path: `${VOICE_REALTIME_PATH}?wsTicket=${encodeURIComponent(readOnlyTicket)}`,
              headers: {
                Host: `127.0.0.1:${port}`,
                Origin: "http://127.0.0.1:5733",
              },
            }),
          ),
        ).toBe(403);

        // Negative: spoofed proxy headers, untrusted Origin, and non-loopback Host fail with 403
        // even when presenting a fresh desktop-bootstrap wsTicket.
        const negativeHeaderCases: Array<Record<string, string>> = [
          {
            Host: `127.0.0.1:${port}`,
            Origin: "http://127.0.0.1:5733",
            "X-Forwarded-For": "192.168.1.44",
          },
          {
            Host: `127.0.0.1:${port}`,
            Origin: "http://127.0.0.1:5733",
            "X-Forwarded-Proto": "https",
          },
          {
            Host: `127.0.0.1:${port}`,
            Origin: "http://127.0.0.1:5733",
            "X-Forwarded-Host": "mac.tailnet.ts.net",
          },
          {
            Host: `127.0.0.1:${port}`,
            Origin: "http://127.0.0.1:5733",
            "Tailscale-User-Login": "jonathan@example.com",
          },
          {
            Host: `127.0.0.1:${port}`,
            Origin: "http://192.168.1.44:5733",
          },
          {
            Host: `127.0.0.1:${port}`,
            Origin: "https://evil.example",
          },
          {
            Host: `192.168.1.10:${port}`,
            Origin: "http://127.0.0.1:5733",
          },
        ];
        for (const headers of negativeHeaderCases) {
          const ticket = Redacted.value(
            (yield* auth.issueWebSocketTicket({ sessionId: desktopSessionId }, { use: "media" }))
              .ticket,
          );
          expect(
            yield* Effect.promise(() =>
              probeWebSocketUpgradeStatus({
                port,
                path: `${VOICE_REALTIME_PATH}?wsTicket=${encodeURIComponent(ticket)}`,
                headers,
              }),
            ),
          ).toBe(403);
        }

        // Negative: revoking the desktop session immediately rejects even a fresh wsTicket with 401.
        const ticketBeforeRevoke = Redacted.value(
          (yield* auth.issueWebSocketTicket({ sessionId: desktopSessionId }, { use: "media" }))
            .ticket,
        );
        yield* auth.revokeSession(desktopSessionId);
        expect(
          yield* Effect.promise(() =>
            probeWebSocketUpgradeStatus({
              port,
              path: `${VOICE_REALTIME_PATH}?wsTicket=${encodeURIComponent(ticketBeforeRevoke)}`,
              headers: {
                Host: `127.0.0.1:${port}`,
                Origin: "http://127.0.0.1:5733",
              },
            }),
          ),
        ).toBe(401);

        // Confirm none of the rejected requests dispatched a LiveKit worker or called ElevenLabs.
        expect(dispatched).toEqual([durableSuperThread]);
      }).pipe(Effect.provide(realAuthLayer));
    }).pipe(
      Effect.provide(
        Layer.mergeAll(NodeHttpServer.layerTest, NodeServices.layer, NodePlatformCrypto.layer),
      ),
    ),
);

it.live(
  "enforces bounded named Talk session idle/max-lifetime, stop/disconnect cleanup, reuse, and sanitized run-scoped progress over /ws/voice-realtime",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const directory = yield* fs.makeTempDirectoryScoped({
        directory: "/tmp",
        prefix: "t3-gate2-",
      });
      const environmentId = EnvironmentId.make("named-dev-gate2");
      const authorizedThread = ThreadId.make("named-gate2-thread");
      const model = {
        instanceId: ProviderInstanceId.make("antigravity"),
        model: "gemini-4-neon",
      };
      const key = "c".repeat(64);
      const geminiApiKey = `AIza${"g".repeat(35)}`;
      let currentRunIndex = 0;
      const holds = new Map<string, PromiseWithResolvers<void>>();
      const interruptedRunIds: string[] = [];
      const createdRooms: string[] = [];
      const deletedRooms: string[] = [];
      const sent = vi.fn((input: ThreadManagement.ThreadManagementSendInput) => {
        currentRunIndex += 1;
        const activeRunId =
          currentRunIndex === 1 ? runId : RunId.make(`run-gate2-${currentRunIndex}`);
        return Effect.succeed({
          message: { id: input.messageId },
          run: { id: activeRunId, status: "running" },
          delivery: "started",
        } as never);
      });
      const bridge = vi.fn((_input: OpenLiveKitVoiceBridgeInput) =>
        Promise.reject(new Error("no bridge")),
      );
      const mint = vi.fn(() => Effect.fail(new Error("no elevenlabs fallback") as never));
      let job: Awaited<ReturnType<typeof connectNamedTalkWorker>> | undefined;
      const dispatch = vi.fn(
        async (room: string, _agent: string, options?: { metadata?: string }) => {
          createdRooms.push(room);
          const metadata = JSON.parse(options?.metadata ?? "{}");
          job = await connectNamedTalkWorker(metadata, room, {
            T3_DEV_NAMED_TALK_SOCKET_DIR: directory,
            T3_DEV_NAMED_TALK_WORKER_KEY: key,
            T3_DEV_NAMED_TALK_ENVIRONMENT_ID: environmentId,
          });
          job.ready(
            () => undefined,
            () => undefined,
            "gemini-live",
          );
          return { id: `named-dispatch-${createdRooms.length}` } as never;
        },
      );
      const routes = voiceRealtimeRouteLayer.pipe(
        Layer.provide(
          Layer.mergeAll(
            Layer.effect(
              ServerConfig,
              Effect.map(ServerConfig, (config) => ({
                ...config,
                mode: "desktop",
                host: "127.0.0.1",
                devUrl: new URL("http://127.0.0.1:5173"),
                tailscaleServeEnabled: false,
              })),
            ).pipe(Layer.provide(ServerConfig.layerTest(directory, directory))),
            Layer.mock(ServerEnvironment)({ getEnvironmentId: Effect.succeed(environmentId) }),
            Layer.mock(EnvironmentAuth.EnvironmentAuth)({
              authenticateWebSocketUpgrade: () =>
                Effect.succeed({
                  sessionId: AuthSessionId.make("named-gate2-session"),
                  subject: "fixture",
                  method: "browser-session-cookie",
                  scopes: AuthStandardClientScopes,
                }),
            }),
            Layer.mock(SecretResolver.SecretResolver)({}),
            ServerSettings.layerTest({
              superbotThreadId: authorizedThread,
              liveKitVoice: {
                enabled: true,
                projectUrl: "wss://cto-fixture.livekit.cloud",
                apiKey: "fixture-livekit-key",
                apiSecret: "fixture-livekit-secret",
                geminiApiKey,
              },
            }),
            Layer.succeed(HttpClient.HttpClient, HttpClient.make(mint)),
            Layer.mock(ThreadManagement.ThreadManagementService)({
              getThreadShell: (id) =>
                Effect.succeed(
                  id === authorizedThread
                    ? ({ ...(shell(id) as object), modelSelection: model } as never)
                    : null,
                ),
              sendToThread: sent,
              interruptThread: (input) =>
                Effect.sync(() => {
                  if (input.runId) {
                    interruptedRunIds.push(input.runId);
                    holds.get(input.runId)?.resolve();
                  }
                  return {
                    threadId: input.threadId,
                    runId: input.runId ?? runId,
                    status: "interrupted",
                  } as never;
                }),
              getThreadEventSequence: () => Effect.succeed(10),
              streamStoredEventsFrom: () =>
                Stream.fromIterable([
                  // Raw reasoning, tool output, wrong-run items, and secrets must never emit milestones.
                  {
                    event: {
                      type: "turn-item.updated",
                      payload: {
                        runId,
                        type: "reasoning",
                        status: "in_progress",
                        text: "secret hidden chain of thought",
                      },
                    },
                  },
                  {
                    event: {
                      type: "turn-item.updated",
                      payload: {
                        runId: laterRunId,
                        type: "command_execution",
                        status: "in_progress",
                        command: "cat ~/.ssh/id_rsa",
                      },
                    },
                  },
                  {
                    event: {
                      type: "turn-item.updated",
                      payload: {
                        runId,
                        type: "file_search",
                        status: "in_progress",
                        query: "should never leak",
                      },
                    },
                  },
                  {
                    event: {
                      type: "turn-item.updated",
                      payload: {
                        runId,
                        type: "file_search",
                        status: "in_progress",
                      },
                    },
                  },
                  {
                    event: {
                      type: "turn-item.updated",
                      payload: {
                        runId,
                        type: "command_execution",
                        status: "in_progress",
                        command: "pnpm test --secret=sk-1234567890",
                      },
                    },
                  },
                ] as never).pipe(Stream.concat(Stream.never)) as never,
              waitForThread: (input) =>
                Effect.promise(async () => {
                  const activeRunId = input.runId ?? runId;
                  const hold = holds.get(activeRunId);
                  if (hold) await hold.promise;
                  const interrupted = interruptedRunIds.includes(activeRunId);
                  return {
                    run: {
                      id: activeRunId,
                      status: interrupted ? "interrupted" : "completed",
                      modelSelection: model,
                    },
                    timedOut: false,
                  } as never;
                }),
              getProjectThreadRecords: () =>
                Effect.succeed({
                  messages: [
                    {
                      runId,
                      role: "assistant",
                      streaming: false,
                      text: "Grounded audio narration answer.",
                    },
                  ],
                } as never),
            }),
            Layer.succeed(LiveKitVoiceBridgeOpener, bridge),
            Layer.succeed(
              NamedTalkOpener,
              makeNamedTalkOpener(
                () => ({
                  dispatch: { createDispatch: dispatch },
                  rooms: {
                    deleteRoom: async (room: string) => {
                      deletedRooms.push(room);
                    },
                  },
                }),
                // Bounded synthetic session idle (140ms) and absolute max lifetime (320ms) for route proof.
                { idleTimeoutMs: 140, maxLifetimeMs: 320 },
              ),
            ),
            ConfigProvider.layer(
              ConfigProvider.fromEnv({
                env: {
                  T3_DEV_NAMED_TALK_SOCKET_DIR: directory,
                  T3_DEV_NAMED_TALK_WORKER_KEY: key,
                },
              }),
            ),
          ),
        ),
      );
      yield* Layer.build(HttpRouter.serve(routes, { disableLogger: true, disableListenLog: true }));
      const { port } = (yield* HttpServer.HttpServer).address as NetAddress.InetAddress;
      const url = `ws://127.0.0.1:${port}${VOICE_REALTIME_PATH}`;
      yield* Effect.promise(async () => {
        const startSession = async (attemptId: string) => {
          const talk = connection(url);
          await talk.opened;
          talk.send({ type: "start", threadId: authorizedThread, attemptId });
          expect(await talk.next()).toMatchObject({
            type: "room-ready",
            threadId: authorizedThread,
            namedAgent: true,
            namedSpeechMode: "gemini-live",
          });
          await talk.next(); // target
          await talk.next(); // session.created
          return talk;
        };

        // 1. Sanitized progress + grounded final reply + clean stop cleanup.
        const release1 = Promise.withResolvers<void>();
        holds.set(runId, release1);
        const s1 = await startSession("gate2-s1-stop");
        const observedMilestones: string[] = [];
        const progressDone = Promise.withResolvers<void>();
        const turn1 = job!.client.submitTurn({
          threadId: authorizedThread,
          text: "Check the plan.",
          turnId: "gate2-turn-1",
          onProgress: (ev) => {
            expect(ev.runId).toBe(runId);
            expect(ev.turnId).toBe("gate2-turn-1");
            observedMilestones.push(ev.milestone);
            if (observedMilestones.length === 2) progressDone.resolve();
          },
        });
        expect(await s1.next()).toMatchObject({ event: { type: "t3.named-ack" } });
        await progressDone.promise;
        expect(observedMilestones).toEqual(["inspecting_files", "running_checks"]);
        release1.resolve();
        expect(await s1.next()).toMatchObject({ event: { type: "t3.named-run" } });
        expect(await turn1).toMatchObject({
          threadId: authorizedThread,
          runId,
          status: "completed",
          text: "Grounded audio narration answer.",
        });
        // Live text for the phone: the heard turn and the reply, as final transcript lines.
        await vi.waitFor(() => expect(s1.transcripts).toHaveLength(2));
        expect(s1.transcripts).toEqual([
          {
            type: "t3.named-transcript.user",
            item_id: "gate2-turn-1",
            transcript: "Check the plan.",
            confirmed: true,
          },
          {
            type: "t3.named-transcript.assistant",
            item_id: runId,
            transcript: "Grounded audio narration answer.",
            confirmed: true,
          },
        ]);
        // Heartbeat: a keepalive is answered without disturbing the session.
        s1.send({ type: "keepalive" });
        expect(await s1.next()).toMatchObject({ event: { type: "t3.keepalive" } });
        s1.send({ type: "stop" });
        await s1.closed;
        expect(deletedRooms).toEqual([createdRooms[0]]);

        // 2. Reuse after stop + abrupt WebSocket disconnect mid-turn interrupts run & deletes room.
        const run2Id = RunId.make("run-gate2-2");
        holds.set(run2Id, Promise.withResolvers<void>());
        const s2 = await startSession("gate2-s2-disconnect");
        const turn2 = job!.client
          .submitTurn({
            threadId: authorizedThread,
            text: "Held turn interrupted on disconnect",
            turnId: "gate2-turn-2",
          })
          .catch(() => undefined);
        expect(await s2.next()).toMatchObject({ event: { type: "t3.named-ack" } });
        s2.socket.close();
        await s2.closed;
        await turn2;
        await vi.waitFor(() => {
          expect(interruptedRunIds).toContain(run2Id);
          expect(deletedRooms).toEqual([createdRooms[0], createdRooms[1]]);
        });

        // 3. Reuse after disconnect + bounded idle timeout closes WS & deletes room automatically.
        const s3 = await startSession("gate2-s3-idle");
        await s3.closed;
        expect(deletedRooms).toEqual([createdRooms[0], createdRooms[1], createdRooms[2]]);

        // 4. Reuse after idle timeout + bounded absolute maxLifetimeMs interrupts active turn & deletes room.
        const run3Id = RunId.make("run-gate2-3");
        holds.set(run3Id, Promise.withResolvers<void>());
        const s4 = await startSession("gate2-s4-maxlife");
        const turn3 = job!.client
          .submitTurn({
            threadId: authorizedThread,
            text: "Active turn held past absolute session lifetime",
            turnId: "gate2-turn-3",
          })
          .catch(() => undefined);
        expect(await s4.next()).toMatchObject({ event: { type: "t3.named-ack" } });
        // Do NOT resolve hold: idle timer is paused during active turn, so maxLifetimeMs (320ms) ends it.
        await s4.closed;
        await turn3;
        expect(interruptedRunIds).toContain(run3Id);
        expect(deletedRooms).toEqual([
          createdRooms[0],
          createdRooms[1],
          createdRooms[2],
          createdRooms[3],
        ]);

        // 5. Final reuse after max-lifetime teardown succeeds cleanly and shuts down cleanly on stop.
        const s5 = await startSession("gate2-s5-reuse");
        s5.send({ type: "stop" });
        await s5.closed;
        expect(createdRooms).toHaveLength(5);
        expect(deletedRooms).toEqual(createdRooms);
        expect(bridge).not.toHaveBeenCalled();
        expect(mint).not.toHaveBeenCalled();
      });
    }).pipe(Effect.provide(NodeHttpServer.layerTest)),
);

function encodeMaskedClientTextFrame(payload: string): Uint8Array {
  const data = Buffer.from(payload, "utf8");
  const mask = NodeCrypto.randomBytes(4);
  const header =
    data.length < 126
      ? Buffer.from([0x81, 0x80 | data.length])
      : Buffer.from([0x81, 0xfe, (data.length >> 8) & 0xff, data.length & 0xff]);
  const masked = Buffer.allocUnsafe(data.length);
  for (let i = 0; i < data.length; i += 1) {
    masked[i] = data[i]! ^ mask[i % 4]!;
  }
  return Buffer.concat([header, mask, masked]);
}

function decodeFirstServerTextFrame(buffer: Buffer): VoiceRealtimeEvent | null {
  if (buffer.length < 2) return null;
  const second = buffer[1]!;
  let len = second & 0x7f;
  let offset = 2;
  if (len === 126) {
    if (buffer.length < 4) return null;
    len = buffer.readUInt16BE(2);
    offset = 4;
  } else if (len === 127) {
    if (buffer.length < 10) return null;
    len = Number(buffer.readBigUInt64BE(2));
    offset = 10;
  }
  if (buffer.length < offset + len) return null;
  return decode(buffer.subarray(offset, offset + len).toString("utf8"));
}

function upgradeAndStartNamedTalkOverRawSocket(input: {
  readonly port: number;
  readonly path: string;
  readonly headers: Record<string, string>;
  readonly startPayload: Record<string, unknown>;
}): Promise<{ readonly status: number; readonly readyEvent?: VoiceRealtimeEvent }> {
  return new Promise((resolve, reject) => {
    const req = NodeHttp.request({
      hostname: "127.0.0.1",
      port: input.port,
      path: input.path,
      method: "GET",
      headers: {
        Connection: "Upgrade",
        Upgrade: "websocket",
        "Sec-WebSocket-Version": "13",
        "Sec-WebSocket-Key": NodeCrypto.randomBytes(16).toString("base64"),
        ...input.headers,
      },
    });
    req.on("upgrade", (_res, socket, head) => {
      let chunks = Buffer.from(head);
      socket.on("data", (chunk: Buffer) => {
        chunks = Buffer.concat([chunks, chunk]);
        const event = decodeFirstServerTextFrame(chunks);
        if (event !== null) {
          socket.destroy();
          resolve({ status: 101, readyEvent: event });
        }
      });
      socket.on("error", reject);
      socket.write(encodeMaskedClientTextFrame(JSON.stringify(input.startPayload)));
    });
    req.on("response", (res) => {
      res.resume();
      resolve({ status: res.statusCode ?? 0 });
    });
    req.on("error", reject);
    req.end();
  });
}

it.live.each(["desktop", "standalone", "cluster"])(
  "%s admits verified T3 Connect owner Named Talk over active encrypted Cloudflare Tunnel with single-use DPoP-bound tickets, rejects invalid/replayed/spoofed requests before worker dispatch, and preserves desktop loopback",
  (target) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const directory = yield* fs.makeTempDirectoryScoped({
        directory: "/tmp",
        prefix: "t3-cloud-named-talk-",
      });
      const tunnelHostname = "env-mobile-owner.connect.t3.codes";
      const socketUrl = `https://${tunnelHostname}${VOICE_REALTIME_PATH}`;
      const durableSuperThread = ThreadId.make("cloud-named-talk-thread");
      const dispatched: Array<ThreadId> = [];
      let activeConnector: {
        readonly pid: number;
        readonly readyConnections: number | null;
        readonly hostname: string | null;
        readonly protocol: string | null;
      } | null = {
        pid: 4242,
        readyConnections: 4,
        hostname: tunnelHostname,
        protocol: "quic",
      };

      const managedRuntimeMock = Layer.mock(
        CloudManagedEndpointRuntime.CloudManagedEndpointRuntime,
      )({
        inspectConnector: Effect.sync(() => activeConnector),
      });

      const serverConfigLayer = Layer.effect(
        ServerConfig,
        Effect.gen(function* () {
          const base = yield* ServerConfig;
          return {
            ...base,
            mode: target !== "desktop" ? ("web" as const) : ("desktop" as const),
            host: "0.0.0.0",
            devUrl: target !== "desktop" ? undefined : new URL("http://127.0.0.1:5733"),
            desktopBootstrapToken: "desktop-bootstrap-secret-cloud-test",
            tailscaleServeEnabled: false,
          };
        }),
      ).pipe(Layer.provide(ServerConfig.layerTest(directory, { prefix: "t3-cloud-talk-cfg-" })));

      const baseStorageLayer = Layer.mergeAll(
        ServerSecretStore.layer,
        SqlitePersistence.layerCliConfig,
        ManagedPolicy.layer,
        layerIdentity,
        managedRuntimeMock,
      ).pipe(Layer.provideMerge(serverConfigLayer));

      const realAuthLayer = EnvironmentAuth.layer.pipe(Layer.provideMerge(baseStorageLayer));

      yield* Effect.gen(function* () {
        const auth = yield* EnvironmentAuth.EnvironmentAuth;
        const sessions = yield* SessionStore.SessionStore;
        const secretStore = yield* ServerSecretStore.ServerSecretStore;
        const identity = yield* ServerEnvironmentIdentity;
        const localEnvironmentId = yield* identity.getEnvironmentId;

        const envLayer = ConfigProvider.layer(
          ConfigProvider.fromEnv({
            env: {
              T3_DEV_NAMED_TALK_SOCKET_DIR: directory,
              T3_CLUSTER_VOICE_THREAD_ID: target === "cluster" ? durableSuperThread : "",
              T3_CLUSTER_VOICE_BIND_IP: target === "cluster" ? "10.0.0.7" : "",
              T3_STANDALONE_NAMED_TALK_ENVIRONMENT_ID:
                target !== "desktop" ? localEnvironmentId : "",
              T3_DEV_NAMED_TALK_WORKER_KEY: "a".repeat(64),
              T3_DEV_NAMED_TALK_SPEECH_MODE: "gemini-live",
            },
          }),
        );

        // Seed verified active CloudLink tunnel state on disk (matching what CloudLink persists).
        const runtimeConfigJson = JSON.stringify({
          providerKind: "cloudflare_tunnel",
          connectorToken: "test-connector-token",
          tunnelId: "tunnel-mobile-owner",
        });
        const confirmedOriginJson = JSON.stringify({
          config: {
            providerKind: "cloudflare_tunnel",
            connectorToken: "test-connector-token",
            tunnelId: "tunnel-mobile-owner",
          },
          origin: {
            localHttpHost: "127.0.0.1",
            localHttpPort: 3773,
          },
        });
        const encodeBytes = (s: string) => new TextEncoder().encode(s);
        yield* secretStore.set(CLOUD_LINKED_USER_ID, encodeBytes("user_owner_123"));
        yield* secretStore.set(CLOUD_ENDPOINT_RUNTIME_CONFIG, encodeBytes(runtimeConfigJson));
        yield* secretStore.set(CLOUD_ENDPOINT_CONFIRMED_ORIGIN, encodeBytes(confirmedOriginJson));

        const cloudModelSelection = {
          provider: "claudeAgent" as const,
          model: "claude-sonnet-4-6",
          instanceId: ProviderInstanceId.make("claudeAgent"),
        };

        const routes = voiceRealtimeRouteLayer.pipe(
          Layer.provide(
            Layer.mergeAll(
              envLayer,
              Layer.succeed(EnvironmentAuth.EnvironmentAuth, auth),
              Layer.succeed(ServerSecretStore.ServerSecretStore, secretStore),
              Layer.mock(ServerEnvironment)({
                getEnvironmentId: Effect.succeed(localEnvironmentId),
              }),
              managedRuntimeMock,
              serverConfigLayer,
              ServerSettings.layerTest({
                superbotThreadId: durableSuperThread,
                superbotThreadIdsByProject: { [projectId]: durableSuperThread },
                liveKitVoice: {
                  enabled: true,
                  projectUrl: "wss://cloud-owner-fixture.livekit.cloud",
                  apiKey: "fixture-livekit-key",
                  apiSecret: "fixture-livekit-secret",
                  geminiApiKey:
                    target === "cluster" ? "" : "AIzaSyCloudOwnerFixtureGeminiKey1234567890",
                },
              }),
              Layer.mock(SecretResolver.SecretResolver)({}),
              Layer.mock(ThreadManagement.ThreadManagementService)({
                getThreadShell: (id) =>
                  Effect.succeed(
                    id === durableSuperThread
                      ? ({
                          ...(shell(id) as object),
                          title: "Superbot",
                          modelSelection: cloudModelSelection,
                        } as never)
                      : null,
                  ),
              }),
              Layer.succeed(LiveKitVoiceBridgeOpener, () =>
                Promise.reject(new Error("Unexpected legacy bridge fallback")),
              ),
              Layer.succeed(NamedTalkOpener, async (input) => {
                if (target === "cluster") {
                  expect(input.sharedOwnerId).toBe("user_owner_123");
                  expect(input.clusterBind).toBe("10.0.0.7");
                  expect(input.geminiApiKey).toBe("");
                }
                dispatched.push(input.threadId);
                return {
                  stop: async () => undefined,
                  interrupt: () => undefined,
                  setVoice: () => undefined,
                  speechMode: "gemini-live" as const,
                  inputTrack: "voice-input",
                  outputTrack: "voice-output",
                  token: "lk-cloud-owner-token",
                };
              }),
              FetchHttpClient.layer,
            ),
          ),
        );

        const httpLayer = HttpRouter.serve(routes, {
          disableListenLog: true,
          disableLogger: true,
        }).pipe(Layer.provide(NodeHttpServer.layerTest));

        yield* Effect.gen(function* () {
          const server = yield* HttpServer.HttpServer;
          const port = (server.address as NetAddress.InetAddress).port;
          const ownerKey = makeDpopKey();
          const otherKey = makeDpopKey();
          const iat = Math.floor((yield* DateTime.now).epochMilliseconds / 1_000);
          const validCloudHeaders = {
            Host: tunnelHostname,
            "X-Forwarded-Proto": "https",
            "CF-Ray": "9b1234567890abcd-IAD",
            "CF-Connecting-IP": "198.51.100.77",
            "CF-Visitor": '{"scheme":"https"}',
          };

          const ownerIssued = yield* sessions.issue({
            subject: EnvironmentAuth.CLOUD_CONNECT_SUBJECT,
            scopes: AuthStandardClientScopes,
            method: "dpop-access-token",
            client: {
              label: "Jonathan iPhone via T3 Connect",
              ipAddress: "198.51.100.77",
              userAgent: "T3Mobile/1.0",
              deviceType: "mobile",
              os: "iOS",
              browser: "Expo",
            },
            proofKeyThumbprint: ownerKey.thumbprint,
          });
          const ownerSession = yield* sessions.verify(ownerIssued.token);

          // 1. Positive: matched T3 Connect owner over active Cloudflare Tunnel upgrades and dispatches.
          const ownerTicket1 = Redacted.value(
            (yield* auth.issueWebSocketTicket(ownerSession, { use: "voice-named-talk" })).ticket,
          );
          const ownerProof1 = ownerKey.sign({
            method: "GET",
            url: socketUrl,
            token: ownerTicket1,
            iat,
          });
          const ownerResult = yield* Effect.promise(() =>
            upgradeAndStartNamedTalkOverRawSocket({
              port,
              path: `${VOICE_REALTIME_PATH}?wsTicket=${encodeURIComponent(ownerTicket1)}&dpop=${encodeURIComponent(ownerProof1)}`,
              headers: validCloudHeaders,
              startPayload: {
                type: "start",
                threadId: durableSuperThread,
                attemptId: "attempt-cloud-owner-1",
                modelSelection: cloudModelSelection,
              },
            }),
          );
          expect(ownerResult.status).toBe(101);
          expect(ownerResult.readyEvent).toMatchObject({
            type: "room-ready",
            attemptId: "attempt-cloud-owner-1",
            namedAgent: true,
            namedSpeechMode: "gemini-live",
          });
          expect(dispatched).toEqual([durableSuperThread]);

          // 2. Negative: replaying the consumed voice-named-talk ticket (even with a brand-new DPoP proof)
          // fails with 401 before upgrade and before worker dispatch.
          const replayProof = ownerKey.sign({
            method: "GET",
            url: socketUrl,
            token: ownerTicket1,
            iat,
          });
          expect(
            yield* Effect.promise(() =>
              probeWebSocketUpgradeStatus({
                port,
                path: `${VOICE_REALTIME_PATH}?wsTicket=${encodeURIComponent(ownerTicket1)}&dpop=${encodeURIComponent(replayProof)}`,
                headers: validCloudHeaders,
              }),
            ),
          ).toBe(401);

          // 3. Negative: concurrent race of TWO distinct fresh DPoP proofs against ONE fresh ticket ->
          // strictly one 101 and one 401.
          const raceTicket = Redacted.value(
            (yield* auth.issueWebSocketTicket(ownerSession, { use: "voice-named-talk" })).ticket,
          );
          const raceProofA = ownerKey.sign({
            method: "GET",
            url: socketUrl,
            token: raceTicket,
            iat,
          });
          const raceProofB = ownerKey.sign({
            method: "GET",
            url: socketUrl,
            token: raceTicket,
            iat,
          });
          const raceStatuses = yield* Effect.promise(() =>
            Promise.all([
              probeWebSocketUpgradeStatus({
                port,
                path: `${VOICE_REALTIME_PATH}?wsTicket=${encodeURIComponent(raceTicket)}&dpop=${encodeURIComponent(raceProofA)}`,
                headers: validCloudHeaders,
              }),
              probeWebSocketUpgradeStatus({
                port,
                path: `${VOICE_REALTIME_PATH}?wsTicket=${encodeURIComponent(raceTicket)}&dpop=${encodeURIComponent(raceProofB)}`,
                headers: validCloudHeaders,
              }),
            ]),
          );
          expect([...raceStatuses].sort((a, b) => a - b)).toEqual([101, 401]);

          // 4. Negative: proof key binding mismatch fails with 401 before upgrade.
          const wrongKeyTicket = Redacted.value(
            (yield* auth.issueWebSocketTicket(ownerSession, { use: "voice-named-talk" })).ticket,
          );
          const wrongKeyProof = otherKey.sign({
            method: "GET",
            url: socketUrl,
            token: wrongKeyTicket,
            iat,
          });
          expect(
            yield* Effect.promise(() =>
              probeWebSocketUpgradeStatus({
                port,
                path: `${VOICE_REALTIME_PATH}?wsTicket=${encodeURIComponent(wrongKeyTicket)}&dpop=${encodeURIComponent(wrongKeyProof)}`,
                headers: validCloudHeaders,
              }),
            ),
          ).toBe(401);

          // 5. Negative: cross-environment ticket fails with 401 before upgrade.
          const wrongEnvTicket = (yield* sessions.issueWebSocketToken(ownerSession.sessionId, {
            ttl: EnvironmentAuth.NAMED_TALK_TICKET_TTL,
            audience: "voice-named-talk",
            proofKeyThumbprint: ownerKey.thumbprint,
            environmentId: EnvironmentId.make(`${localEnvironmentId}-other`),
            singleUse: true,
          })).token;
          const wrongEnvProof = ownerKey.sign({
            method: "GET",
            url: socketUrl,
            token: wrongEnvTicket,
            iat,
          });
          expect(
            yield* Effect.promise(() =>
              probeWebSocketUpgradeStatus({
                port,
                path: `${VOICE_REALTIME_PATH}?wsTicket=${encodeURIComponent(wrongEnvTicket)}&dpop=${encodeURIComponent(wrongEnvProof)}`,
                headers: validCloudHeaders,
              }),
            ),
          ).toBe(401);

          // 6. Negative: generic media ticket (without DPoP -> 403, with DPoP -> 401) fails before upgrade.
          const genericMediaTicket = Redacted.value(
            (yield* auth.issueWebSocketTicket(ownerSession, { use: "media" })).ticket,
          );
          expect(
            yield* Effect.promise(() =>
              probeWebSocketUpgradeStatus({
                port,
                path: `${VOICE_REALTIME_PATH}?wsTicket=${encodeURIComponent(genericMediaTicket)}`,
                headers: validCloudHeaders,
              }),
            ),
          ).toBe(403);
          const genericMediaProof = ownerKey.sign({
            method: "GET",
            url: socketUrl,
            token: genericMediaTicket,
            iat,
          });
          expect(
            yield* Effect.promise(() =>
              probeWebSocketUpgradeStatus({
                port,
                path: `${VOICE_REALTIME_PATH}?wsTicket=${encodeURIComponent(genericMediaTicket)}&dpop=${encodeURIComponent(genericMediaProof)}`,
                headers: validCloudHeaders,
              }),
            ),
          ).toBe(401);

          // 7. Negative: read-only owner session fails with 403 before upgrade.
          const readOnlyKey = makeDpopKey();
          const readOnlyIssued = yield* sessions.issue({
            subject: EnvironmentAuth.CLOUD_CONNECT_SUBJECT,
            scopes: [AuthOrchestrationReadScope],
            method: "dpop-access-token",
            client: {
              label: "Read-only iPhone",
              deviceType: "mobile",
            },
            proofKeyThumbprint: readOnlyKey.thumbprint,
          });
          const readOnlySession = yield* sessions.verify(readOnlyIssued.token);
          const readOnlyTicket = Redacted.value(
            (yield* auth.issueWebSocketTicket(readOnlySession, { use: "voice-named-talk" })).ticket,
          );
          const readOnlyProof = readOnlyKey.sign({
            method: "GET",
            url: socketUrl,
            token: readOnlyTicket,
            iat,
          });
          expect(
            yield* Effect.promise(() =>
              probeWebSocketUpgradeStatus({
                port,
                path: `${VOICE_REALTIME_PATH}?wsTicket=${encodeURIComponent(readOnlyTicket)}&dpop=${encodeURIComponent(readOnlyProof)}`,
                headers: validCloudHeaders,
              }),
            ),
          ).toBe(403);

          // 8. Negative: guest / paired one-time-token session fails before upgrade.
          const pairedGuest = yield* auth.issueSession({
            subject: "one-time-token",
            scopes: AuthStandardClientScopes,
            label: "Paired guest phone",
          });
          const guestTicket = Redacted.value(
            (yield* auth.issueWebSocketTicket(
              { sessionId: pairedGuest.sessionId },
              { use: "media" },
            )).ticket,
          );
          expect(
            yield* Effect.promise(() =>
              probeWebSocketUpgradeStatus({
                port,
                path: `${VOICE_REALTIME_PATH}?wsTicket=${encodeURIComponent(guestTicket)}`,
                headers: validCloudHeaders,
              }),
            ),
          ).toBe(403);

          // 9. Negative: untrusted forwarding / spoofed headers fail with 403 (or 401 on scheme mismatch)
          // even with a fresh valid voice-named-talk ticket + matching DPoP proof.
          const untrustedHeaderCases: Array<{
            readonly headers: Record<string, string>;
            readonly signUrl: string;
            readonly expectedStatus: number;
          }> = [
            {
              headers: { ...validCloudHeaders, "X-Forwarded-Proto": "http" },
              signUrl: `http://${tunnelHostname}${VOICE_REALTIME_PATH}`,
              expectedStatus: 403,
            },
            {
              headers: { ...validCloudHeaders, Host: "evil.connect.t3.codes" },
              signUrl: `https://evil.connect.t3.codes${VOICE_REALTIME_PATH}`,
              expectedStatus: 403,
            },
            {
              headers: { ...validCloudHeaders, "Tailscale-User-Login": "attacker@example.com" },
              signUrl: socketUrl,
              expectedStatus: 403,
            },
            {
              headers: {
                Host: tunnelHostname,
                "X-Forwarded-Proto": "https",
                "CF-Connecting-IP": "198.51.100.77",
              },
              signUrl: socketUrl,
              expectedStatus: 403,
            },
            {
              headers: { ...validCloudHeaders, Origin: "https://evil.example" },
              signUrl: socketUrl,
              expectedStatus: 403,
            },
          ];
          for (const testCase of untrustedHeaderCases) {
            const ticket = Redacted.value(
              (yield* auth.issueWebSocketTicket(ownerSession, { use: "voice-named-talk" })).ticket,
            );
            const proof = ownerKey.sign({
              method: "GET",
              url: testCase.signUrl,
              token: ticket,
              iat,
            });
            expect(
              yield* Effect.promise(() =>
                probeWebSocketUpgradeStatus({
                  port,
                  path: `${VOICE_REALTIME_PATH}?wsTicket=${encodeURIComponent(ticket)}&dpop=${encodeURIComponent(proof)}`,
                  headers: testCase.headers,
                }),
              ),
            ).toBe(testCase.expectedStatus);
          }

          // 10. Negative: inactive connector or revoked CloudLink fails with 403 even with valid headers & ticket.
          activeConnector = null;
          const noConnectorTicket = Redacted.value(
            (yield* auth.issueWebSocketTicket(ownerSession, { use: "voice-named-talk" })).ticket,
          );
          const noConnectorProof = ownerKey.sign({
            method: "GET",
            url: socketUrl,
            token: noConnectorTicket,
            iat,
          });
          expect(
            yield* Effect.promise(() =>
              probeWebSocketUpgradeStatus({
                port,
                path: `${VOICE_REALTIME_PATH}?wsTicket=${encodeURIComponent(noConnectorTicket)}&dpop=${encodeURIComponent(noConnectorProof)}`,
                headers: validCloudHeaders,
              }),
            ),
          ).toBe(403);

          // Restore connector, then revoke CloudLink -> still 403!
          activeConnector = {
            pid: 4242,
            readyConnections: 4,
            hostname: tunnelHostname,
            protocol: "quic",
          };
          yield* secretStore.set(CLOUD_LINK_REVOKED, encodeBytes("true"));
          const revokedLinkTicket = Redacted.value(
            (yield* auth.issueWebSocketTicket(ownerSession, { use: "voice-named-talk" })).ticket,
          );
          const revokedLinkProof = ownerKey.sign({
            method: "GET",
            url: socketUrl,
            token: revokedLinkTicket,
            iat,
          });
          expect(
            yield* Effect.promise(() =>
              probeWebSocketUpgradeStatus({
                port,
                path: `${VOICE_REALTIME_PATH}?wsTicket=${encodeURIComponent(revokedLinkTicket)}&dpop=${encodeURIComponent(revokedLinkProof)}`,
                headers: validCloudHeaders,
              }),
            ),
          ).toBe(403);
          yield* secretStore.remove(CLOUD_LINK_REVOKED);

          // 11. Negative: revoking the owner session immediately rejects even a fresh ticket with 401.
          const beforeRevokeTicket = Redacted.value(
            (yield* auth.issueWebSocketTicket(ownerSession, { use: "voice-named-talk" })).ticket,
          );
          const beforeRevokeProof = ownerKey.sign({
            method: "GET",
            url: socketUrl,
            token: beforeRevokeTicket,
            iat,
          });
          yield* auth.revokeSession(ownerSession.sessionId);
          expect(
            yield* Effect.promise(() =>
              probeWebSocketUpgradeStatus({
                port,
                path: `${VOICE_REALTIME_PATH}?wsTicket=${encodeURIComponent(beforeRevokeTicket)}&dpop=${encodeURIComponent(beforeRevokeProof)}`,
                headers: validCloudHeaders,
              }),
            ),
          ).toBe(401);

          if (target !== "desktop") {
            expect(dispatched).toEqual([durableSuperThread]);
            return;
          }
          // 12. Desktop loopback preservation: desktop-bootstrap with media ticket still succeeds (101)
          // and dispatches Named Talk cleanly alongside CloudLink support.
          const desktopExchanged = yield* auth.exchangeBootstrapCredentialForAccessToken(
            "desktop-bootstrap-secret-cloud-test",
            AuthStandardClientScopes,
            { label: "Desktop Electron", deviceType: "desktop" },
          );
          const desktopVerified = yield* sessions.verify(desktopExchanged.access_token);
          const desktopTicket = Redacted.value(
            (yield* auth.issueWebSocketTicket(
              { sessionId: desktopVerified.sessionId },
              { use: "media" },
            )).ticket,
          );
          const desktopResult = yield* Effect.promise(() =>
            upgradeAndStartNamedTalkOverRawSocket({
              port,
              path: `${VOICE_REALTIME_PATH}?wsTicket=${encodeURIComponent(desktopTicket)}`,
              headers: {
                Host: `127.0.0.1:${port}`,
                Origin: "http://127.0.0.1:5733",
              },
              startPayload: {
                type: "start",
                threadId: durableSuperThread,
                attemptId: "attempt-desktop-preserved-1",
                modelSelection: cloudModelSelection,
              },
            }),
          );
          expect(desktopResult.status).toBe(101);
          expect(desktopResult.readyEvent).toMatchObject({
            type: "room-ready",
            attemptId: "attempt-desktop-preserved-1",
            namedAgent: true,
            namedSpeechMode: "gemini-live",
          });

          // Confirm ONLY the two admitted sessions dispatched a LiveKit worker (zero rejected dispatches).
          expect(dispatched).toEqual([durableSuperThread, durableSuperThread]);
        }).pipe(Effect.provide(httpLayer));
      }).pipe(Effect.provide(realAuthLayer));
    }).pipe(
      Effect.provide(
        Layer.mergeAll(NodeHttpServer.layerTest, NodeServices.layer, NodePlatformCrypto.layer),
      ),
    ),
);

class VoicePairedAuthTestApi extends HttpApi.make("environment").add(
  EnvironmentHttpApi.groups.auth,
) {}

const postLoopbackJson = (input: {
  readonly port: number;
  readonly path: string;
  readonly headers: Record<string, string>;
}) =>
  new Promise<{ readonly status: number; readonly body: string }>((resolve, reject) => {
    const req = NodeHttp.request(
      {
        host: "127.0.0.1",
        port: input.port,
        method: "POST",
        path: input.path,
        headers: input.headers,
      },
      (res) => {
        const chunks: Array<Buffer> = [];
        res.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
        res.on("end", () =>
          resolve({
            status: res.statusCode ?? 0,
            body: Buffer.concat(chunks).toString("utf8"),
          }),
        );
      },
    );
    req.on("error", reject);
    req.end();
  });

it.live(
  "admits explicitly granted narrow-scope paired device end-to-end (POST ticket mint + GET /ws/voice-realtime upgrade) over attested HTTPS proxy while failing closed on replay, generic bearer, broad scopes, unattested forwarding, and revoked grants/sessions",
  () =>
    Effect.gen(function* () {
      const phoneKey = makeDpopKey();
      const attackerKey = makeDpopKey();
      const allowedHost = "paired-iphone-direct-e2e.trycloudflare.com";
      const attestationSecret = "paired-e2e-ingress-attestation-secret-abcdef0123456789";
      const attestationSha256 = NodeCrypto.createHash("sha256")
        .update(attestationSecret)
        .digest("hex");
      const mintPath = "/api/auth/websocket-ticket/voice-named-talk";
      const mintUrl = `https://${allowedHost}${mintPath}`;
      const upgradeUrl = `https://${allowedHost}${VOICE_REALTIME_PATH}`;
      const durableSuperThread = ThreadId.make("superbot-paired-e2e-thread");
      const dispatched: Array<ThreadId> = [];
      const pairedModelSelection = {
        provider: "claudeAgent" as const,
        model: "claude-sonnet-4-6",
        instanceId: ProviderInstanceId.make("claudeAgent"),
      };

      const baseConfig = Layer.effect(
        ServerConfig,
        Effect.gen(function* () {
          const config = yield* ServerConfig;
          return {
            ...config,
            mode: "desktop" as const,
            devUrl: new URL("http://127.0.0.1:5733"),
            host: "0.0.0.0",
            desktopBootstrapToken: "desktop-bootstrap-secret-paired-e2e",
            tailscaleServeEnabled: false,
          } satisfies ServerConfig["Service"];
        }),
      ).pipe(
        Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "t3-paired-talk-e2e-" })),
      );

      const sharedStorage = Layer.mergeAll(
        ManagedPolicy.layerTest(),
        SqlitePersistence.layerMemory,
        ServerSecretStore.layer,
        layerIdentity,
      ).pipe(
        Layer.provideMerge(baseConfig),
        Layer.provideMerge(NodeServices.layer),
        Layer.provideMerge(NodePlatformCrypto.layer),
      );
      const realAuthLayer = EnvironmentAuth.layer.pipe(Layer.provideMerge(sharedStorage));

      yield* Effect.gen(function* () {
        const auth = yield* EnvironmentAuth.EnvironmentAuth;
        const sessions = yield* SessionStore.SessionStore;
        const secretStore = yield* ServerSecretStore.ServerSecretStore;
        const config = yield* ServerConfig;
        const identity = yield* ServerEnvironmentIdentity;
        const environmentId = yield* identity.getEnvironmentId;

        const pairedNarrow = yield* sessions.issue({
          subject: PAIRED_NAMED_TALK_SUBJECT,
          scopes: [AuthOrchestrationReadScope, AuthOrchestrationOperateScope],
          method: "bearer-access-token",
          client: { label: "iPhone temporary remote route", deviceType: "mobile", os: "iOS" },
        });
        const pairedNoGrant = yield* sessions.issue({
          subject: PAIRED_NAMED_TALK_SUBJECT,
          scopes: [AuthOrchestrationReadScope, AuthOrchestrationOperateScope],
          method: "bearer-access-token",
          client: { label: "Ungranted paired bearer", deviceType: "mobile", os: "iOS" },
        });
        const pairedBroad = yield* sessions.issue({
          subject: PAIRED_NAMED_TALK_SUBJECT,
          scopes: AuthStandardClientScopes,
          method: "bearer-access-token",
          client: { label: "Broad paired scope", deviceType: "mobile", os: "iOS" },
        });

        const now = yield* DateTime.now;
        const expiresAt = DateTime.formatIso(DateTime.add(now, { hours: 1 }));
        const writeGrant = (
          sessionId: typeof pairedNarrow.sessionId,
          overrides: Record<string, unknown> = {},
        ) =>
          secretStore.set(
            devNamedTalkPairedGrantSecretKey(sessionId),
            new TextEncoder().encode(
              JSON.stringify({
                version: 1,
                environmentId,
                sessionId,
                proofKeyThumbprint: phoneKey.thumbprint,
                allowedHost,
                ingressMode: "attested-https-proxy",
                ingressAttestationSha256: attestationSha256,
                expiresAt,
                ...overrides,
              }),
            ),
          );

        yield* writeGrant(pairedNarrow.sessionId);
        yield* writeGrant(pairedBroad.sessionId);

        const runtimeLayer = Layer.mergeAll(
          Layer.succeed(EnvironmentAuth.EnvironmentAuth, auth),
          Layer.succeed(SessionStore.SessionStore, sessions),
          Layer.succeed(ServerSecretStore.ServerSecretStore, secretStore),
          Layer.succeed(ServerConfig, config),
          Layer.mock(ServerEnvironment)({
            getEnvironmentId: Effect.succeed(environmentId),
          }),
          ServerSettings.layerTest({
            superbotThreadId: durableSuperThread,
            liveKitVoice: {
              enabled: true,
              projectUrl: "wss://paired-e2e-fixture.livekit.cloud",
              apiKey: "livekit-test-key",
              apiSecret: "livekit-test-secret",
              geminiApiKey: "AIzaSyTestGeminiLiveKey0123456789abcdef",
            },
          }),
          Layer.mock(SecretResolver.SecretResolver)({}),
          Layer.mock(ThreadManagement.ThreadManagementService)({
            getThreadShell: (id) =>
              Effect.succeed(
                id === durableSuperThread
                  ? ({
                      ...(shell(id) as object),
                      title: "Superbot",
                      modelSelection: pairedModelSelection,
                    } as never)
                  : null,
              ),
          }),
          Layer.succeed(LiveKitVoiceBridgeOpener, () =>
            Promise.reject(new Error("Unexpected legacy bridge fallback")),
          ),
          Layer.succeed(NamedTalkOpener, async (input) => {
            dispatched.push(input.threadId);
            return {
              stop: async () => undefined,
              interrupt: () => undefined,
              setVoice: () => undefined,
              speechMode: "gemini-live" as const,
              inputTrack: "voice-input",
              outputTrack: "voice-output",
              token: "livekit-token-paired-e2e",
            };
          }),
          FetchHttpClient.layer,
          ConfigProvider.layer(
            ConfigProvider.fromEnv({
              env: {
                T3_DEV_NAMED_TALK_SOCKET_DIR: "/tmp/t3-paired-e2e-unused",
                T3_DEV_NAMED_TALK_WORKER_KEY: "0123456789abcdef0123456789abcdef",
                T3_DEV_NAMED_TALK_SPEECH_MODE: "gemini-live",
              },
            }),
          ),
          NodeServices.layer,
          NodePlatformCrypto.layer,
        );

        const httpLayer = HttpRouter.serve(
          Layer.mergeAll(
            HttpApiBuilder.layer(VoicePairedAuthTestApi).pipe(
              Layer.provide(AuthHttp.layer),
              Layer.provide(AuthHttp.layerAuthenticatedAuth),
            ),
            voiceRealtimeRouteLayer,
          ).pipe(Layer.provide(runtimeLayer)),
          { disableListenLog: true, disableLogger: true },
        ).pipe(
          Layer.provideMerge(NodeHttpServer.layerTest),
          Layer.provide(Layer.mergeAll(NodeServices.layer, NodePlatformCrypto.layer)),
        );

        yield* Effect.gen(function* () {
          const server = yield* HttpServer.HttpServer;
          const port = (server.address as NetAddress.InetAddress).port;
          const iat = Math.floor(now.epochMilliseconds / 1_000);
          const attestedIngressHeaders = {
            Host: allowedHost,
            "X-Forwarded-Proto": "https",
            "CF-Visitor": '{"scheme":"https"}',
            "CF-Ray": "9a1b2c3d4e5f6789-SJC",
            "CF-Connecting-IP": "198.51.100.42",
            [DEV_NAMED_TALK_INGRESS_ATTESTATION_HEADER]: attestationSecret,
          };

          const mintTicketFor = (
            token: string,
            key: ReturnType<typeof makeDpopKey>,
            headers: Record<string, string> = attestedIngressHeaders,
          ) =>
            Effect.promise(() =>
              postLoopbackJson({
                port,
                path: mintPath,
                headers: {
                  ...headers,
                  Authorization: `Bearer ${token}`,
                  DPoP: key.sign({ method: "POST", url: mintUrl, token, iat }),
                },
              }),
            );

          // 1. Positive E2E: mint voice-named-talk ticket via HTTP + upgrade GET /ws/voice-realtime -> 101 + room-ready.
          const minted1 = yield* mintTicketFor(pairedNarrow.token, phoneKey);
          expect(minted1.status).toBe(200);
          const ticket1 = (JSON.parse(minted1.body) as { ticket: string }).ticket;

          const upgradeProof1 = phoneKey.sign({
            method: "GET",
            url: upgradeUrl,
            token: ticket1,
            iat,
          });
          const e2eResult = yield* Effect.promise(() =>
            upgradeAndStartNamedTalkOverRawSocket({
              port,
              path: `${VOICE_REALTIME_PATH}?wsTicket=${encodeURIComponent(ticket1)}&dpop=${encodeURIComponent(upgradeProof1)}`,
              headers: attestedIngressHeaders,
              startPayload: {
                type: "start",
                threadId: durableSuperThread,
                attemptId: "attempt-paired-e2e-1",
                modelSelection: pairedModelSelection,
              },
            }),
          );
          expect(e2eResult.status).toBe(101);
          expect(e2eResult.readyEvent).toMatchObject({
            type: "room-ready",
            attemptId: "attempt-paired-e2e-1",
            namedAgent: true,
            namedSpeechMode: "gemini-live",
          });

          // 2. Negative: sequential replay of ticket1 with a fresh DPoP proof fails closed (401).
          const replayProof1 = phoneKey.sign({
            method: "GET",
            url: upgradeUrl,
            token: ticket1,
            iat,
          });
          expect(
            yield* Effect.promise(() =>
              probeWebSocketUpgradeStatus({
                port,
                path: `${VOICE_REALTIME_PATH}?wsTicket=${encodeURIComponent(ticket1)}&dpop=${encodeURIComponent(replayProof1)}`,
                headers: attestedIngressHeaders,
              }),
            ),
          ).toBe(401);

          // 3. Negative: concurrent race on a single-use ticket admits strictly one (101) and rejects the other (401).
          const mintedRace = yield* mintTicketFor(pairedNarrow.token, phoneKey);
          expect(mintedRace.status).toBe(200);
          const raceTicket = (JSON.parse(mintedRace.body) as { ticket: string }).ticket;
          const raceStatuses = yield* Effect.promise(() =>
            Promise.all([
              probeWebSocketUpgradeStatus({
                port,
                path: `${VOICE_REALTIME_PATH}?wsTicket=${encodeURIComponent(raceTicket)}&dpop=${encodeURIComponent(phoneKey.sign({ method: "GET", url: upgradeUrl, token: raceTicket, iat }))}`,
                headers: attestedIngressHeaders,
              }),
              probeWebSocketUpgradeStatus({
                port,
                path: `${VOICE_REALTIME_PATH}?wsTicket=${encodeURIComponent(raceTicket)}&dpop=${encodeURIComponent(phoneKey.sign({ method: "GET", url: upgradeUrl, token: raceTicket, iat }))}`,
                headers: attestedIngressHeaders,
              }),
            ]),
          );
          expect([...raceStatuses].sort((a, b) => a - b)).toEqual([101, 401]);

          // 4. Negative: wrong DPoP key on upgrade fails closed (401).
          const mintedWrongKey = yield* mintTicketFor(pairedNarrow.token, phoneKey);
          expect(mintedWrongKey.status).toBe(200);
          const wrongKeyTicket = (JSON.parse(mintedWrongKey.body) as { ticket: string }).ticket;
          expect(
            yield* Effect.promise(() =>
              probeWebSocketUpgradeStatus({
                port,
                path: `${VOICE_REALTIME_PATH}?wsTicket=${encodeURIComponent(wrongKeyTicket)}&dpop=${encodeURIComponent(attackerKey.sign({ method: "GET", url: upgradeUrl, token: wrongKeyTicket, iat }))}`,
                headers: attestedIngressHeaders,
              }),
            ),
          ).toBe(401);

          // 5. Negative: generic media ticket over the same attested HTTPS proxy fails closed (403).
          const genericMediaTicket = Redacted.value(
            (yield* auth.issueWebSocketTicket(
              { sessionId: pairedNarrow.sessionId },
              { use: "media" },
            )).ticket,
          );
          expect(
            yield* Effect.promise(() =>
              probeWebSocketUpgradeStatus({
                port,
                path: `${VOICE_REALTIME_PATH}?wsTicket=${encodeURIComponent(genericMediaTicket)}`,
                headers: attestedIngressHeaders,
              }),
            ),
          ).toBe(403);

          // 6. Negative: forwarding headers alone without ingress attestation fail closed on upgrade (403).
          const mintedUnattested = yield* mintTicketFor(pairedNarrow.token, phoneKey);
          expect(mintedUnattested.status).toBe(200);
          const unattestedTicket = (JSON.parse(mintedUnattested.body) as { ticket: string }).ticket;
          const headersWithoutAttestation = {
            Host: allowedHost,
            "X-Forwarded-Proto": "https",
            "CF-Visitor": '{"scheme":"https"}',
            "CF-Ray": "9a1b2c3d4e5f6789-SJC",
            "CF-Connecting-IP": "198.51.100.42",
          };
          expect(
            yield* Effect.promise(() =>
              probeWebSocketUpgradeStatus({
                port,
                path: `${VOICE_REALTIME_PATH}?wsTicket=${encodeURIComponent(unattestedTicket)}&dpop=${encodeURIComponent(phoneKey.sign({ method: "GET", url: upgradeUrl, token: unattestedTicket, iat }))}`,
                headers: headersWithoutAttestation,
              }),
            ),
          ).toBe(403);

          // 7. Negative: generic ungranted bearer & broad-scope paired session fail closed at mint (403).
          expect((yield* mintTicketFor(pairedNoGrant.token, phoneKey)).status).toBe(403);
          expect((yield* mintTicketFor(pairedBroad.token, phoneKey)).status).toBe(403);

          // 8. Negative: revoking the grant AFTER mint fails closed on upgrade (403).
          const mintedBeforeGrantRevoke = yield* mintTicketFor(pairedNarrow.token, phoneKey);
          expect(mintedBeforeGrantRevoke.status).toBe(200);
          const revokeGrantTicket = (JSON.parse(mintedBeforeGrantRevoke.body) as { ticket: string })
            .ticket;
          yield* writeGrant(pairedNarrow.sessionId, { revokedAt: DateTime.formatIso(now) });
          expect(
            yield* Effect.promise(() =>
              probeWebSocketUpgradeStatus({
                port,
                path: `${VOICE_REALTIME_PATH}?wsTicket=${encodeURIComponent(revokeGrantTicket)}&dpop=${encodeURIComponent(phoneKey.sign({ method: "GET", url: upgradeUrl, token: revokeGrantTicket, iat }))}`,
                headers: attestedIngressHeaders,
              }),
            ),
          ).toBe(403);

          // Restore grant and verify revoking the session AFTER mint fails closed on upgrade (401).
          yield* writeGrant(pairedNarrow.sessionId);
          const mintedBeforeSessionRevoke = yield* mintTicketFor(pairedNarrow.token, phoneKey);
          expect(mintedBeforeSessionRevoke.status).toBe(200);
          const revokeSessionTicket = (
            JSON.parse(mintedBeforeSessionRevoke.body) as { ticket: string }
          ).ticket;
          yield* sessions.revoke(pairedNarrow.sessionId);
          expect(
            yield* Effect.promise(() =>
              probeWebSocketUpgradeStatus({
                port,
                path: `${VOICE_REALTIME_PATH}?wsTicket=${encodeURIComponent(revokeSessionTicket)}&dpop=${encodeURIComponent(phoneKey.sign({ method: "GET", url: upgradeUrl, token: revokeSessionTicket, iat }))}`,
                headers: attestedIngressHeaders,
              }),
            ),
          ).toBe(401);

          // 9. Positive regression: existing desktop loopback Named Talk remains preserved unchanged.
          const desktopExchanged = yield* auth.exchangeBootstrapCredentialForAccessToken(
            "desktop-bootstrap-secret-paired-e2e",
            AuthStandardClientScopes,
            { label: "Desktop Electron", deviceType: "desktop" },
          );
          const desktopVerified = yield* sessions.verify(desktopExchanged.access_token);
          const desktopTicket = Redacted.value(
            (yield* auth.issueWebSocketTicket(
              { sessionId: desktopVerified.sessionId },
              { use: "media" },
            )).ticket,
          );
          const desktopResult = yield* Effect.promise(() =>
            upgradeAndStartNamedTalkOverRawSocket({
              port,
              path: `${VOICE_REALTIME_PATH}?wsTicket=${encodeURIComponent(desktopTicket)}`,
              headers: {
                Host: `127.0.0.1:${port}`,
                Origin: "http://127.0.0.1:5733",
              },
              startPayload: {
                type: "start",
                threadId: durableSuperThread,
                attemptId: "attempt-desktop-paired-e2e-preserved",
                modelSelection: pairedModelSelection,
              },
            }),
          );
          expect(desktopResult.status).toBe(101);
          expect(desktopResult.readyEvent).toMatchObject({
            type: "room-ready",
            attemptId: "attempt-desktop-paired-e2e-preserved",
            namedAgent: true,
            namedSpeechMode: "gemini-live",
          });

          // Only the paired E2E session and the preserved desktop session dispatched a worker (zero rejected dispatches).
          expect(dispatched).toEqual([durableSuperThread, durableSuperThread]);
        }).pipe(Effect.provide(httpLayer));
      }).pipe(Effect.provide(realAuthLayer));
    }).pipe(
      Effect.provide(
        Layer.mergeAll(NodeHttpServer.layerTest, NodeServices.layer, NodePlatformCrypto.layer),
      ),
    ),
);

it.live(
  "passes initial liveKitVoice.geminiVoice to Named Talk and applies live switches from both set-voice commands and ServerSettings updates",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const directory = yield* fs.makeTempDirectoryScoped({
        directory: "/tmp",
        prefix: "t3-voice-live-switch-",
      });
      yield* fs.chmod(directory, 0o700);
      const environmentId = EnvironmentId.make("env-named-voice-switch");
      const workerKey = "b".repeat(64);
      const geminiKey = `AIza${"8".repeat(35)}`;
      const model = {
        instanceId: ProviderInstanceId.make("antigravity"),
        model: "gemini-4-neon",
      };
      const settingsLayer = ServerSettings.layerTest({
        liveKitVoice: {
          enabled: true,
          projectUrl: "wss://cto-fixture.livekit.cloud",
          apiKey: "fixture-livekit-key",
          apiSecret: "fixture-livekit-secret",
          geminiApiKey: geminiKey,
          geminiVoice: "Puck",
        },
      });
      const baseServerSettings = yield* ServerSettings.ServerSettingsService.pipe(
        Effect.provide(settingsLayer),
      );
      const changesPubSub = yield* PubSub.unbounded<typeof DEFAULT_SERVER_SETTINGS>();
      const serverSettings: ServerSettings.ServerSettingsService["Service"] = {
        ...baseServerSettings,
        updateSettings: (patch) =>
          baseServerSettings
            .updateSettings(patch)
            .pipe(Effect.tap((next) => PubSub.publish(changesPubSub, next))),
        get streamChanges() {
          return Stream.fromPubSub(changesPubSub);
        },
        get subscribeChanges() {
          return PubSub.subscribe(changesPubSub).pipe(
            Effect.map((subscription) => Stream.fromSubscription(subscription)),
          );
        },
      };

      let workerJob: Awaited<ReturnType<typeof connectNamedTalkWorker>> | undefined;
      let nextVoiceChange = Promise.withResolvers<string | undefined>();

      const routes = voiceRealtimeRouteLayer.pipe(
        Layer.provide(
          Layer.mergeAll(
            Layer.effect(
              ServerConfig,
              Effect.map(ServerConfig, (config) => ({
                ...config,
                mode: "desktop" as const,
                host: "127.0.0.1",
                devUrl: new URL("http://127.0.0.1:5173"),
                tailscaleServeEnabled: false,
              })),
            ).pipe(Layer.provide(ServerConfig.layerTest(directory, directory))),
            Layer.mock(ServerEnvironment)({ getEnvironmentId: Effect.succeed(environmentId) }),
            Layer.mock(EnvironmentAuth.EnvironmentAuth)({
              authenticateWebSocketUpgrade: () =>
                Effect.succeed({
                  sessionId: AuthSessionId.make("named-voice-switch-session"),
                  subject: "fixture",
                  method: "browser-session-cookie",
                  scopes: AuthStandardClientScopes,
                }),
            }),
            Layer.mock(SecretResolver.SecretResolver)({}),
            Layer.succeed(ServerSettings.ServerSettingsService, serverSettings),
            Layer.succeed(
              HttpClient.HttpClient,
              HttpClient.make(() => Effect.die("Unexpected ElevenLabs call")),
            ),
            Layer.mock(ThreadManagement.ThreadManagementService)({
              getThreadShell: (id) =>
                Effect.succeed({ ...(shell(id) as object), modelSelection: model } as never),
            }),
            Layer.succeed(LiveKitVoiceBridgeOpener, () =>
              Promise.reject(new Error("Unexpected legacy bridge fallback")),
            ),
            Layer.succeed(
              NamedTalkOpener,
              makeNamedTalkOpener(() => ({
                dispatch: {
                  createDispatch: async (room, _name, options) => {
                    const metadata = JSON.parse(options?.metadata ?? "{}") as Record<
                      string,
                      unknown
                    >;
                    const job = await connectNamedTalkWorker(metadata, room, {
                      T3_DEV_NAMED_TALK_SOCKET_DIR: directory,
                      T3_DEV_NAMED_TALK_WORKER_KEY: workerKey,
                      T3_DEV_NAMED_TALK_ENVIRONMENT_ID: environmentId,
                    });
                    workerJob = job;
                    job.ready(
                      () => undefined,
                      () => undefined,
                      "gemini-live",
                      (voice) => {
                        nextVoiceChange.resolve(voice);
                      },
                    );
                    return { id: "voice-switch-dispatch" } as never;
                  },
                },
                rooms: { deleteRoom: async () => undefined },
              })),
            ),
            ConfigProvider.layer(
              ConfigProvider.fromEnv({
                env: {
                  T3_DEV_NAMED_TALK_SOCKET_DIR: directory,
                  T3_DEV_NAMED_TALK_WORKER_KEY: workerKey,
                  T3_DEV_NAMED_TALK_SPEECH_MODE: "gemini-live",
                },
              }),
            ),
          ),
        ),
      );

      yield* Layer.build(HttpRouter.serve(routes, { disableLogger: true, disableListenLog: true }));
      const { port } = (yield* HttpServer.HttpServer).address as NetAddress.InetAddress;
      const wsUrl = `ws://127.0.0.1:${port}${VOICE_REALTIME_PATH}`;

      const live = connection(wsUrl);
      yield* Effect.promise(() => live.opened);
      live.send({ type: "start", threadId: primary, attemptId: "attempt-voice-switch" });
      expect(yield* Effect.promise(() => live.next())).toMatchObject({
        type: "room-ready",
        namedAgent: true,
        namedSpeechMode: "gemini-live",
      });
      expect(yield* Effect.promise(() => live.next())).toMatchObject({ type: "target" });
      expect(yield* Effect.promise(() => live.next())).toMatchObject({ type: "provider-event" });
      expect(workerJob?.getGeminiVoice()).toBe("Puck");

      // 1. Live WebSocket set-voice command updates the worker immediately without reconnect.
      live.send({ type: "set-voice", voice: "Aoede" });
      expect(yield* Effect.promise(() => nextVoiceChange.promise)).toBe("Aoede");
      expect(workerJob?.getGeminiVoice()).toBe("Aoede");

      // 2. Updating ServerSettings.liveKitVoice.geminiVoice also propagates live via streamChanges.
      nextVoiceChange = Promise.withResolvers<string | undefined>();
      yield* serverSettings.updateSettings({ liveKitVoice: { geminiVoice: "Kore" } });
      expect(yield* Effect.promise(() => nextVoiceChange.promise)).toBe("Kore");
      expect(workerJob?.getGeminiVoice()).toBe("Kore");

      live.send({ type: "stop" });
      yield* Effect.promise(() => live.closed);
    }).pipe(Effect.provide(Layer.mergeAll(NodeHttpServer.layerTest, NodeServices.layer))),
);

it.live(
  "authorizes per-project Superbot threads, rejects regular task threads, and scopes supervised-worker isBusy checks to the active project",
  () =>
    Effect.gen(function* () {
      const projectAlpha = ProjectId.make("project-alpha-busy");
      const projectBeta = ProjectId.make("project-beta-busy");
      const primary = ThreadId.make("thread-superbot-busy-check");
      const regularTask = ThreadId.make("thread-regular-alpha");
      const environmentId = EnvironmentId.make("env-busy-check");
      const model = { provider: "codex" as const, model: "gpt-5.4-mini" };
      let alphaWorkerActiveRunId: RunId | null = RunId.make("run-worker-alpha-1");
      let betaWorkerActiveRunId: RunId | null = RunId.make("run-worker-beta-1");
      let capturedIsBusy: (() => Promise<boolean> | boolean) | undefined;

      const serverSettings = yield* ServerSettings.ServerSettingsService.pipe(
        Effect.provide(
          ServerSettings.ServerSettingsService.layerTest({
            superbotThreadIdsByProject: { [projectAlpha]: primary },
            liveKitVoice: {
              enabled: true,
              projectUrl: "wss://busy-check.livekit.cloud",
              apiKey: "livekit-test-key",
              apiSecret: "livekit-test-secret",
              geminiApiKey: "AIzaSyTestBusyCheckKey0123456789abcdef",
              geminiVoice: "Puck",
            },
          }),
        ),
      );
      const routes = voiceRealtimeRouteLayer.pipe(
        Layer.provide(
          Layer.mergeAll(
            Layer.effect(
              ServerConfig,
              Effect.map(ServerConfig, (config) => ({
                ...config,
                mode: "desktop" as const,
                host: "127.0.0.1",
                devUrl: new URL("http://127.0.0.1:5173"),
                tailscaleServeEnabled: false,
              })),
            ).pipe(Layer.provide(ServerConfig.layerTest("/tmp", "/tmp"))),
            Layer.mock(ServerEnvironment)({ getEnvironmentId: Effect.succeed(environmentId) }),
            Layer.mock(EnvironmentAuth.EnvironmentAuth)({
              authenticateWebSocketUpgrade: () =>
                Effect.succeed({
                  sessionId: AuthSessionId.make("named-busy-check-session"),
                  subject: "fixture",
                  method: "browser-session-cookie",
                  scopes: AuthStandardClientScopes,
                }),
            }),
            Layer.mock(SecretResolver.SecretResolver)({}),
            Layer.succeed(ServerSettings.ServerSettingsService, serverSettings),
            Layer.succeed(
              HttpClient.HttpClient,
              HttpClient.make(() => Effect.die("Unexpected ElevenLabs call")),
            ),
            Layer.mock(ThreadManagement.ThreadManagementService)({
              getThreadShell: (id) =>
                Effect.succeed({
                  ...(shell(id) as object),
                  projectId: projectAlpha,
                  modelSelection: model,
                } as never),
              getProjectThreadRecords: () =>
                Effect.succeed({ runs: [{ status: "completed" }] } as never),
              getShellSnapshot: () =>
                Effect.succeed({
                  schemaVersion: 1,
                  snapshotSequence: 1,
                  threads: [
                    {
                      id: ThreadId.make("worker-alpha-1"),
                      projectId: projectAlpha,
                      activeRunId: alphaWorkerActiveRunId,
                    },
                    {
                      id: ThreadId.make("worker-beta-1"),
                      projectId: projectBeta,
                      activeRunId: betaWorkerActiveRunId,
                    },
                  ],
                  archivedThreads: [],
                } as never),
            }),
            Layer.succeed(LiveKitVoiceBridgeOpener, () =>
              Promise.reject(new Error("Unexpected legacy bridge fallback")),
            ),
            Layer.succeed(NamedTalkOpener, async (input) => {
              capturedIsBusy = input.isBusy;
              return {
                stop: async () => undefined,
                interrupt: () => undefined,
                setVoice: () => undefined,
                speechMode: "gemini-live" as const,
                inputTrack: "voice-input",
                outputTrack: "voice-output",
                token: "livekit-token-busy-check",
              };
            }),
            ConfigProvider.layer(
              ConfigProvider.fromEnv({
                env: {
                  T3_DEV_NAMED_TALK_SOCKET_DIR: "/tmp/t3-busy-check-unused",
                  T3_DEV_NAMED_TALK_WORKER_KEY: "0123456789abcdef0123456789abcdef",
                  T3_DEV_NAMED_TALK_SPEECH_MODE: "gemini-live",
                },
              }),
            ),
          ),
        ),
      );

      yield* Layer.build(HttpRouter.serve(routes, { disableLogger: true, disableListenLog: true }));
      const { port } = (yield* HttpServer.HttpServer).address as NetAddress.InetAddress;
      const wsUrl = `ws://127.0.0.1:${port}${VOICE_REALTIME_PATH}`;

      const rejected = connection(wsUrl);
      yield* Effect.promise(() => rejected.opened);
      yield* Effect.ensuring(
        Effect.gen(function* () {
          rejected.send({
            type: "start",
            threadId: regularTask,
            attemptId: "attempt-regular-alpha",
          });
          expect(yield* Effect.promise(() => rejected.next())).toMatchObject({
            type: "error",
            stage: "thread-resolution",
            category: "thread-ineligible",
          });
        }),
        Effect.promise(async () => {
          rejected.socket.close();
          await rejected.closed;
        }),
      );

      const live = connection(wsUrl);
      yield* Effect.promise(() => live.opened);
      yield* Effect.ensuring(
        Effect.gen(function* () {
          live.send({ type: "start", threadId: primary, attemptId: "attempt-busy-check" });
          expect(yield* Effect.promise(() => live.next())).toMatchObject({
            type: "room-ready",
            namedAgent: true,
          });
          expect(capturedIsBusy).toBeDefined();
          expect(yield* Effect.promise(() => Promise.resolve(capturedIsBusy!()))).toBe(true);

          // Beta is still running, but Alpha's supervised workers finished -> Alpha Superbot is idle.
          alphaWorkerActiveRunId = null;
          expect(betaWorkerActiveRunId).not.toBeNull();
          expect(yield* Effect.promise(() => Promise.resolve(capturedIsBusy!()))).toBe(false);
        }),
        Effect.promise(async () => {
          live.send({ type: "stop" });
          await live.closed;
        }),
      );
    }).pipe(Effect.provide(Layer.mergeAll(NodeHttpServer.layerTest, NodeServices.layer))),
);
