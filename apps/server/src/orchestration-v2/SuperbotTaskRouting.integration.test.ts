import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { AuthOrchestrationOperateScope, AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import {
  CommandId,
  EnvironmentId,
  EventId,
  MessageId,
  NodeId,
  ProjectId,
  ProviderSessionId,
  ProviderThreadId,
  ProviderTurnId,
  RuntimeRequestId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import {
  VOICE_REALTIME_MESSAGE_ID_PREFIX,
  VOICE_UTTERANCE_PREFIX,
} from "@t3tools/contracts/voiceSession";
import { type ModelSelection } from "@t3tools/contracts/modelSelection";
import { type OrchestrationV2ProviderTurn } from "@t3tools/contracts/orchestrationV2";
import { withMessageSenderNote } from "@t3tools/contracts/orchestrationV2";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import * as SecretResolver from "@t3tools/secret-provider-core/server/SecretResolver";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../config.ts";
import * as CheckpointStore from "../checkpointing/CheckpointStore.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as GitWorkflow from "../git/GitWorkflowService.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ManagedProjectFolders from "../project/ManagedProjectFolders.ts";
import * as ProjectCloneTracker from "../project/ProjectCloneTracker.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ProjectSetupScriptRunner from "../project/ProjectSetupScriptRunner.ts";
import * as WorktreeSetupTracker from "../project/WorktreeSetupTracker.ts";
import * as DocumentText from "../provider/DocumentText.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as TerminalManager from "../terminal/Manager.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as VoiceSessionService from "../voice/VoiceSessionService.ts";
import { VoiceSpeechProvider } from "../voice/VoiceSpeechProvider.ts";
import * as VoiceWatch from "../voice/VoiceWatch.ts";
import * as TaskFolders from "../workspace/TaskFolders.ts";
import { CodexProviderCapabilities } from "./Adapters/CodexAdapterSupport.ts";
import * as CommandReceiptStore from "./CommandReceiptStore.ts";
import * as EventSink from "./EventSink.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as ProjectStore from "./ProjectStore.ts";
import * as ProviderAdapterRegistry from "./ProviderAdapterRegistry.ts";
import * as SuperbotDelegationRelay from "./SuperbotDelegationRelay.ts";
import {
  executeSuperbotTaskRoute,
  planSuperbotTaskRoute,
  type SuperbotTaskCandidate,
} from "./SuperbotTaskRouting.ts";
import * as ProviderReplayHarness from "../../testkit/ProviderReplayHarness.ts";
import * as ThreadLaunchService from "./ThreadLaunchService.ts";
import * as ThreadManagementService from "./ThreadManagementService.ts";
import * as ThreadMessageIntake from "./ThreadMessageIntake.ts";

const LOCAL_ENV = EnvironmentId.make("env:superbot-routing-local");
const OTHER_ENV = EnvironmentId.make("env:superbot-routing-remote");
const INSTANCE_ID = ProviderInstanceId.make("codex");
const DRIVER = ProviderDriverKind.make("codex");
const MODEL_SELECTION: ModelSelection = { instanceId: INSTANCE_ID, model: "gpt-5.4" };
const FULL_SCOPES = [AuthOrchestrationReadScope, AuthOrchestrationOperateScope] as const;

interface ControlledTurnHandle {
  readonly appThreadId: ThreadId;
  readonly runId: string;
  readonly text: string;
  readonly completeWith: (assistantText: string) => Effect.Effect<void>;
}

const makeControlledMultiThreadAdapter = (cwd: string) =>
  Effect.gen(function* () {
    const events = yield* Queue.unbounded<ProviderAdapter.ProviderAdapterEvent>();
    const startedQueue = yield* Queue.unbounded<ControlledTurnHandle>();
    const startedByThread = new Map<ThreadId, Array<string>>();

    const capabilities = {
      ...CodexProviderCapabilities,
      turns: {
        ...CodexProviderCapabilities.turns,
        supportsActiveSteering: false,
        supportsSteeringByInterruptRestart: false,
      },
    };

    const adapter: ProviderAdapter.ProviderAdapter["Service"] = {
      instanceId: INSTANCE_ID,
      driver: DRIVER,
      getCapabilities: () => Effect.succeed(capabilities),
      planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" }),
      openSession: (input) =>
        Effect.gen(function* () {
          const now = yield* DateTime.now;
          return {
            instanceId: INSTANCE_ID,
            driver: DRIVER,
            providerSessionId: input.providerSessionId,
            providerSession: {
              id: input.providerSessionId,
              driver: DRIVER,
              providerInstanceId: INSTANCE_ID,
              status: "ready",
              cwd,
              model: MODEL_SELECTION.model,
              capabilities,
              createdAt: now,
              updatedAt: now,
              lastError: null,
            },
            events: Stream.fromQueue(events),
            ensureThread: ({ threadId }) =>
              Effect.succeed({
                id: ProviderThreadId.make(`provider-thread:${threadId}`),
                driver: DRIVER,
                providerInstanceId: INSTANCE_ID,
                providerSessionId: input.providerSessionId,
                appThreadId: threadId,
                ownerNodeId: null,
                nativeThreadRef: {
                  driver: DRIVER,
                  nativeId: `native:${threadId}`,
                  strength: "strong",
                },
                nativeConversationHeadRef: null,
                status: "idle",
                firstRunOrdinal: null,
                lastRunOrdinal: null,
                handoffIds: [],
                forkedFrom: null,
                createdAt: now,
                updatedAt: now,
              }),
            resumeThread: ({ providerThread }) => Effect.succeed(providerThread),
            startTurn: (turn) =>
              Effect.gen(function* () {
                const startedAt = yield* DateTime.now;
                const turnId = ProviderTurnId.make(`provider-turn:${turn.attemptId}`);
                const providerTurn: OrchestrationV2ProviderTurn = {
                  id: turnId,
                  providerThreadId: turn.providerThread.id,
                  nodeId: turn.rootNodeId,
                  runAttemptId: turn.attemptId,
                  nativeTurnRef: {
                    driver: DRIVER,
                    nativeId: `native:${turn.attemptId}`,
                    strength: "strong",
                  },
                  ordinal: turn.providerTurnOrdinal,
                  status: "running",
                  startedAt,
                  completedAt: null,
                };
                const existing = startedByThread.get(turn.threadId) ?? [];
                existing.push(turn.message.text);
                startedByThread.set(turn.threadId, existing);
                yield* Queue.offer(events, {
                  type: "provider_turn.updated",
                  driver: DRIVER,
                  providerTurn,
                });
                const completeWith = (assistantText: string) =>
                  Effect.gen(function* () {
                    const completedAt = yield* DateTime.now;
                    yield* Queue.offer(events, {
                      type: "message.updated",
                      driver: DRIVER,
                      message: {
                        createdBy: "agent",
                        creationSource: "provider",
                        id: MessageId.make(`assistant:${turn.attemptId}`),
                        threadId: turn.threadId,
                        runId: turn.runId,
                        nodeId: turn.rootNodeId,
                        role: "assistant",
                        text: assistantText,
                        attachments: [],
                        streaming: false,
                        createdAt: completedAt,
                        updatedAt: completedAt,
                      },
                    });
                    yield* Queue.offer(events, {
                      type: "provider_turn.updated",
                      driver: DRIVER,
                      providerTurn: {
                        ...providerTurn,
                        status: "completed",
                        completedAt,
                      },
                    });
                    yield* Queue.offer(events, {
                      type: "turn.terminal",
                      driver: DRIVER,
                      providerThreadId: providerTurn.providerThreadId,
                      providerTurnId: providerTurn.id,
                      runOrdinal: turn.runOrdinal,
                      status: "completed",
                      failure: null,
                      threadDisposition: "reusable",
                    });
                  });

                yield* Queue.offer(startedQueue, {
                  appThreadId: turn.threadId,
                  runId: turn.runId,
                  text: turn.message.text,
                  completeWith,
                });
              }),
            compactThread: () => Effect.die("unused"),
            steerTurn: () => Effect.void,
            interruptTurn: () => Effect.void,
            respondToRuntimeRequest: () => Effect.void,
            readThreadSnapshot: () => Effect.die("unused"),
            rollbackThread: () => Effect.die("unused"),
            forkThread: () => Effect.die("unused"),
          };
        }),
    };

    const stashed: Array<ControlledTurnHandle> = [];
    const takeStartedFor = (threadId: ThreadId, maxAttempts = 200) =>
      Effect.gen(function* () {
        const existingIdx = stashed.findIndex((item) => item.appThreadId === threadId);
        if (existingIdx >= 0) {
          return stashed.splice(existingIdx, 1)[0]!;
        }
        for (let attempt = 0; attempt < maxAttempts; attempt++) {
          const next = yield* Queue.take(startedQueue).pipe(Effect.timeoutOption("5 seconds"));
          if (Option.isNone(next)) {
            return yield* Effect.die(`Timed out waiting for turn on ${threadId}`);
          }
          if (next.value.appThreadId === threadId) {
            return next.value;
          }
          stashed.push(next.value);
        }
        return yield* Effect.die(`Did not observe turn for ${threadId}`);
      });

    return {
      adapter,
      takeStartedFor,
      startedFor: (threadId: ThreadId) => [...(startedByThread.get(threadId) ?? [])],
    };
  });

const awaitThreadProjection = (
  orchestrator: Orchestrator.OrchestratorV2["Service"],
  threadId: ThreadId,
  predicate: (
    projection: Effect.Success<
      ReturnType<Orchestrator.OrchestratorV2["Service"]["getThreadProjection"]>
    >,
  ) => boolean,
  label: string,
) =>
  Effect.gen(function* () {
    const initial = yield* orchestrator.getThreadProjection(threadId);
    if (predicate(initial)) return initial;
    const matched = yield* orchestrator.streamDomainEvents.pipe(
      Stream.filter((event) => event.threadId === threadId),
      Stream.mapEffect(() => orchestrator.getThreadProjection(threadId)),
      Stream.filter(predicate),
      Stream.runHead,
      Effect.timeoutOption("5 seconds"),
    );
    if (Option.isNone(matched) || Option.isNone(matched.value)) {
      return yield* Effect.die(`Timed out waiting for projection condition: ${label}`);
    }
    return matched.value.value;
  });

describe("SuperbotTaskRouting policy unit checks", () => {
  const projectId = ProjectId.make("project:unit");
  const candidateA: SuperbotTaskCandidate = {
    threadId: ThreadId.make("thread:deploy-api"),
    projectId,
    title: "Deploy API gateway",
    status: "running",
    hasPendingApproval: false,
    hasPendingUserInput: false,
  };
  const candidateB: SuperbotTaskCandidate = {
    threadId: ThreadId.make("thread:billing-api"),
    projectId,
    title: "Audit API billing",
    status: "idle",
    hasPendingApproval: false,
    hasPendingUserInput: false,
  };

  it("ignores ambient chatter and secrets without creating tasks", () => {
    for (const chatter of ["uh huh", "hmm", "thanks", "Thanks Superbot.", "okay cool"]) {
      assert.deepStrictEqual(
        planSuperbotTaskRoute({
          rawText: `${VOICE_UTTERANCE_PREFIX}${chatter}`,
          localEnvironmentId: LOCAL_ENV,
          activeCandidates: [candidateA],
        }),
        { action: "ignore", reason: "ambient-chatter" },
      );
    }
    assert.deepStrictEqual(
      planSuperbotTaskRoute({
        rawText: `${VOICE_UTTERANCE_PREFIX}Use sk-proj-1234567890abcdefghijklmnop for auth`,
        localEnvironmentId: LOCAL_ENV,
        activeCandidates: [candidateA],
      }),
      { action: "ignore", reason: "secret-redacted" },
    );
  });

  it("refuses missing task scope instead of inventing scope", () => {
    const plan = planSuperbotTaskRoute({
      rawText: `${VOICE_UTTERANCE_PREFIX}handle it please`,
      localEnvironmentId: LOCAL_ENV,
      activeCandidates: [candidateA, candidateB],
    });
    assert.equal(plan.action, "clarify_scope");
  });

  it("creates a new concurrent task on uncertain/ambiguous match without disambiguation questions", () => {
    const plan = planSuperbotTaskRoute({
      rawText: `${VOICE_UTTERANCE_PREFIX}Check the API retry metrics`,
      localEnvironmentId: LOCAL_ENV,
      activeCandidates: [candidateA, candidateB],
    });
    assert.equal(plan.action, "create_new_task");
    if (plan.action === "create_new_task") {
      assert.equal(plan.scopedInstruction, "Check the API retry metrics");
    }
  });

  it("routes confident same-task follow-up to busy task in queue mode and idle task in immediate mode", () => {
    const busyFollowUp = planSuperbotTaskRoute({
      rawText: `${VOICE_UTTERANCE_PREFIX}In Deploy API gateway also verify /readyz`,
      localEnvironmentId: LOCAL_ENV,
      activeCandidates: [candidateA, candidateB],
    });
    assert.equal(busyFollowUp.action, "route_existing_task");
    if (busyFollowUp.action === "route_existing_task") {
      assert.equal(busyFollowUp.matchReason, "confident-followup");
      assert.equal(busyFollowUp.targetThreadId, candidateA.threadId);
      assert.equal(busyFollowUp.deliveryMode, "queue");
      assert.equal(busyFollowUp.scopedInstruction, "In Deploy API gateway also verify /readyz");
    }

    const idleFollowUp = planSuperbotTaskRoute({
      rawText: `${VOICE_UTTERANCE_PREFIX}In Audit API billing export the invoice summary`,
      localEnvironmentId: LOCAL_ENV,
      activeCandidates: [candidateA, candidateB],
    });
    assert.equal(idleFollowUp.action, "route_existing_task");
    if (idleFollowUp.action === "route_existing_task") {
      assert.equal(idleFollowUp.targetThreadId, candidateB.threadId);
      assert.equal(idleFollowUp.deliveryMode, "immediate");
    }
  });

  it("never reroutes a forbidden explicit target to a new task", () => {
    const plan = planSuperbotTaskRoute({
      rawText: `${VOICE_UTTERANCE_PREFIX}Verify staging metrics`,
      localEnvironmentId: LOCAL_ENV,
      explicitTarget: {
        environmentId: OTHER_ENV,
        threadId: ThreadId.make("thread:remote-secret"),
      },
      activeCandidates: [candidateA],
    });
    assert.equal(plan.action, "refuse_explicit_target");
    if (plan.action === "refuse_explicit_target") {
      assert.equal(plan.reason, "cross-environment");
    }
  });
});

describe("SuperbotTaskRouting shared server entry-point integration", () => {
  it.live(
    "runs independent B to completion while slow A is held, queues explicit & confident follow-ups FIFO onto A once, creates one new task on uncertain match without touching existing tasks, enforces guardrails, and keeps legacy voice_say strictly refused when superbotThreadId differs from voiceRouterThreadId",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const cwd = yield* fs.makeTempDirectoryScoped({ prefix: "t3-superbot-routing-int-" });
          const projectId = ProjectId.make("project:routing-mono");
          const superThreadId = ThreadId.make("thread:durable-superbot");
          const legacyVoiceRouterId = ThreadId.make("thread:legacy-voice-router");
          const archivedTaskId = ThreadId.make("thread:archived-task");
          const sideChatTaskId = ThreadId.make("thread:side-chat-task");
          const approvalTaskId = ThreadId.make("thread:needs-approval-task");

          const controlled = yield* makeControlledMultiThreadAdapter(cwd);
          const databaseLayer = SqlitePersistence.layerMemory;
          const settingsLayer = ServerSettings.ServerSettingsService.layerTest({
            superbotThreadId: superThreadId,
            voiceRouterThreadId: legacyVoiceRouterId,
            voiceAnnounceAllThreads: true,
            voiceWatchedThreadIds: [],
          }).pipe(Layer.orDie);
          const envLayer = Layer.mergeAll(
            Layer.succeed(ServerEnvironment.ServerEnvironmentIdentity, {
              getEnvironmentId: Effect.succeed(LOCAL_ENV),
            }),
            Layer.succeed(ServerEnvironment.ServerEnvironment, {
              getEnvironmentId: Effect.succeed(LOCAL_ENV),
              getDescriptor: Effect.die("unused"),
            }),
          );
          const projectRecord = {
            id: projectId,
            title: "monorepo",
            name: "monorepo",
            workspaceRoot: cwd,
            defaultModelSelection: MODEL_SELECTION,
            scripts: [],
            createdAt: "2026-01-01T00:00:00.000Z",
            updatedAt: "2026-01-01T00:00:00.000Z",
          };
          const projectStoreLayer = Layer.succeed(ProjectStore.ProjectStoreV2, {
            getShell: (id: ProjectId) =>
              Effect.succeed(
                id === projectId ? Option.some(projectRecord as never) : Option.none(),
              ),
          } as unknown as ProjectStore.ProjectStoreV2["Service"]);
          const projectServiceLayer = Layer.mock(ProjectService.ProjectService)({
            getById: (id: ProjectId) =>
              Effect.succeed(
                id === projectId ? Option.some(projectRecord as never) : Option.none(),
              ),
          });
          const adaptersLayer = ProviderAdapterRegistry.layerFromAdapters([controlled.adapter]);
          const receiptsLayer = CommandReceiptStore.layer.pipe(Layer.provide(databaseLayer));
          const projectionLayer = ProjectionStore.layer.pipe(Layer.provide(databaseLayer));
          const harnessLayer = ProviderReplayHarness.layerWithRegistry(
            { name: "superbot-task-routing" },
            adaptersLayer,
            { databaseLayer, runEffectWorker: true, serverSettingsLayer: settingsLayer },
          );
          const baseLayer = Layer.mergeAll(
            DocumentText.layer,
            IdAllocator.layer,
            ServerConfig.ServerConfig.layerTest(cwd, { prefix: "t3-superbot-routing-cfg-" }),
            databaseLayer,
            settingsLayer,
            envLayer,
            projectStoreLayer,
            projectServiceLayer,
            projectionLayer,
            receiptsLayer,
            harnessLayer,
            Layer.mock(GitVcsDriver.GitVcsDriver)({}),
            Layer.mock(GitWorkflow.GitWorkflowService)({
              currentBranch: () => Effect.succeed(null),
            }),
            WorktreeSetupTracker.layer,
            Layer.mock(ProjectCloneTracker.ProjectCloneTracker)({
              get: () => Effect.succeed(null),
            }),
            Layer.mock(TerminalManager.TerminalManager)({}),
            Layer.mock(ProjectSetupScriptRunner.ProjectSetupScriptRunner)({}),
            Layer.mock(ProviderRegistry.ProviderRegistry)({
              getProviders: Effect.succeed([]),
            }),
            Layer.mock(TextGeneration.TextGeneration)({}),
            Layer.mock(ManagedProjectFolders.ManagedProjectFolders)({
              namedProjectsRoot: cwd,
              folderForThread: () => Effect.succeedNone,
            }),
            Layer.mock(CheckpointStore.CheckpointStore)({}),
            Layer.mock(TaskFolders.TaskFolders)({}),
          ).pipe(Layer.provideMerge(NodeServices.layer), Layer.provideMerge(NodeCrypto.layer));
          const threadManagementLayer = ThreadManagementService.layer.pipe(
            Layer.provideMerge(baseLayer),
          );
          const threadLaunchLayer = ThreadLaunchService.layer.pipe(
            Layer.provideMerge(threadManagementLayer),
          );
          const relayLayer = SuperbotDelegationRelay.layer.pipe(
            Layer.provideMerge(threadLaunchLayer),
          );
          const voiceWatchLayer = VoiceWatch.layer.pipe(Layer.provideMerge(relayLayer));
          const voiceSessionLayer = VoiceSessionService.layer.pipe(
            Layer.provide(Layer.mock(VoiceSpeechProvider)({})),
            Layer.provide(Layer.mock(SecretResolver.SecretResolver)({})),
            Layer.provideMerge(voiceWatchLayer),
          );

          yield* Effect.gen(function* () {
            const orchestrator = yield* Orchestrator.OrchestratorV2;
            const settings = yield* ServerSettings.ServerSettingsService;
            const relay = yield* SuperbotDelegationRelay.SuperbotDelegationRelay;
            const voiceWatch = yield* VoiceWatch.VoiceWatch;
            const voiceSession = yield* VoiceSessionService.VoiceSessionService;
            const eventSink = yield* EventSink.EventSinkV2;
            const projections = yield* ProjectionStore.ProjectionStoreV2;

            yield* settings.updateSettings({
              superbotThreadId: superThreadId,
              voiceRouterThreadId: legacyVoiceRouterId,
              voiceAnnounceAllThreads: true,
              voiceWatchedThreadIds: [],
            });
            yield* relay.start();
            yield* voiceWatch.start();

            const createThread = (
              threadId: ThreadId,
              title: string,
              extra?: { readonly archived?: boolean; readonly sideChat?: boolean },
            ) =>
              Effect.gen(function* () {
                yield* orchestrator.dispatch({
                  type: "thread.create",
                  commandId: CommandId.make(`cmd:create:${threadId}`),
                  threadId,
                  projectId,
                  title,
                  modelSelection: MODEL_SELECTION,
                  runtimeMode: "full-access",
                  interactionMode: "default",
                  branch: null,
                  worktreePath: cwd,
                  createdBy: "user",
                  creationSource: "web",
                });
                if (extra?.archived) {
                  yield* orchestrator.dispatch({
                    type: "thread.archive",
                    commandId: CommandId.make(`cmd:archive:${threadId}`),
                    threadId,
                  });
                }
                if (extra?.sideChat) {
                  const existing = yield* projections.getThread(threadId);
                  yield* eventSink.write({
                    events: [
                      {
                        id: EventId.make(`event:sidechat:${threadId}`),
                        type: "thread.metadata-updated",
                        threadId,
                        occurredAt: yield* DateTime.now,
                        payload: {
                          ...existing,
                          lineage: { ...existing.lineage, sideChat: true },
                        },
                      },
                    ],
                  });
                }
              });

            yield* createThread(superThreadId, "Superbot");
            yield* createThread(legacyVoiceRouterId, "Legacy Voice Router");
            yield* createThread(archivedTaskId, "Archived release task", { archived: true });
            yield* createThread(sideChatTaskId, "Private side chat", { sideChat: true });
            yield* createThread(approvalTaskId, "Production deploy approval");

            // Attach a pending approval runtime request on approvalTaskId so we can verify no approval bypass.
            const approvalReqId = RuntimeRequestId.make("req:prod-approval-1");
            const approvalNow = yield* DateTime.now;
            yield* eventSink.write({
              events: [
                {
                  id: EventId.make("event:req:prod-approval-1"),
                  type: "runtime-request.updated",
                  threadId: approvalTaskId,
                  occurredAt: approvalNow,
                  payload: {
                    id: approvalReqId,
                    nodeId: NodeId.make(`node:${approvalTaskId}`),
                    providerTurnId: null,
                    nativeRequestRef: null,
                    kind: "command",
                    status: "pending",
                    responseCapability: {
                      type: "live",
                      providerSessionId: ProviderSessionId.make("session:prod-approval"),
                    },
                    createdAt: approvalNow,
                    resolvedAt: null,
                  },
                },
              ],
            });

            // 1. Desktop & iOS spoken Realtime turn on durable Superbot receives Gemini Live no-voice_say routing brief,
            //    while legacy voice_say STILL strictly refuses superbotThreadId because voiceRouterThreadId is a different thread!
            yield* ThreadMessageIntake.dispatchCommand(
              {
                type: "message.dispatch",
                commandId: CommandId.make("cmd:super-realtime-desktop"),
                threadId: superThreadId,
                messageId: MessageId.make(`${VOICE_REALTIME_MESSAGE_ID_PREFIX}desktop-1`),
                text: `${VOICE_UTTERANCE_PREFIX}Start Deploy API health check`,
                attachments: [],
                dispatchMode: { type: "start_immediately" },
                createdBy: "user",
                creationSource: "web",
              },
              { managesProviders: false, callerScopes: FULL_SCOPES },
            );
            const superDesktopTurn = yield* controlled.takeStartedFor(superThreadId);
            assert.include(superDesktopTurn.text, "Do NOT call `voice_say`");
            assert.include(superDesktopTurn.text, "Gemini Live");
            assert.include(
              superDesktopTurn.text,
              "do not ask merely to disambiguate a task target",
            );
            yield* superDesktopTurn.completeWith("I started the Deploy API health check task.");

            // Confirm legacy voice_say refuses superbotThreadId (no permissions widening, no ElevenLabs fallback).
            const sayRefusal = yield* Effect.flip(
              voiceSession.say(superThreadId, { text: "Hello from superbot." }),
            );
            assert.equal(sayRefusal.reason, "not-voice-thread");

            // Equivalent iOS (creationSource: "mobile") spoken turn on the exact same durable Superbot thread.
            yield* ThreadMessageIntake.dispatchCommand(
              {
                type: "message.dispatch",
                commandId: CommandId.make("cmd:super-realtime-ios"),
                threadId: superThreadId,
                messageId: MessageId.make(`${VOICE_REALTIME_MESSAGE_ID_PREFIX}ios-1`),
                text: `${VOICE_UTTERANCE_PREFIX}Confirm parity from iPhone`,
                attachments: [],
                dispatchMode: { type: "queue_after_active" },
                createdBy: "user",
                creationSource: "mobile",
              },
              { managesProviders: false, callerScopes: FULL_SCOPES },
            );
            const superIosTurn = yield* controlled.takeStartedFor(superThreadId);
            assert.include(superIosTurn.text, "Do NOT call `voice_say`");
            assert.include(superIosTurn.text, "Gemini Live");
            yield* superIosTurn.completeWith("iPhone parity confirmed.");

            // 2. Launch slow Task A via the shared routing entry point and HOLD Task A running.
            const routeA = yield* executeSuperbotTaskRoute({
              superbotThreadId: superThreadId,
              clientRequestId: "req-slow-a",
              rawText: `${VOICE_UTTERANCE_PREFIX}Deploy API gateway health check`,
              callerScopes: FULL_SCOPES,
            });
            assert.equal(routeA.action, "create_new_task");
            if (routeA.action !== "create_new_task") return;
            const taskAId = routeA.threadId;
            const expectedTaskText = (text: string) =>
              withMessageSenderNote(
                { createdBy: "agent", creationSource: "mcp", senderThreadId: superThreadId },
                text,
              );
            const taskATurn1 = yield* controlled.takeStartedFor(taskAId);
            assert.equal(taskATurn1.text, expectedTaskText("Deploy API gateway health check"));
            assert.notInclude(taskATurn1.text, VOICE_UTTERANCE_PREFIX);

            // 3. While slow Task A is STILL RUNNING, dispatch harmless independent Task B:
            //    Task B MUST start promptly, run concurrently, and COMPLETE while slow A is still held!
            const routeB = yield* executeSuperbotTaskRoute({
              superbotThreadId: superThreadId,
              clientRequestId: "req-indep-b",
              rawText: `${VOICE_UTTERANCE_PREFIX}In a separate task, audit the release changelog`,
              callerScopes: FULL_SCOPES,
            });
            assert.equal(routeB.action, "create_new_task");
            if (routeB.action !== "create_new_task") return;
            assert.equal(routeB.plan.reason, "independent");
            const taskBId = routeB.threadId;
            assert.notEqual(taskBId, taskAId);

            const taskBTurn = yield* controlled.takeStartedFor(taskBId);
            assert.equal(
              taskBTurn.text,
              withMessageSenderNote(
                { createdBy: "agent", creationSource: "mcp", senderThreadId: superThreadId },
                "In a separate task, audit the release changelog",
              ),
            );
            yield* taskBTurn.completeWith("Release changelog audited: 4 entries verified.");

            // Wait for Task B completion AND its SuperbotDelegationRelay return while Task A is STILL running!
            const superWakeB = yield* controlled.takeStartedFor(superThreadId);
            assert.include(superWakeB.text, "Release changelog audited: 4 entries verified.");
            yield* superWakeB.completeWith(
              "Release changelog audit is done with 4 entries verified.",
            );

            const taskAWhileBFinished = yield* orchestrator.getThreadProjection(taskAId);
            assert.equal(taskAWhileBFinished.runs[0]?.status, "running");

            // Confirm VoiceWatch did NOT duplicate Task B's completion or Superbot's own turns to legacyVoiceRouterId!
            const legacyProjAfterB = yield* orchestrator.getThreadProjection(legacyVoiceRouterId);
            assert.isFalse(
              legacyProjAfterB.messages.some(
                (message) =>
                  message.text.includes(taskBId) ||
                  message.text.includes("Release changelog") ||
                  message.text.includes(superThreadId),
              ),
            );

            // 4. Explicit follow-up to busy Task A queues FIFO onto Task A ONCE (including idempotent retry!).
            const explicitFollowUp1 = yield* executeSuperbotTaskRoute({
              superbotThreadId: superThreadId,
              clientRequestId: "req-followup-a-1",
              rawText: `${VOICE_UTTERANCE_PREFIX}Also verify the /metrics endpoint`,
              callerScopes: FULL_SCOPES,
              explicitTarget: { environmentId: LOCAL_ENV, threadId: taskAId },
            });
            assert.equal(explicitFollowUp1.action, "route_existing_task");
            if (explicitFollowUp1.action !== "route_existing_task") return;
            assert.equal(explicitFollowUp1.plan.deliveryMode, "queue");
            assert.equal(explicitFollowUp1.threadId, taskAId);
            assert.equal(explicitFollowUp1.delivery, "queued");

            // Retry with same clientRequestId -> idempotent, does NOT double-queue!
            const explicitFollowUp1Retry = yield* executeSuperbotTaskRoute({
              superbotThreadId: superThreadId,
              clientRequestId: "req-followup-a-1",
              rawText: `${VOICE_UTTERANCE_PREFIX}Also verify the /metrics endpoint`,
              callerScopes: FULL_SCOPES,
              explicitTarget: { environmentId: LOCAL_ENV, threadId: taskAId },
            });
            assert.equal(explicitFollowUp1Retry.action, "route_existing_task");
            if (explicitFollowUp1Retry.action === "route_existing_task") {
              assert.equal(explicitFollowUp1Retry.runId, explicitFollowUp1.runId);
            }

            // Confident same-task follow-up (no explicitTarget) also stays in busy Task A and queues FIFO!
            const confidentFollowUp = yield* executeSuperbotTaskRoute({
              superbotThreadId: superThreadId,
              clientRequestId: "req-followup-a-2",
              rawText: `${VOICE_UTTERANCE_PREFIX}For Deploy API gateway health check, record p99 latency too`,
              callerScopes: FULL_SCOPES,
            });
            assert.equal(confidentFollowUp.action, "route_existing_task");
            if (confidentFollowUp.action !== "route_existing_task") return;
            assert.equal(confidentFollowUp.plan.matchReason, "confident-followup");
            assert.equal(confidentFollowUp.threadId, taskAId);
            assert.equal(confidentFollowUp.delivery, "queued");

            const taskAProjQueued = yield* orchestrator.getThreadProjection(taskAId);
            assert.equal(taskAProjQueued.runs.filter((r) => r.status === "queued").length, 2);

            // 5. Uncertain match creates ONE new concurrent task without modifying Task A or Task B!
            const taskAMsgCountBeforeC = taskAProjQueued.messages.length;
            const taskBMsgCountBeforeC = (yield* orchestrator.getThreadProjection(taskBId)).messages
              .length;
            const routeC = yield* executeSuperbotTaskRoute({
              superbotThreadId: superThreadId,
              clientRequestId: "req-uncertain-c",
              rawText: `${VOICE_UTTERANCE_PREFIX}Verify the database backup checksum script`,
              callerScopes: FULL_SCOPES,
            });
            assert.equal(routeC.action, "create_new_task");
            if (routeC.action !== "create_new_task") return;
            const taskCId = routeC.threadId;
            assert.notEqual(taskCId, taskAId);
            assert.notEqual(taskCId, taskBId);

            // Retry uncertain match with same clientRequestId -> still ONE new task!
            const routeCRetry = yield* executeSuperbotTaskRoute({
              superbotThreadId: superThreadId,
              clientRequestId: "req-uncertain-c",
              rawText: `${VOICE_UTTERANCE_PREFIX}Verify the database backup checksum script`,
              callerScopes: FULL_SCOPES,
            });
            assert.equal(routeCRetry.action, "create_new_task");
            if (routeCRetry.action === "create_new_task") {
              assert.equal(routeCRetry.threadId, taskCId);
              assert.equal(routeCRetry.resumed, true);
            }

            const taskCTurn = yield* controlled.takeStartedFor(taskCId);
            assert.equal(
              taskCTurn.text,
              withMessageSenderNote(
                { createdBy: "agent", creationSource: "mcp", senderThreadId: superThreadId },
                "Verify the database backup checksum script",
              ),
            );
            yield* taskCTurn.completeWith("Database backup checksums passed.");
            const superWakeC = yield* controlled.takeStartedFor(superThreadId);
            yield* superWakeC.completeWith("Database backup checksums passed.");

            // Task A and Task B were NOT modified by uncertain match C!
            assert.equal(
              (yield* orchestrator.getThreadProjection(taskAId)).messages.length,
              taskAMsgCountBeforeC,
            );
            assert.equal(
              (yield* orchestrator.getThreadProjection(taskBId)).messages.length,
              taskBMsgCountBeforeC,
            );

            // 6. Guardrail negatives: ambient chatter, missing scope, forbidden explicit targets, pending approvals!
            const threadCountBeforeNegatives =
              (yield* (yield* ThreadManagementService.ThreadManagementService).getShellSnapshot())
                .threads.length;

            const ambient = yield* executeSuperbotTaskRoute({
              superbotThreadId: superThreadId,
              clientRequestId: "req-ambient",
              rawText: `${VOICE_UTTERANCE_PREFIX}uh huh`,
              callerScopes: FULL_SCOPES,
            });
            assert.deepStrictEqual(ambient.plan, { action: "ignore", reason: "ambient-chatter" });

            const missingScope = yield* executeSuperbotTaskRoute({
              superbotThreadId: superThreadId,
              clientRequestId: "req-no-scope",
              rawText: `${VOICE_UTTERANCE_PREFIX}go ahead and handle it`,
              callerScopes: FULL_SCOPES,
            });
            assert.equal(missingScope.plan.action, "clarify_scope");

            const archivedRefusal = yield* executeSuperbotTaskRoute({
              superbotThreadId: superThreadId,
              clientRequestId: "req-archived-explicit",
              rawText: `${VOICE_UTTERANCE_PREFIX}Run release smoke tests`,
              callerScopes: FULL_SCOPES,
              explicitTarget: { environmentId: LOCAL_ENV, threadId: archivedTaskId },
            });
            assert.equal(archivedRefusal.plan.action, "refuse_explicit_target");
            if (archivedRefusal.plan.action === "refuse_explicit_target") {
              assert.equal(archivedRefusal.plan.reason, "archived");
            }

            const sideChatRefusal = yield* executeSuperbotTaskRoute({
              superbotThreadId: superThreadId,
              clientRequestId: "req-sidechat-explicit",
              rawText: `${VOICE_UTTERANCE_PREFIX}Run release smoke tests`,
              callerScopes: FULL_SCOPES,
              explicitTarget: { environmentId: LOCAL_ENV, threadId: sideChatTaskId },
            });
            assert.equal(sideChatRefusal.plan.action, "refuse_explicit_target");
            if (sideChatRefusal.plan.action === "refuse_explicit_target") {
              assert.equal(sideChatRefusal.plan.reason, "ineligible");
            }

            const crossEnvRefusal = yield* executeSuperbotTaskRoute({
              superbotThreadId: superThreadId,
              clientRequestId: "req-crossenv-explicit",
              rawText: `${VOICE_UTTERANCE_PREFIX}Run release smoke tests`,
              callerScopes: FULL_SCOPES,
              explicitTarget: { environmentId: OTHER_ENV, threadId: taskAId },
            });
            assert.equal(crossEnvRefusal.plan.action, "refuse_explicit_target");
            if (crossEnvRefusal.plan.action === "refuse_explicit_target") {
              assert.equal(crossEnvRefusal.plan.reason, "cross-environment");
            }

            const unauthExplicit = yield* executeSuperbotTaskRoute({
              superbotThreadId: superThreadId,
              clientRequestId: "req-unauth-explicit",
              rawText: `${VOICE_UTTERANCE_PREFIX}Run release smoke tests`,
              callerScopes: [AuthOrchestrationReadScope],
              explicitTarget: { environmentId: LOCAL_ENV, threadId: taskAId },
            });
            assert.equal(unauthExplicit.plan.action, "refuse_explicit_target");
            if (unauthExplicit.plan.action === "refuse_explicit_target") {
              assert.equal(unauthExplicit.plan.reason, "unauthorized");
            }

            // Pending approval on explicit target is surfaced and NEVER auto-approved/bypassed.
            const approvalTarget = yield* executeSuperbotTaskRoute({
              superbotThreadId: superThreadId,
              clientRequestId: "req-approval-target",
              rawText: `${VOICE_UTTERANCE_PREFIX}Check deploy status after approval`,
              callerScopes: FULL_SCOPES,
              explicitTarget: { environmentId: LOCAL_ENV, threadId: approvalTaskId },
            });
            assert.equal(approvalTarget.plan.action, "route_existing_task");
            if (approvalTarget.plan.action === "route_existing_task") {
              assert.equal(approvalTarget.plan.requiresApprovalNotice, true);
            }
            const approvalTurn = yield* controlled.takeStartedFor(approvalTaskId);
            yield* approvalTurn.completeWith("Waiting on human approval.");
            const superWakeApproval = yield* controlled.takeStartedFor(superThreadId);
            yield* superWakeApproval.completeWith(
              "Production deploy is still waiting on approval.",
            );
            const pendingAfter = yield* projections.getRuntimeRequest(
              approvalTaskId,
              approvalReqId,
            );
            assert.equal(pendingAfter?.status, "pending");

            // Zero new threads were created by ambient/missing-scope/forbidden-explicit negatives!
            const threadCountAfterNegatives =
              (yield* (yield* ThreadManagementService.ThreadManagementService).getShellSnapshot())
                .threads.length;
            assert.equal(threadCountAfterNegatives, threadCountBeforeNegatives);

            // 7. Release slow Task A -> queued follow-ups auto-dispatch in strict FIFO order!
            yield* taskATurn1.completeWith("Staging /healthz passed.");
            const taskATurn2 = yield* controlled.takeStartedFor(taskAId);
            assert.equal(
              taskATurn2.text,
              withMessageSenderNote(
                { createdBy: "agent", creationSource: "mcp", senderThreadId: superThreadId },
                "Also verify the /metrics endpoint",
              ),
            );
            yield* taskATurn2.completeWith("Staging /metrics returned 200 OK.");

            const taskATurn3 = yield* controlled.takeStartedFor(taskAId);
            assert.equal(
              taskATurn3.text,
              withMessageSenderNote(
                { createdBy: "agent", creationSource: "mcp", senderThreadId: superThreadId },
                "For Deploy API gateway health check, record p99 latency too",
              ),
            );
            yield* taskATurn3.completeWith("Recorded p99 latency at 42ms.");

            // Drain Task A relay wakes on Superbot cleanly.
            for (let i = 0; i < 3; i++) {
              const wake = yield* controlled.takeStartedFor(superThreadId);
              yield* wake.completeWith(`Reported Task A update ${i + 1}.`);
            }

            yield* awaitThreadProjection(
              orchestrator,
              taskAId,
              (p) => p.runs.length === 3 && p.runs.every((run) => run.status === "completed"),
              "all 3 Task A runs completed in FIFO order",
            );

            // Confirm strict FIFO prompt ordering and zero raw `[voice]` prefix leakage into Task A.
            assert.deepStrictEqual(controlled.startedFor(taskAId), [
              withMessageSenderNote(
                { createdBy: "agent", creationSource: "mcp", senderThreadId: superThreadId },
                "Deploy API gateway health check",
              ),
              withMessageSenderNote(
                { createdBy: "agent", creationSource: "mcp", senderThreadId: superThreadId },
                "Also verify the /metrics endpoint",
              ),
              withMessageSenderNote(
                { createdBy: "agent", creationSource: "mcp", senderThreadId: superThreadId },
                "For Deploy API gateway health check, record p99 latency too",
              ),
            ]);
          }).pipe(Effect.provide(voiceSessionLayer));
        }).pipe(Effect.provide(NodeServices.layer)),
      ),
  );
});
