import { assert, it } from "@effect/vitest";
import { AuthOrchestrationOperateScope, AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import {
  CommandId,
  EnvironmentId,
  MessageId,
  ProjectId,
  ProviderThreadId,
  ProviderTurnId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import {
  type OrchestrationV2ProviderCapabilities,
  type OrchestrationV2ProviderTurn,
} from "@t3tools/contracts/orchestrationV2";
import * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import { superbotTaskContextRecord } from "@t3tools/shared/composerContextReferences";
import { resolveSuperbotConversationThreadId } from "@t3tools/shared/superbotTaskPicker";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as ServerConfig from "../config.ts";
import { ServerEnvironment } from "../environment/ServerEnvironment.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as DocumentText from "../provider/DocumentText.ts";
import * as ServerSettings from "../serverSettings.ts";
import { CodexProviderCapabilities } from "./Adapters/CodexAdapterSupport.ts";
import * as CommandReceiptStore from "./CommandReceiptStore.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as ProjectStore from "./ProjectStore.ts";
import * as ProviderAdapterRegistry from "./ProviderAdapterRegistry.ts";
import * as ProviderReplayHarness from "../../testkit/ProviderReplayHarness.ts";
import * as ThreadManagementService from "./ThreadManagementService.ts";
import * as ThreadMessageIntake from "./ThreadMessageIntake.ts";

const LOCAL_ENV = EnvironmentId.make("env:superbot-integrated-local");
const driver = ProviderDriverKind.make("codex");
const instanceId = ProviderInstanceId.make("codex");
const modelSelection = { instanceId, model: "test-model" };

interface StartedSyntheticTurn {
  readonly turnId: ProviderTurnId;
  readonly text: string;
  readonly completeWithReply: (replyText: string) => Effect.Effect<void>;
  readonly failWithReply: (replyText: string, errorMessage: string) => Effect.Effect<void>;
}

const makeSyntheticAdapter = (cwd: string) =>
  Effect.gen(function* () {
    const events = yield* Queue.unbounded<ProviderAdapter.ProviderAdapterEvent>();
    const startedQueue = yield* Queue.unbounded<StartedSyntheticTurn>();
    const startedTexts: Array<string> = [];

    const capabilities: OrchestrationV2ProviderCapabilities = {
      ...CodexProviderCapabilities,
      turns: {
        ...CodexProviderCapabilities.turns,
        supportsActiveSteering: false,
        supportsSteeringByInterruptRestart: false,
      },
    };

    const adapter: ProviderAdapter.ProviderAdapter["Service"] = {
      instanceId,
      driver,
      getCapabilities: () => Effect.succeed(capabilities),
      planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" }),
      openSession: (input) =>
        Effect.gen(function* () {
          const now = yield* DateTime.now;
          return {
            instanceId,
            driver,
            providerSessionId: input.providerSessionId,
            providerSession: {
              id: input.providerSessionId,
              driver,
              providerInstanceId: instanceId,
              status: "ready",
              cwd,
              model: modelSelection.model,
              capabilities,
              createdAt: now,
              updatedAt: now,
              lastError: null,
            },
            events: Stream.fromQueue(events),
            ensureThread: ({ threadId }) =>
              Effect.succeed({
                id: ProviderThreadId.make(`provider-thread:${threadId}`),
                driver,
                providerInstanceId: instanceId,
                providerSessionId: input.providerSessionId,
                appThreadId: threadId,
                ownerNodeId: null,
                nativeThreadRef: { driver, nativeId: `native:${threadId}`, strength: "strong" },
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
                    driver,
                    nativeId: `native:${turn.attemptId}`,
                    strength: "strong",
                  },
                  ordinal: turn.providerTurnOrdinal,
                  status: "running",
                  startedAt,
                  completedAt: null,
                };
                startedTexts.push(turn.message.text);
                yield* Queue.offer(events, {
                  type: "provider_turn.updated",
                  driver,
                  providerTurn,
                });
                const emitAssistantMessage = (replyText: string, at: DateTime.Utc) =>
                  Queue.offer(events, {
                    type: "message.updated",
                    driver,
                    message: {
                      createdBy: "agent",
                      creationSource: "provider",
                      id: MessageId.make(`assistant:${turn.attemptId}`),
                      threadId: turn.threadId,
                      runId: turn.runId,
                      nodeId: turn.rootNodeId,
                      role: "assistant",
                      text: replyText,
                      attachments: [],
                      streaming: false,
                      createdAt: at,
                      updatedAt: at,
                    },
                  });
                const completeWithReply = (replyText: string) =>
                  Effect.gen(function* () {
                    const completedAt = yield* DateTime.now;
                    yield* emitAssistantMessage(replyText, completedAt);
                    yield* Queue.offer(events, {
                      type: "provider_turn.updated",
                      driver,
                      providerTurn: {
                        ...providerTurn,
                        status: "completed",
                        completedAt,
                      },
                    });
                    yield* Queue.offer(events, {
                      type: "turn.terminal",
                      driver,
                      providerThreadId: providerTurn.providerThreadId,
                      providerTurnId: providerTurn.id,
                      runOrdinal: turn.runOrdinal,
                      status: "completed",
                      failure: null,
                      threadDisposition: "reusable",
                    });
                  });
                const failWithReply = (replyText: string, errorMessage: string) =>
                  Effect.gen(function* () {
                    const completedAt = yield* DateTime.now;
                    yield* emitAssistantMessage(replyText, completedAt);
                    yield* Queue.offer(events, {
                      type: "provider_turn.updated",
                      driver,
                      providerTurn: {
                        ...providerTurn,
                        status: "failed",
                        completedAt,
                      },
                    });
                    yield* Queue.offer(events, {
                      type: "turn.terminal",
                      driver,
                      providerThreadId: providerTurn.providerThreadId,
                      providerTurnId: providerTurn.id,
                      runOrdinal: turn.runOrdinal,
                      failureItemOrdinal: 1,
                      status: "failed",
                      failure: {
                        class: "provider_error",
                        code: "runtime_error",
                        message: errorMessage,
                        retryable: false,
                      },
                      threadDisposition: "reusable",
                    });
                  });
                yield* Queue.offer(startedQueue, {
                  turnId,
                  text: turn.message.text,
                  completeWithReply,
                  failWithReply,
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

    return {
      adapter,
      takeStarted: () =>
        Queue.take(startedQueue).pipe(
          Effect.timeout("5 seconds"),
          Effect.catchTags({
            TimeoutError: () =>
              Effect.die(
                `Timed out waiting for synthetic provider turn after ${startedTexts.length} turn(s)`,
              ),
          }),
        ),
      startedTexts: () => [...startedTexts],
    };
  });

const makeIntegratedLayer = (
  cwd: string,
  adapter: ProviderAdapter.ProviderAdapter["Service"],
  projectsById: ReadonlyMap<
    ProjectId,
    { readonly id: ProjectId; readonly name: string; readonly workspaceRoot: string }
  >,
) => {
  const databaseLayer = SqlitePersistence.layerMemory;
  const settingsLayer = ServerSettings.ServerSettingsService.layerTest();
  const baseLayer = Layer.mergeAll(
    DocumentText.layer,
    databaseLayer,
    settingsLayer,
    ServerConfig.ServerConfig.layerTest(cwd, { prefix: "t3-superbot-integrated-" }),
    Layer.succeed(ServerEnvironment, {
      getEnvironmentId: Effect.succeed(LOCAL_ENV),
      getDescriptor: Effect.die("unused"),
    }),
    Layer.succeed(ProjectStore.ProjectStoreV2, {
      getShell: (projectId: ProjectId) => {
        const found = projectsById.get(projectId);
        return Effect.succeed(
          found
            ? Option.some({
                id: found.id,
                name: found.name,
                workspaceRoot: found.workspaceRoot,
              } as never)
            : Option.none(),
        );
      },
    } as unknown as ProjectStore.ProjectStoreV2["Service"]),
    ProjectionStore.layer.pipe(Layer.provide(databaseLayer)),
    ProviderReplayHarness.layerWithRegistry(
      { name: "superbot-integrated" },
      ProviderAdapterRegistry.layerFromAdapters([adapter]),
      { databaseLayer, runEffectWorker: true },
    ),
  ).pipe(Layer.provideMerge(NodeServices.layer));
  return ThreadManagementService.layer.pipe(
    Layer.provideMerge(baseLayer),
    Layer.provide(settingsLayer),
    Layer.provide(CommandReceiptStore.layer.pipe(Layer.provide(databaseLayer))),
    Layer.provide(NodeCrypto.layer),
  );
};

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
  orchestrator.getThreadProjection(threadId).pipe(
    Effect.filterOrElse(predicate, () =>
      orchestrator.streamStoredEventsFrom({ afterSequence: 0 }).pipe(
        Stream.filter((stored) => stored.event.threadId === threadId),
        Stream.mapEffect(() => orchestrator.getThreadProjection(threadId)),
        Stream.filter(predicate),
        Stream.runHead,
        Effect.flatMap((result) =>
          Option.isSome(result)
            ? Effect.succeed(result.value)
            : Effect.die(`Event stream ended before: ${label}`),
        ),
        Effect.timeout("5 seconds"),
        Effect.catchTags({
          TimeoutError: () => Effect.die(`Timed out waiting for: ${label}`),
        }),
      ),
    ),
  );

it.live(
  "persists one stable SQLite Super Thread across reopen/voice-target changes, delivers B-only newly injected context on identical 'Where are we at?' prompts when switching while A is in-flight, and preserves separate transcripts",
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const cwd = yield* fs.makeTempDirectoryScoped({ prefix: "t3-superbot-integrated-" });
        const projectMono = ProjectId.make("project:monorepo");
        const projectT3 = ProjectId.make("project:t3code");
        const projectsById = new Map([
          [projectMono, { id: projectMono, name: "monorepo", workspaceRoot: cwd }],
          [projectT3, { id: projectT3, name: "t3code", workspaceRoot: cwd }],
        ]);

        const synthetic = yield* makeSyntheticAdapter(cwd);
        const layer = makeIntegratedLayer(cwd, synthetic.adapter, projectsById);

        yield* Effect.gen(function* () {
          const orchestrator = yield* Orchestrator.OrchestratorV2;
          const settings = yield* ServerSettings.ServerSettingsService;
          const threads = yield* ThreadManagementService.ThreadManagementService;

          const superThreadId = ThreadId.make("thread:superbot-durable-sqlite");
          const taskAId = ThreadId.make("thread:task-alpha-running");
          const taskBId = ThreadId.make("thread:task-beta-failed");

          // 1. Create and persist the distinct Super Thread in existing T3/SQLite storage + ServerSettings.
          yield* orchestrator.dispatch({
            type: "thread.create",
            commandId: CommandId.make("cmd:create-superbot"),
            threadId: superThreadId,
            projectId: projectT3,
            title: "Superbot",
            modelSelection,
            runtimeMode: "full-access",
            interactionMode: "default",
            branch: null,
            worktreePath: cwd,
            createdBy: "user",
            creationSource: "web",
          });
          yield* settings.updateSettings({ superbotThreadId: superThreadId });

          // 2. Create Task A (running in monorepo) and Task B (failed in t3code) with distinct statuses and summaries.
          yield* orchestrator.dispatch({
            type: "thread.create",
            commandId: CommandId.make("cmd:create-task-a"),
            threadId: taskAId,
            projectId: projectMono,
            title: "Deploy API gateway",
            modelSelection,
            runtimeMode: "full-access",
            interactionMode: "default",
            branch: "feat/gateway-rollout",
            worktreePath: cwd,
            createdBy: "user",
            creationSource: "web",
          });
          yield* orchestrator.dispatch({
            type: "thread.create",
            commandId: CommandId.make("cmd:create-task-b"),
            threadId: taskBId,
            projectId: projectT3,
            title: "Fix SQLite migration 42",
            modelSelection,
            runtimeMode: "full-access",
            interactionMode: "default",
            branch: "fix/migration-42",
            worktreePath: cwd,
            createdBy: "user",
            creationSource: "web",
          });

          // Seed Task A with a finalized assistant status update, then start an active turn so Task A is "running".
          yield* orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make("cmd:seed-a-run"),
            threadId: taskAId,
            messageId: MessageId.make("msg:task-a-seed"),
            text: "Start gateway rollout",
            attachments: [],
            dispatchMode: { type: "start_immediately" },
            createdBy: "user",
            creationSource: "web",
          });
          const seedTurnA = yield* synthetic.takeStarted();
          yield* seedTurnA.completeWithReply(
            "Gateway canary reached 70% traffic; smoke checks are still running.",
          );
          yield* awaitThreadProjection(
            orchestrator,
            taskAId,
            (p) => p.runs.some((r) => r.status === "completed"),
            "Task A seed summary completed",
          );
          yield* orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make("cmd:run-a-live"),
            threadId: taskAId,
            messageId: MessageId.make("msg:task-a-live"),
            text: "Continue gateway rollout",
            attachments: [],
            dispatchMode: { type: "start_immediately" },
            createdBy: "user",
            creationSource: "web",
          });
          const liveTurnA = yield* synthetic.takeStarted();
          yield* awaitThreadProjection(
            orchestrator,
            taskAId,
            (p) => p.runs.some((r) => r.status === "running"),
            "Task A live status running",
          );

          // Seed Task B with an authentic failed run + assistant error summary in SQLite.
          yield* orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make("cmd:seed-b-run"),
            threadId: taskBId,
            messageId: MessageId.make("msg:task-b-seed"),
            text: "Run migration 42",
            attachments: [],
            dispatchMode: { type: "start_immediately" },
            createdBy: "user",
            creationSource: "web",
          });
          const seedTurnB = yield* synthetic.takeStarted();
          yield* seedTurnB.failWithReply(
            "Migration 42 failed with checksum mismatch on projection_threads.",
            "Migration 42 checksum mismatch",
          );
          yield* awaitThreadProjection(
            orchestrator,
            taskBId,
            (p) => p.runs.some((r) => r.status === "failed"),
            "Task B failed run recorded in SQLite",
          );

          // Verify SQLite thread shells reflect distinct statuses (A=running, B=failed).
          const shellA = yield* threads.getThreadShell(taskAId);
          const shellB = yield* threads.getThreadShell(taskBId);
          assert.equal(shellA?.status, "running");
          assert.equal(shellB?.status, "failed");

          const callerScopes = [AuthOrchestrationReadScope, AuthOrchestrationOperateScope];

          // 3. Submit "Where are we at?" to the Super Thread with Task A selected (real intake + SQLite resolution).
          yield* ThreadMessageIntake.dispatchCommand(
            {
              type: "message.dispatch",
              commandId: CommandId.make("cmd:superbot-ask-a"),
              threadId: superThreadId,
              messageId: MessageId.make("msg:superbot-q1"),
              text: "Where are we at?",
              attachments: [],
              context: {
                version: 1,
                records: [
                  superbotTaskContextRecord(
                    { environmentId: LOCAL_ENV, threadId: taskAId },
                    "Deploy API gateway",
                  ),
                ],
              },
              dispatchMode: { type: "start_immediately" },
              createdBy: "user",
              creationSource: "web",
            },
            { managesProviders: false, callerScopes },
          );
          const superTurn1 = yield* synthetic.takeStarted();

          // 4. While Turn 1 (scoped to Task A) is STILL IN-FLIGHT, switch picker to Task B
          //    and submit the exact same "Where are we at?" prompt into the SAME Super Thread.
          yield* ThreadMessageIntake.dispatchCommand(
            {
              type: "message.dispatch",
              commandId: CommandId.make("cmd:superbot-ask-b"),
              threadId: superThreadId,
              messageId: MessageId.make("msg:superbot-q2"),
              text: "Where are we at?",
              attachments: [],
              context: {
                version: 1,
                records: [
                  superbotTaskContextRecord(
                    { environmentId: LOCAL_ENV, threadId: taskBId },
                    "Fix SQLite migration 42",
                  ),
                ],
              },
              dispatchMode: { type: "queue_after_active" },
              createdBy: "user",
              creationSource: "web",
            },
            { managesProviders: false, callerScopes },
          );

          // 5. Complete old Turn 1 AFTER switching to Task B; Turn 2 auto-dispatches FIFO.
          yield* superTurn1.completeWithReply(
            "Task A (Deploy API gateway) is currently Running at 70% canary traffic.",
          );
          const superTurn2 = yield* synthetic.takeStarted();
          yield* superTurn2.completeWithReply(
            "Task B (Fix SQLite migration 42) is Failed due to a checksum mismatch.",
          );
          yield* awaitThreadProjection(
            orchestrator,
            superThreadId,
            (p) => p.runs.filter((r) => r.status === "completed").length === 2,
            "both Super Thread turns completed",
          );

          // Complete Task A's live turn cleanly before scope teardown.
          yield* liveTurnA.completeWithReply("Gateway rollout finished.");

          // 6. Verify Turn 1 received Task A's bounded context and Turn 2 received B-only newly injected context.
          assert.include(superTurn1.text, "Where are we at?");
          assert.include(superTurn1.text, "title: Deploy API gateway");
          assert.include(superTurn1.text, "status: running (Running)");
          assert.include(superTurn1.text, "branch: feat/gateway-rollout");
          assert.include(superTurn1.text, "Gateway canary reached 70% traffic");
          assert.notInclude(superTurn1.text, "Fix SQLite migration 42");
          assert.notInclude(superTurn1.text, "checksum mismatch");

          assert.include(superTurn2.text, "Where are we at?");
          assert.include(superTurn2.text, "title: Fix SQLite migration 42");
          assert.include(superTurn2.text, "status: failed (Failed)");
          assert.include(superTurn2.text, "branch: fix/migration-42");
          assert.include(superTurn2.text, "checksum mismatch on projection_threads");
          // Newly injected context for Turn 2 contains ONLY Task B — zero Task A context block!
          assert.notInclude(superTurn2.text, "Deploy API gateway");
          assert.notInclude(superTurn2.text, "feat/gateway-rollout");
          assert.notInclude(superTurn2.text, "Gateway canary reached 70% traffic");

          // 7. Verify stable Super Thread transcript in SQLite + zero transcript transfer into A or B.
          const superProjection = yield* orchestrator.getThreadProjection(superThreadId);
          assert.equal(superProjection.thread.id, superThreadId);
          assert.equal(superProjection.messages.filter((m) => m.role === "user").length, 2);
          assert.equal(superProjection.messages.filter((m) => m.role === "assistant").length, 2);
          assert.deepStrictEqual(
            superProjection.messages
              .filter((m) => m.role === "user")
              .map((m) =>
                m.context?.records.map((r) =>
                  "threadId" in r
                    ? {
                        threadId: r.threadId,
                        scopeMode: r.scopeMode,
                        progressLabel: r.taskSummary?.progressLabel,
                      }
                    : null,
                ),
              ),
            [
              [{ threadId: taskAId, scopeMode: "superbot-task", progressLabel: "Running" }],
              [{ threadId: taskBId, scopeMode: "superbot-task", progressLabel: "Failed" }],
            ],
          );

          const taskAProjection = yield* orchestrator.getThreadProjection(taskAId);
          const taskBProjection = yield* orchestrator.getThreadProjection(taskBId);
          assert.isFalse(taskAProjection.messages.some((m) => m.text.includes("Where are we at?")));
          assert.isFalse(taskBProjection.messages.some((m) => m.text.includes("Where are we at?")));

          // 8. Verify persisted Super Thread ID survives reopen and voice target changes.
          yield* settings.updateSettings({ voiceRouterThreadId: taskAId });
          const afterVoiceA = yield* settings.getSettings;
          assert.equal(afterVoiceA.superbotThreadId, superThreadId);
          assert.equal(
            resolveSuperbotConversationThreadId({
              superbotThreadId: afterVoiceA.superbotThreadId,
              voiceRouterThreadId: afterVoiceA.voiceRouterThreadId,
            }),
            superThreadId,
          );

          yield* settings.updateSettings({ voiceRouterThreadId: taskBId });
          const afterVoiceB = yield* settings.getSettings;
          assert.equal(afterVoiceB.superbotThreadId, superThreadId);
          assert.equal(
            resolveSuperbotConversationThreadId({
              superbotThreadId: afterVoiceB.superbotThreadId,
              voiceRouterThreadId: afterVoiceB.voiceRouterThreadId,
            }),
            superThreadId,
          );
        }).pipe(Effect.provide(layer));
      }).pipe(Effect.provide(NodeServices.layer)),
    ),
);
