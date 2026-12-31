import { it, assert } from "@effect/vitest";
import { AuthOrchestrationOperateScope, AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import {
  CommandId,
  EnvironmentId,
  MessageId,
  ProjectId,
  ProviderThreadId,
  ProviderTurnId,
  ThreadId,
  type RunId,
} from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { type ModelSelection } from "@t3tools/contracts/modelSelection";
import {
  type OrchestrationV2DomainEvent,
  type OrchestrationV2ProviderTurn,
} from "@t3tools/contracts/orchestrationV2";
import { withMessageSenderNote } from "@t3tools/contracts/orchestrationV2";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import { superbotTaskContextRecord } from "@t3tools/shared/composerContextReferences";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as OrchestratorMcpService from "../mcp/OrchestratorMcpService.ts";
import * as RemoteDelegation from "../peer/RemoteDelegation.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as DocumentText from "../provider/DocumentText.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ScheduledTaskService from "../scheduledTasks/ScheduledTaskService.ts";
import * as SecretRequests from "../secrets/SecretRequests.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as VoiceWatch from "../voice/VoiceWatch.ts";
import { CodexProviderCapabilities } from "./Adapters/CodexAdapterSupport.ts";
import * as CommandReceiptStore from "./CommandReceiptStore.ts";
import * as EventSink from "./EventSink.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as ProjectStore from "./ProjectStore.ts";
import * as ProviderAdapterRegistry from "./ProviderAdapterRegistry.ts";
import * as SuperbotDelegationRelay from "./SuperbotDelegationRelay.ts";
import * as ProviderReplayHarness from "../../testkit/ProviderReplayHarness.ts";
import * as ThreadLaunchService from "./ThreadLaunchService.ts";
import * as ThreadManagementService from "./ThreadManagementService.ts";
import * as ThreadMessageIntake from "./ThreadMessageIntake.ts";

const INSTANCE_ID = ProviderInstanceId.make("codex");
const LOCAL_ENV = EnvironmentId.make("env:superbot-delegation-test");
const modelSelection: ModelSelection = { instanceId: INSTANCE_ID, model: "gpt-5.4" };

const DRIVER = ProviderDriverKind.make("codex");
const TEST_ISSUED_AT = 1_700_000_000_000;

interface ControlledTurnHandle {
  readonly appThreadId: ThreadId;
  readonly providerThreadId: ProviderThreadId;
  readonly providerTurnId: ProviderTurnId;
  readonly text: string;
  readonly completeWith: (assistantText: string) => Effect.Effect<void>;
  readonly failWith: (errorMessage: string) => Effect.Effect<void>;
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
                const current = startedByThread.get(turn.threadId) ?? [];
                current.push(turn.message.text);
                startedByThread.set(turn.threadId, current);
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
                      providerTurn: { ...providerTurn, status: "completed", completedAt },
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
                const failWith = (errorMessage: string) =>
                  Effect.gen(function* () {
                    const completedAt = yield* DateTime.now;
                    yield* Queue.offer(events, {
                      type: "provider_turn.updated",
                      driver: DRIVER,
                      providerTurn: { ...providerTurn, status: "failed", completedAt },
                    });
                    yield* Queue.offer(events, {
                      type: "turn.terminal",
                      driver: DRIVER,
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
                  appThreadId: turn.threadId,
                  providerThreadId: turn.providerThread.id,
                  providerTurnId: turnId,
                  text: turn.message.text,
                  completeWith,
                  failWith,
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

    const takeStartedFor = (expectedThreadId?: ThreadId) =>
      Queue.take(startedQueue).pipe(
        Effect.timeout("5 seconds"),
        Effect.catchTags({
          TimeoutError: () =>
            Effect.die(
              `Timed out waiting for turn${expectedThreadId ? ` on ${expectedThreadId}` : ""}`,
            ),
        }),
        Effect.tap((handle) =>
          expectedThreadId !== undefined && handle.appThreadId !== expectedThreadId
            ? Effect.die(
                `Expected turn on ${expectedThreadId} but received turn on ${handle.appThreadId}: ${handle.text}`,
              )
            : Effect.void,
        ),
      );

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
  "delivers delayed inter-thread delegation completions and failures exactly once back to the originating Super Thread across selection changes, duplicate events, and reconnect replay while enforcing permission scope",
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const cwd = yield* fs.makeTempDirectoryScoped({ prefix: "t3-superbot-delegation-" });
        const controlled = yield* makeControlledMultiThreadAdapter(cwd);

        const configLayer = ServerConfig.ServerConfig.layerTest(cwd, {
          prefix: "t3-superbot-relay-cfg-",
        });
        const databaseLayer = SqlitePersistence.layerMemory;
        const settingsLayer = ServerSettings.ServerSettingsService.layerTest();
        const envLayer = Layer.succeed(ServerEnvironment.ServerEnvironmentIdentity, {
          getEnvironmentId: Effect.succeed(LOCAL_ENV),
        });
        const adaptersLayer = ProviderAdapterRegistry.layerFromAdapters([controlled.adapter]);
        const receiptsLayer = CommandReceiptStore.layer.pipe(Layer.provide(databaseLayer));
        const projectionLayer = ProjectionStore.layer.pipe(Layer.provide(databaseLayer));
        const harnessLayer = ProviderReplayHarness.layerWithRegistry(
          { name: "superbot-delegation-relay" },
          adaptersLayer,
          { databaseLayer, runEffectWorker: true },
        );
        const orchestrationLayer = Layer.mergeAll(
          databaseLayer,
          settingsLayer,
          envLayer,
          projectionLayer,
          receiptsLayer,
          harnessLayer,
        ).pipe(Layer.provideMerge(NodeCrypto.layer));
        const threadManagementLayer = ThreadManagementService.layer.pipe(
          Layer.provideMerge(orchestrationLayer),
        );
        const relayLayer = SuperbotDelegationRelay.layer.pipe(
          Layer.provideMerge(threadManagementLayer),
        );
        const voiceWatchLayer = VoiceWatch.layer.pipe(Layer.provideMerge(relayLayer));
        const fullLayer = OrchestratorMcpService.layer.pipe(
          Layer.provide(Layer.mock(ThreadLaunchService.ThreadLaunchService)({})),
          Layer.provide(Layer.mock(GitVcsDriver.GitVcsDriver)({})),
          Layer.provideMerge(voiceWatchLayer),
          Layer.provide(
            Layer.mergeAll(
              adaptersLayer,
              Layer.mock(ProviderRegistry.ProviderRegistry)({ getProviders: Effect.succeed([]) }),
              Layer.mock(ProjectService.ProjectService)({}),
              Layer.mock(SecretRequests.SecretRequests)({}),
              Layer.mock(RemoteDelegation.RemoteDelegation)({}),
              Layer.mock(ScheduledTaskService.ScheduledTaskService)({}),
              NodeServices.layer,
              NodeCrypto.layer,
            ),
          ),
          Layer.provideMerge(NodeServices.layer),
        );

        yield* Effect.gen(function* () {
          const orchestrator = yield* Orchestrator.OrchestratorV2;
          const settings = yield* ServerSettings.ServerSettingsService;
          const mcp = yield* OrchestratorMcpService.OrchestratorMcpService;
          const relay = yield* SuperbotDelegationRelay.SuperbotDelegationRelay;
          const voiceWatch = yield* VoiceWatch.VoiceWatch;
          const eventSink = yield* EventSink.EventSinkV2;

          // Start both the SuperbotDelegationRelay and VoiceWatch on the real SQLite event stream.
          yield* relay.start();
          yield* voiceWatch.start();

          const projectId = ProjectId.make("project:delegation-test");
          const superThreadId = ThreadId.make("thread:superbot-origin");
          const taskAId = ThreadId.make("thread:task-alpha");
          const taskBId = ThreadId.make("thread:task-beta");
          const archivedTaskId = ThreadId.make("thread:task-archived");
          const restrictedSuperId = ThreadId.make("thread:superbot-restricted");

          const createThread = (
            threadId: ThreadId,
            title: string,
            runtimeMode: "full-access" | "approval-required" = "full-access",
          ) =>
            orchestrator.dispatch({
              type: "thread.create",
              commandId: CommandId.make(`cmd:create:${threadId}`),
              threadId,
              projectId,
              title,
              modelSelection,
              runtimeMode,
              interactionMode: "default",
              branch: null,
              worktreePath: cwd,
              createdBy: "user",
              creationSource: "web",
            });

          yield* createThread(superThreadId, "Superbot");
          yield* createThread(taskAId, "Auth Regression Fix");
          yield* createThread(taskBId, "Billing Migration");
          yield* createThread(archivedTaskId, "Old Archived Task");
          yield* createThread(restrictedSuperId, "Restricted Caller", "approval-required");

          yield* orchestrator.dispatch({
            type: "thread.archive",
            commandId: CommandId.make("cmd:archive:old"),
            threadId: archivedTaskId,
          });

          // Pin Superbot Thread ID in ServerSettings and also enable VoiceWatch on Task A
          // to prove VoiceWatch + SuperbotDelegationRelay never double-deliver.
          yield* settings.updateSettings({
            superbotThreadId: superThreadId,
            voiceRouterThreadId: superThreadId,
            voiceAnnounceAllThreads: false,
            voiceWatchedThreadIds: [taskAId, taskBId],
          });

          // 1. User talks to Superbot while Task A is selected: Superbot owns user voice/text
          //    and its spoken reply; Task A remains completely untouched (0 messages).
          yield* orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make("cmd:super-turn-1"),
            threadId: superThreadId,
            messageId: MessageId.make("msg:super-user-1"),
            text: "Please ask Auth Regression Fix to run the login test suite.",
            attachments: [],
            dispatchMode: { type: "start_immediately" },
            createdBy: "user",
            creationSource: "web",
          });
          const superTurn1 = yield* controlled.takeStartedFor(superThreadId);
          assert.deepStrictEqual(controlled.startedFor(taskAId), []);

          const superProjectionBeforeDelegation =
            yield* orchestrator.getThreadProjection(superThreadId);
          const superRun1 = superProjectionBeforeDelegation.runs[0]!;
          const superSessionId =
            superProjectionBeforeDelegation.providerThreads.at(-1)?.providerSessionId ??
            "psess:unknown";
          const superScope = {
            environmentId: LOCAL_ENV,
            capabilities: new Set(["orchestration"] as const),
            issuedAt: TEST_ISSUED_AT,
            requestNamespace: "ns:superbot-turn-1",
            thread: {
              threadId: superThreadId,
              providerSessionId: superSessionId,
              providerInstanceId: INSTANCE_ID,
            },
            client: undefined,
          };

          // 2a. Missing "orchestration" capability must be rejected fail-closed.
          const missingCapabilityAttempt = yield* mcp
            .sendToThread(
              { ...superScope, capabilities: new Set() },
              {
                threadId: taskAId,
                message: "Unauthorized without orchestration capability",
                mode: "auto",
              },
            )
            .pipe(Effect.result);
          assert.equal(missingCapabilityAttempt._tag, "Failure");

          // 2b. Explicit, authorized, separately authored delegation from Superbot -> Task A via MCP t3_thread_send.
          const delegatedPromptA =
            "Run the login regression test suite in apps/server and report pass/fail counts.";
          const sendResultA = yield* mcp.sendToThread(superScope, {
            threadId: taskAId,
            message: delegatedPromptA,
            mode: "auto",
            clientRequestId: "req-delegate-a-1",
          });
          assert.equal(sendResultA.threadId, taskAId);
          const taskATurn = yield* controlled.takeStartedFor(taskAId);

          // Task A received ONLY the explicitly authored delegation prompt, NOT the user's transcript or Superbot's reply!
          assert.equal(
            taskATurn.text,
            withMessageSenderNote(
              { createdBy: "agent", creationSource: "mcp", senderThreadId: superThreadId },
              delegatedPromptA,
            ),
          );
          const taskAProjectionDuringRun = yield* orchestrator.getThreadProjection(taskAId);
          assert.equal(taskAProjectionDuringRun.messages.length, 1);
          assert.equal(taskAProjectionDuringRun.messages[0]?.text, delegatedPromptA);
          assert.equal(taskAProjectionDuringRun.messages[0]?.senderThreadId, superThreadId);
          assert.equal(taskAProjectionDuringRun.messages[0]?.createdBy, "agent");
          assert.equal(taskAProjectionDuringRun.messages[0]?.creationSource, "mcp");

          // Superbot finishes Turn 1 with its spoken reply (stays strictly in Super Thread).
          yield* superTurn1.completeWith("I delegated the login test run to Auth Regression Fix.");
          yield* awaitThreadProjection(
            orchestrator,
            superThreadId,
            (p) => p.runs.find((r) => r.id === superRun1.id)?.status === "completed",
            "super turn 1 completed",
          );
          assert.equal(
            (yield* orchestrator.getThreadProjection(taskAId)).messages.length,
            1,
            "Superbot's spoken reply must never be copied into Task A",
          );

          // 3. Selection switches to Task B and user has another turn in Super Thread while Task A is STILL running!
          yield* orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make("cmd:super-turn-2"),
            threadId: superThreadId,
            messageId: MessageId.make("msg:super-user-2"),
            text: "Now ask Billing Migration to verify schema version 87.",
            attachments: [],
            dispatchMode: { type: "start_immediately" },
            createdBy: "user",
            creationSource: "web",
          });
          const superTurn2 = yield* controlled.takeStartedFor(superThreadId);
          const superProj2 = yield* orchestrator.getThreadProjection(superThreadId);
          const superRun2 = superProj2.runs.at(-1)!;
          const superScope2 = {
            ...superScope,
            requestNamespace: "ns:superbot-turn-2",
            thread: {
              ...superScope.thread,
              providerSessionId:
                superProj2.providerThreads.at(-1)?.providerSessionId ?? superSessionId,
            },
          };

          // Delegate to Task B (which will later fail).
          const delegatedPromptB = "Verify migration 87 against billing tables and report errors.";
          const sendResultB = yield* mcp.sendToThread(superScope2, {
            threadId: taskBId,
            message: delegatedPromptB,
            mode: "auto",
            clientRequestId: "req-delegate-b-1",
          });
          const taskBTurn = yield* controlled.takeStartedFor(taskBId);
          assert.equal(
            taskBTurn.text,
            withMessageSenderNote(
              { createdBy: "agent", creationSource: "mcp", senderThreadId: superThreadId },
              delegatedPromptB,
            ),
          );

          // 6a. Permission scope enforcement (fail-closed) while live:
          //     - Archived target thread must be rejected.
          const archivedAttempt = yield* mcp
            .sendToThread(superScope2, {
              threadId: archivedTaskId,
              message: "Should be blocked because archived",
              mode: "auto",
            })
            .pipe(Effect.result);
          assert.equal(archivedAttempt._tag, "Failure");

          // Finish Super Turn 2 so Super Thread is idle when delayed completions arrive.
          yield* superTurn2.completeWith("I asked Billing Migration to verify migration 87.");
          yield* awaitThreadProjection(
            orchestrator,
            superThreadId,
            (p) => p.runs.find((r) => r.id === superRun2.id)?.status === "completed",
            "super turn 2 completed",
          );

          // 6b. Permission scope enforcement: non-live caller (after turn 2 ended) must be rejected.
          const staleCallerAttempt = yield* mcp
            .sendToThread(superScope2, {
              threadId: taskAId,
              message: "Should be blocked because caller run is no longer live",
              mode: "auto",
            })
            .pipe(Effect.result);
          assert.equal(staleCallerAttempt._tag, "Failure");

          // 6c. Permission scope enforcement: approval-required caller cannot delegate to full-access task!
          yield* orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make("cmd:restricted-turn-1"),
            threadId: restrictedSuperId,
            messageId: MessageId.make("msg:restricted-user-1"),
            text: "Try escalating into full-access Task A",
            attachments: [],
            dispatchMode: { type: "start_immediately" },
            createdBy: "user",
            creationSource: "web",
          });
          const restrictedTurn = yield* controlled.takeStartedFor(restrictedSuperId);
          const restrictedProj = yield* orchestrator.getThreadProjection(restrictedSuperId);
          const restrictedSessionId =
            restrictedProj.providerThreads.at(-1)?.providerSessionId ?? "psess:restricted";
          const modeEscalationAttempt = yield* mcp
            .sendToThread(
              {
                environmentId: LOCAL_ENV,
                capabilities: new Set(["orchestration"] as const),
                issuedAt: TEST_ISSUED_AT,
                requestNamespace: "ns:restricted-turn-1",
                thread: {
                  threadId: restrictedSuperId,
                  providerSessionId: restrictedSessionId,
                  providerInstanceId: INSTANCE_ID,
                },
                client: undefined,
              },
              {
                threadId: taskAId,
                message: "Unauthorized escalation attempt",
                mode: "auto",
              },
            )
            .pipe(Effect.result);
          assert.equal(modeEscalationAttempt._tag, "Failure");
          yield* restrictedTurn.completeWith("Denied.");

          // 4. Delayed completion of Task A returns EXACTLY ONCE to the originating Super Thread
          //    with Task A's source-thread reference, even though selection moved to Task B!
          yield* taskATurn.completeWith("Login test suite passed: 18/18 tests green.");
          const superWakeA = yield* controlled.takeStartedFor(superThreadId);
          assert.include(superWakeA.text, "Auth Regression Fix");
          assert.include(superWakeA.text, `t3-thread://v2/${LOCAL_ENV}/${taskAId}`);
          assert.include(superWakeA.text, "Login test suite passed: 18/18 tests green.");
          yield* superWakeA.completeWith(
            "Auth Regression Fix finished: all 18 login tests passed.",
          );

          // 5. Delayed FAILURE of Task B returns EXACTLY ONCE to the originating Super Thread
          //    with failure status and Task B's source-thread reference!
          yield* taskBTurn.failWith("Migration 87 check failed: missing column billing_tier.");
          const superWakeB = yield* controlled.takeStartedFor(superThreadId);
          assert.include(superWakeB.text, "[failed]");
          assert.include(superWakeB.text, "Billing Migration");
          assert.include(superWakeB.text, `t3-thread://v2/${LOCAL_ENV}/${taskBId}`);
          assert.include(
            superWakeB.text,
            "Migration 87 check failed: missing column billing_tier.",
          );
          yield* superWakeB.completeWith(
            "Billing Migration failed because billing_tier is missing.",
          );

          // Wait for both wake runs to finish cleanly in SQLite.
          const finalSuperProjection = yield* awaitThreadProjection(
            orchestrator,
            superThreadId,
            (p) => p.runs.length === 4 && p.runs.every((r) => r.status === "completed"),
            "all 4 super runs completed",
          );

          // Verify structured source-thread reference on the persisted return messages.
          const returnMsgA = finalSuperProjection.messages.find(
            (m) =>
              m.id ===
              SuperbotDelegationRelay.superbotDelegationReturnMessageId(taskAId, sendResultA.runId),
          );
          const returnMsgB = finalSuperProjection.messages.find(
            (m) =>
              m.id ===
              SuperbotDelegationRelay.superbotDelegationReturnMessageId(taskBId, sendResultB.runId),
          );
          assert.isDefined(returnMsgA);
          assert.isDefined(returnMsgB);
          assert.equal(returnMsgA.senderThreadId, taskAId);
          assert.equal(returnMsgA.notification?.outcome, "completed");
          assert.equal(returnMsgB.senderThreadId, taskBId);
          assert.equal(returnMsgB.notification?.outcome, "failed");

          // 6. Prove duplicate event delivery & reconnect/restart replay produce ZERO duplicates!
          const latestSeq = yield* eventSink.latestSequence();
          const allStoredEvents = yield* eventSink.stream({ afterSequence: 0 }).pipe(
            Stream.takeUntil((stored) => stored.sequence >= latestSeq),
            Stream.runCollect,
          );
          const terminalTaskEvents = [...allStoredEvents].filter(
            (
              stored,
            ): stored is typeof stored & {
              readonly event: Extract<OrchestrationV2DomainEvent, { type: "run.updated" }>;
            } =>
              stored.event.type === "run.updated" &&
              (stored.event.threadId === taskAId || stored.event.threadId === taskBId) &&
              (stored.event.payload.status === "completed" ||
                stored.event.payload.status === "failed"),
          );
          assert.isAtLeast(terminalTaskEvents.length, 2);

          // Re-deliver duplicate terminal events directly to both relay and voiceWatch.
          for (const stored of terminalTaskEvents) {
            yield* relay.handle(stored.event);
            yield* relay.handle(stored.event);
            yield* voiceWatch.handle(stored.event);
          }

          // Simulate reconnect/restart: spin up a second SuperbotDelegationRelay instance over the
          // exact same SQLite database and replay the terminal events.
          yield* SuperbotDelegationRelay.SuperbotDelegationRelay.pipe(
            Effect.flatMap((restartedRelay) =>
              Effect.forEach(terminalTaskEvents, (stored) => restartedRelay.handle(stored.event), {
                discard: true,
              }),
            ),
            Effect.provide(relayLayer),
          );

          // Confirm strictly 1 return message for Task A, strictly 1 for Task B, and strictly 4 runs total!
          const afterReplayProjection = yield* orchestrator.getThreadProjection(superThreadId);
          const returnMessages = afterReplayProjection.messages.filter((m) =>
            m.id.startsWith(SuperbotDelegationRelay.SUPERBOT_DELEGATION_RETURN_MESSAGE_PREFIX),
          );
          const voiceWatchMessages = afterReplayProjection.messages.filter((m) =>
            m.id.startsWith("message:voice-watch:"),
          );
          assert.equal(returnMessages.length, 2, "Exactly one return per delegated run");
          assert.equal(
            voiceWatchMessages.length,
            0,
            "VoiceWatch must not duplicate SuperbotDelegationRelay returns",
          );
          assert.equal(afterReplayProjection.runs.length, 4);
        }).pipe(Effect.provide(fullLayer.pipe(Layer.provideMerge(configLayer))));
      }).pipe(Effect.provide(NodeServices.layer)),
    ),
);

it.live(
  "persists combined split-screen lifecycle in on-disk scratch SQLite across held Task A, Task B switch + Superbot intake, disconnect, Task A release, and cold database reopen without duplicates or mirroring",
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const cwd = yield* fs.makeTempDirectoryScoped({ prefix: "t3-superbot-scratch-sqlite-" });
        const scratchDbPath = path.join(cwd, "scratch-superbot.sqlite");

        const projectId = ProjectId.make("project:scratch-mono");
        const superThreadId = ThreadId.make("thread:superbot-scratch");
        const taskAId = ThreadId.make("thread:task-a-scratch");
        const taskBId = ThreadId.make("thread:task-b-scratch");
        const delegatedPromptA = "Verify staging /healthz and /readyz endpoints and return status.";
        const taskAReply = "Both /healthz and /readyz returned 200 OK across all pods.";
        const rawUserInputA = "Ask Deploy API to verify staging health endpoints.";
        const rawUserInputB =
          "While Deploy API runs, summarize what Fix migration should check next.";

        const makeScratchServerLayer = (adapter: ProviderAdapter.ProviderAdapter["Service"]) => {
          const databaseLayer = SqlitePersistence.layerFromPath(scratchDbPath).pipe(
            Layer.provide(NodeServices.layer),
          );
          const settingsLayer = ServerSettings.ServerSettingsService.layerTest({
            superbotThreadId: superThreadId,
            voiceRouterThreadId: superThreadId,
            voiceAnnounceAllThreads: false,
            voiceWatchedThreadIds: [taskAId, taskBId],
          });
          const envLayer = Layer.mergeAll(
            Layer.succeed(ServerEnvironment.ServerEnvironmentIdentity, {
              getEnvironmentId: Effect.succeed(LOCAL_ENV),
            }),
            Layer.succeed(ServerEnvironment.ServerEnvironment, {
              getEnvironmentId: Effect.succeed(LOCAL_ENV),
              getDescriptor: Effect.die("unused"),
            }),
          );
          const projectStoreLayer = Layer.succeed(ProjectStore.ProjectStoreV2, {
            getShell: (id: ProjectId) =>
              Effect.succeed(
                id === projectId
                  ? Option.some({
                      id: projectId,
                      name: "monorepo",
                      workspaceRoot: cwd,
                    } as never)
                  : Option.none(),
              ),
          } as unknown as ProjectStore.ProjectStoreV2["Service"]);
          const adaptersLayer = ProviderAdapterRegistry.layerFromAdapters([adapter]);
          const receiptsLayer = CommandReceiptStore.layer.pipe(Layer.provide(databaseLayer));
          const projectionLayer = ProjectionStore.layer.pipe(Layer.provide(databaseLayer));
          const harnessLayer = ProviderReplayHarness.layerWithRegistry(
            { name: "superbot-scratch-sqlite" },
            adaptersLayer,
            { databaseLayer, runEffectWorker: true },
          );
          const orchestrationLayer = Layer.mergeAll(
            DocumentText.layer,
            ServerConfig.ServerConfig.layerTest(cwd, { prefix: "t3-superbot-scratch-cfg-" }),
            databaseLayer,
            settingsLayer,
            envLayer,
            projectStoreLayer,
            projectionLayer,
            receiptsLayer,
            harnessLayer,
          );
          const threadManagementLayer = ThreadManagementService.layer.pipe(
            Layer.provideMerge(orchestrationLayer),
          );
          const relayLayer = SuperbotDelegationRelay.layer.pipe(
            Layer.provideMerge(threadManagementLayer),
          );
          const voiceWatchLayer = VoiceWatch.layer.pipe(Layer.provideMerge(relayLayer));
          return OrchestratorMcpService.layer.pipe(
            Layer.provide(Layer.mock(ThreadLaunchService.ThreadLaunchService)({})),
            Layer.provide(Layer.mock(GitVcsDriver.GitVcsDriver)({})),
            Layer.provideMerge(voiceWatchLayer),
            Layer.provide(
              Layer.mergeAll(
                adaptersLayer,
                Layer.mock(ProviderRegistry.ProviderRegistry)({ getProviders: Effect.succeed([]) }),
                Layer.mock(ProjectService.ProjectService)({}),
                Layer.mock(SecretRequests.SecretRequests)({}),
                Layer.mock(RemoteDelegation.RemoteDelegation)({}),
                Layer.mock(ScheduledTaskService.ScheduledTaskService)({}),
                NodeServices.layer,
                NodeCrypto.layer,
              ),
            ),
            Layer.provideMerge(NodeServices.layer),
          );
        };

        let originalTaskARunId: RunId | null = null;
        let capturedTerminalEvents: Array<
          Extract<OrchestrationV2DomainEvent, { type: "run.updated" }>
        > = [];

        // Session 1: Create threads in on-disk scratch SQLite, delegate & hold Task A, switch to Task B and
        // send a new Superbot turn via ThreadMessageIntake, simulate popout close, then release Task A.
        yield* Effect.scoped(
          Effect.gen(function* () {
            const controlled = yield* makeControlledMultiThreadAdapter(cwd);
            const layer = makeScratchServerLayer(controlled.adapter);

            yield* Effect.gen(function* () {
              const orchestrator = yield* Orchestrator.OrchestratorV2;
              const mcp = yield* OrchestratorMcpService.OrchestratorMcpService;
              const relay = yield* SuperbotDelegationRelay.SuperbotDelegationRelay;
              const voiceWatch = yield* VoiceWatch.VoiceWatch;
              const eventSink = yield* EventSink.EventSinkV2;

              yield* relay.start();
              yield* voiceWatch.start();

              const createThread = (threadId: ThreadId, title: string) =>
                orchestrator.dispatch({
                  type: "thread.create",
                  commandId: CommandId.make(`cmd:scratch:create:${threadId}`),
                  threadId,
                  projectId,
                  title,
                  modelSelection,
                  runtimeMode: "full-access",
                  interactionMode: "default",
                  branch: null,
                  worktreePath: cwd,
                  createdBy: "user",
                  creationSource: "web",
                });

              yield* createThread(superThreadId, "Superbot");
              yield* createThread(taskAId, "Deploy API");
              yield* createThread(taskBId, "Fix migration");

              // Turn 1: Typed/synthetic Superbot input while Task A is selected -> goes strictly to Super Thread.
              yield* ThreadMessageIntake.dispatchCommand(
                {
                  type: "message.dispatch",
                  commandId: CommandId.make("cmd:scratch:super-1"),
                  threadId: superThreadId,
                  messageId: MessageId.make("msg:scratch:super-user-1"),
                  text: rawUserInputA,
                  attachments: [],
                  context: {
                    version: 1,
                    records: [
                      superbotTaskContextRecord(
                        {
                          environmentId: LOCAL_ENV,
                          threadId: taskAId,
                        },
                        "Deploy API",
                      ),
                    ],
                  },
                  dispatchMode: { type: "start_immediately" },
                  createdBy: "user",
                  creationSource: "web",
                },
                {
                  managesProviders: false,
                  callerScopes: [AuthOrchestrationReadScope, AuthOrchestrationOperateScope],
                },
              );
              const superTurn1 = yield* controlled.takeStartedFor(superThreadId);
              assert.deepStrictEqual(controlled.startedFor(taskAId), []);
              assert.deepStrictEqual(controlled.startedFor(taskBId), []);

              const superProj1 = yield* orchestrator.getThreadProjection(superThreadId);
              const superSessionId =
                superProj1.providerThreads.at(-1)?.providerSessionId ?? "psess:scratch";
              const superScope = {
                environmentId: LOCAL_ENV,
                capabilities: new Set(["orchestration"] as const),
                issuedAt: TEST_ISSUED_AT,
                requestNamespace: "ns:scratch-super-1",
                thread: {
                  threadId: superThreadId,
                  providerSessionId: superSessionId,
                  providerInstanceId: INSTANCE_ID,
                },
                client: undefined,
              };

              // Explicit authorized Superbot delegation starts and HOLDS Task A.
              const sendResultA = yield* mcp.sendToThread(superScope, {
                threadId: taskAId,
                message: delegatedPromptA,
                mode: "auto",
                clientRequestId: "scratch-delegate-a-1",
              });
              originalTaskARunId = sendResultA.runId;
              const taskATurn = yield* controlled.takeStartedFor(taskAId);
              assert.equal(
                taskATurn.text,
                withMessageSenderNote(
                  { createdBy: "agent", creationSource: "mcp", senderThreadId: superThreadId },
                  delegatedPromptA,
                ),
              );

              yield* superTurn1.completeWith("Delegated staging health check to Deploy API.");
              yield* awaitThreadProjection(
                orchestrator,
                superThreadId,
                (p) => p.runs.length === 1 && p.runs[0]?.status === "completed",
                "scratch super turn 1 completed",
              );

              // While Task A is HELD, switch to Task B and submit a NEW Superbot input via ThreadMessageIntake.
              yield* ThreadMessageIntake.dispatchCommand(
                {
                  type: "message.dispatch",
                  commandId: CommandId.make("cmd:scratch:super-2"),
                  threadId: superThreadId,
                  messageId: MessageId.make("msg:scratch:super-user-2"),
                  text: rawUserInputB,
                  attachments: [],
                  context: {
                    version: 1,
                    records: [
                      superbotTaskContextRecord(
                        {
                          environmentId: LOCAL_ENV,
                          threadId: taskBId,
                        },
                        "Fix migration",
                      ),
                    ],
                  },
                  dispatchMode: { type: "start_immediately" },
                  createdBy: "user",
                  creationSource: "web",
                },
                {
                  managesProviders: false,
                  callerScopes: [AuthOrchestrationReadScope, AuthOrchestrationOperateScope],
                },
              );
              const superTurn2 = yield* controlled.takeStartedFor(superThreadId);
              assert.include(superTurn2.text, "Fix migration");
              // Neither Task A nor Task B receives mirrored raw voice/text input.
              assert.equal((yield* orchestrator.getThreadProjection(taskAId)).messages.length, 1);
              assert.equal((yield* orchestrator.getThreadProjection(taskBId)).messages.length, 0);

              yield* superTurn2.completeWith(
                "Noted: Fix migration can run once Deploy API finishes.",
              );
              yield* awaitThreadProjection(
                orchestrator,
                superThreadId,
                (p) => p.runs.length === 2 && p.runs.every((r) => r.status === "completed"),
                "scratch super turn 2 completed",
              );

              // Simulate popout close/disconnect, then release Task A.
              yield* taskATurn.completeWith(taskAReply);
              const superWakeA = yield* controlled.takeStartedFor(superThreadId);
              assert.include(superWakeA.text, "Deploy API");
              assert.include(superWakeA.text, `t3-thread://v2/${LOCAL_ENV}/${taskAId}`);
              assert.include(superWakeA.text, taskAReply);
              yield* superWakeA.completeWith(
                "Deploy API finished: all staging health checks passed.",
              );

              yield* awaitThreadProjection(
                orchestrator,
                superThreadId,
                (p) => p.runs.length === 3 && p.runs.every((r) => r.status === "completed"),
                "scratch super wake run completed",
              );

              const latestSeq = yield* eventSink.latestSequence();
              const stored = yield* eventSink.stream({ afterSequence: 0 }).pipe(
                Stream.takeUntil((entry) => entry.sequence >= latestSeq),
                Stream.runCollect,
              );
              capturedTerminalEvents = [...stored]
                .map((entry) => entry.event)
                .filter(
                  (event): event is Extract<OrchestrationV2DomainEvent, { type: "run.updated" }> =>
                    event.type === "run.updated" &&
                    event.threadId === taskAId &&
                    event.payload.status === "completed",
                );
              assert.isAtLeast(capturedTerminalEvents.length, 1);
            }).pipe(Effect.provide(layer));
          }),
        );

        // Session 2: Cold-reopen the exact same on-disk scratch SQLite DB and replay terminal events
        // through fresh SuperbotDelegationRelay + VoiceWatch instances to prove reconnect idempotency.
        yield* Effect.scoped(
          Effect.gen(function* () {
            const controlled = yield* makeControlledMultiThreadAdapter(cwd);
            const reopenedLayer = makeScratchServerLayer(controlled.adapter);

            yield* Effect.gen(function* () {
              const orchestrator = yield* Orchestrator.OrchestratorV2;
              const settings = yield* ServerSettings.ServerSettingsService;
              const relay = yield* SuperbotDelegationRelay.SuperbotDelegationRelay;
              const voiceWatch = yield* VoiceWatch.VoiceWatch;

              assert.equal((yield* settings.getSettings).superbotThreadId, superThreadId);

              // Replay Task A's terminal event on reconnect across both relay and voiceWatch.
              for (const event of capturedTerminalEvents) {
                yield* relay.handle(event);
                yield* voiceWatch.handle(event);
              }

              const reopenedSuper = yield* orchestrator.getThreadProjection(superThreadId);
              const reopenedTaskA = yield* orchestrator.getThreadProjection(taskAId);
              const reopenedTaskB = yield* orchestrator.getThreadProjection(taskBId);

              // 1. Exactly ONE persisted completion linked to Task A and its original run ID; zero duplicates.
              const expectedReturnId = SuperbotDelegationRelay.superbotDelegationReturnMessageId(
                taskAId,
                originalTaskARunId!,
              );
              const returnMessages = reopenedSuper.messages.filter((m) =>
                m.id.startsWith(SuperbotDelegationRelay.SUPERBOT_DELEGATION_RETURN_MESSAGE_PREFIX),
              );
              const voiceWatchMessages = reopenedSuper.messages.filter((m) =>
                m.id.startsWith("message:voice-watch:"),
              );
              assert.equal(returnMessages.length, 1);
              assert.equal(returnMessages[0]?.id, expectedReturnId);
              assert.equal(returnMessages[0]?.senderThreadId, taskAId);
              assert.equal(returnMessages[0]?.notification?.outcome, "completed");
              assert.equal(voiceWatchMessages.length, 0);
              assert.equal(reopenedSuper.runs.length, 3);

              // 2. Task A contains ONLY its delegated prompt and its real assistant reply (no raw mirroring).
              assert.equal(reopenedTaskA.messages.length, 2);
              assert.equal(reopenedTaskA.messages[0]?.text, delegatedPromptA);
              assert.equal(reopenedTaskA.messages[0]?.senderThreadId, superThreadId);
              assert.equal(reopenedTaskA.messages[0]?.createdBy, "agent");
              assert.equal(reopenedTaskA.messages[0]?.creationSource, "mcp");
              assert.equal(reopenedTaskA.messages[1]?.role, "assistant");
              assert.equal(reopenedTaskA.messages[1]?.text, taskAReply);

              // 3. Task B remains completely untouched (zero mirrored raw voice/text).
              assert.equal(reopenedTaskB.messages.length, 0);
            }).pipe(Effect.provide(reopenedLayer));
          }),
        );
      }).pipe(Effect.provide(NodeServices.layer)),
    ),
);
