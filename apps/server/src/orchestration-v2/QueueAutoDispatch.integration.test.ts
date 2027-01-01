import { assert, it } from "@effect/vitest";
import {
  CommandId,
  MessageId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ProviderThreadId,
  ProviderTurnId,
  ThreadId,
  type OrchestrationV2ProviderCapabilities,
  type OrchestrationV2ProviderTurn,
} from "@t3tools/contracts";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as ServerSettings from "../serverSettings.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import { bindVoiceThreadWork } from "../voice/VoiceThreadWork.ts";
import { CodexProviderCapabilities } from "./Adapters/CodexAdapterSupport.ts";
import * as CommandReceiptStore from "./CommandReceiptStore.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as ProviderAdapterRegistry from "./ProviderAdapterRegistry.ts";
import * as ProviderReplayHarness from "../../testkit/ProviderReplayHarness.ts";
import * as ThreadManagementService from "./ThreadManagementService.ts";

const driver = ProviderDriverKind.make("codex");
const instanceId = ProviderInstanceId.make("codex");
const modelSelection = { instanceId, model: "test-model" };

interface StartedTurn {
  readonly turnId: ProviderTurnId;
  readonly text: string;
  readonly complete: Effect.Effect<void>;
}

const makeControllableAdapter = (
  cwd: string,
  options?: {
    readonly capabilities?: Partial<OrchestrationV2ProviderCapabilities["turns"]>;
  },
) =>
  Effect.gen(function* () {
    const events = yield* Queue.unbounded<ProviderAdapter.ProviderAdapterEvent>();
    const startedQueue = yield* Queue.unbounded<StartedTurn>();
    const startedTexts: Array<string> = [];
    const turnsById = new Map<
      ProviderTurnId,
      { readonly providerTurn: OrchestrationV2ProviderTurn; readonly runOrdinal: number }
    >();
    let steerCalls = 0;

    const capabilities: OrchestrationV2ProviderCapabilities = {
      ...CodexProviderCapabilities,
      turns: {
        ...CodexProviderCapabilities.turns,
        ...options?.capabilities,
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
                turnsById.set(turnId, { providerTurn, runOrdinal: turn.runOrdinal });
                startedTexts.push(turn.message.text);
                yield* Queue.offer(events, {
                  type: "provider_turn.updated",
                  driver,
                  providerTurn,
                });
                const complete = Effect.gen(function* () {
                  const completedAt = yield* DateTime.now;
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
                yield* Queue.offer(startedQueue, {
                  turnId,
                  text: turn.message.text,
                  complete,
                });
              }),
            compactThread: (turn) =>
              Effect.gen(function* () {
                const startedAt = yield* DateTime.now;
                const turnId = ProviderTurnId.make(`provider-turn:compact:${turn.attemptId}`);
                const providerTurn: OrchestrationV2ProviderTurn = {
                  id: turnId,
                  providerThreadId: turn.providerThread.id,
                  nodeId: turn.rootNodeId,
                  runAttemptId: turn.attemptId,
                  nativeTurnRef: {
                    driver,
                    nativeId: `native:compact:${turn.attemptId}`,
                    strength: "strong",
                  },
                  ordinal: turn.providerTurnOrdinal,
                  status: "running",
                  startedAt,
                  completedAt: null,
                };
                turnsById.set(turnId, { providerTurn, runOrdinal: turn.runOrdinal });
                startedTexts.push(turn.message.text);
                yield* Queue.offer(events, {
                  type: "provider_turn.updated",
                  driver,
                  providerTurn,
                });
                const complete = Effect.gen(function* () {
                  const completedAt = yield* DateTime.now;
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
                yield* Queue.offer(startedQueue, {
                  turnId,
                  text: turn.message.text,
                  complete,
                });
              }),
            steerTurn: () =>
              Effect.sync(() => {
                steerCalls += 1;
              }),
            interruptTurn: (interruptInput) =>
              Effect.gen(function* () {
                const at = yield* DateTime.now;
                const entry =
                  interruptInput.providerTurnId === null
                    ? undefined
                    : turnsById.get(interruptInput.providerTurnId);
                if (entry !== undefined) {
                  yield* Queue.offer(events, {
                    type: "provider_turn.updated",
                    driver,
                    providerTurn: {
                      ...entry.providerTurn,
                      status: "interrupted",
                      completedAt: at,
                    },
                  });
                  yield* Queue.offer(events, {
                    type: "turn.terminal",
                    driver,
                    providerThreadId: entry.providerTurn.providerThreadId,
                    providerTurnId: entry.providerTurn.id,
                    runOrdinal: entry.runOrdinal,
                    status: "interrupted",
                    failure: null,
                    threadDisposition: "reusable",
                  });
                }
              }),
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
          Effect.timeout("4 seconds"),
          Effect.catchTags({
            TimeoutError: () =>
              Effect.die(`Timed out waiting for provider turn after [${startedTexts.join(", ")}]`),
          }),
        ),
      startedTexts: () => [...startedTexts],
      steerCalls: () => steerCalls,
    };
  });

const makeHarnessLayer = (
  name: string,
  adapter: ProviderAdapter.ProviderAdapter["Service"],
  databaseLayer = SqlitePersistence.layerMemory,
) => {
  const baseLayer = Layer.mergeAll(
    databaseLayer,
    ProjectionStore.layer.pipe(Layer.provide(databaseLayer)),
    ProviderReplayHarness.layerWithRegistry(
      { name },
      ProviderAdapterRegistry.layerFromAdapters([adapter]),
      { databaseLayer, runEffectWorker: true },
    ),
  );
  return ThreadManagementService.layer.pipe(
    Layer.provideMerge(baseLayer),
    Layer.provide(ServerSettings.ServerSettingsService.layerTest()),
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
        Effect.timeout("4 seconds"),
        Effect.catchTags({
          TimeoutError: () => Effect.die(`Timed out waiting for: ${label}`),
        }),
      ),
    ),
  );

it.live(
  "auto-dispatches new idle thread submit, drains busy→idle FIFO exactly once without auto-steering, and respects edit/cancel/explicit hold",
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const cwd = yield* fs.makeTempDirectoryScoped({ prefix: "t3-queue-auto-dispatch-core-" });
        const controllable = yield* makeControllableAdapter(cwd);
        const layer = makeHarnessLayer("queue-auto-dispatch-core", controllable.adapter);

        yield* Effect.gen(function* () {
          const orchestrator = yield* Orchestrator.OrchestratorV2;
          const projectId = ProjectId.make("project:queue-core");
          const threadId = ThreadId.make("thread:queue-core");

          yield* orchestrator.dispatch({
            type: "thread.create",
            commandId: CommandId.make("cmd:create"),
            threadId,
            projectId,
            title: "Queue auto-dispatch",
            modelSelection,
            runtimeMode: "full-access",
            interactionMode: "default",
            branch: null,
            worktreePath: cwd,
            createdBy: "user",
            creationSource: "web",
          });

          // 1. New idle thread submit (defer_start -> prepared-run.release) starts automatically without queueing.
          yield* orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make("cmd:msg-1"),
            threadId,
            messageId: MessageId.make("msg:1"),
            text: "First message on new thread",
            attachments: [],
            dispatchMode: { type: "defer_start" },
            createdBy: "user",
            creationSource: "web",
          });
          const preparing = yield* orchestrator.getThreadProjection(threadId);
          const run1 = preparing.runs[0]!;
          assert.equal(run1.status, "preparing");

          yield* orchestrator.dispatch({
            type: "prepared-run.release",
            commandId: CommandId.make("cmd:release-1"),
            threadId,
            runId: run1.id,
          });
          const turn1 = yield* controllable.takeStarted();
          assert.equal(turn1.text, "First message on new thread");

          // 2. While active, queue three follow-ups: edit #2, cancel #3, keep #4.
          yield* orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make("cmd:msg-2"),
            threadId,
            messageId: MessageId.make("msg:2"),
            text: "Second draft",
            attachments: [],
            dispatchMode: { type: "queue_after_active" },
            createdBy: "user",
            creationSource: "web",
          });
          yield* orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make("cmd:msg-3"),
            threadId,
            messageId: MessageId.make("msg:3"),
            text: "Cancel me",
            attachments: [],
            dispatchMode: { type: "queue_after_active" },
            createdBy: "user",
            creationSource: "web",
          });
          yield* orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make("cmd:msg-4"),
            threadId,
            messageId: MessageId.make("msg:4"),
            text: "Fourth FIFO",
            attachments: [],
            dispatchMode: { type: "queue_after_active" },
            createdBy: "user",
            creationSource: "web",
          });

          // Must NOT auto-steer while active run is running.
          assert.equal(controllable.steerCalls(), 0);
          const whileBusy = yield* orchestrator.getThreadProjection(threadId);
          const queuedRuns = whileBusy.runs.filter((run) => run.status === "queued");
          assert.equal(queuedRuns.length, 3);

          // Edit #2 and cancel #3 before #1 finishes.
          yield* orchestrator.dispatch({
            type: "queued-run.edit",
            commandId: CommandId.make("cmd:edit-2"),
            threadId,
            runId: queuedRuns[0]!.id,
            text: "Second edited",
            attachments: [],
          });
          yield* orchestrator.dispatch({
            type: "queued-run.cancel",
            commandId: CommandId.make("cmd:cancel-3"),
            threadId,
            runId: queuedRuns[1]!.id,
          });

          // Complete #1 -> #2 (with edited text) auto-dispatches without a second click.
          yield* turn1.complete;
          const turn2 = yield* controllable.takeStarted();
          assert.equal(turn2.text, "Second edited");
          assert.equal(controllable.steerCalls(), 0);

          // Complete #2 -> #4 auto-dispatches FIFO (cancelled #3 never runs).
          yield* turn2.complete;
          const turn4 = yield* controllable.takeStarted();
          assert.equal(turn4.text, "Fourth FIFO");

          // Explicit pause (run.interrupt with holdQueue: true) must NOT be overridden.
          yield* orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make("cmd:msg-5"),
            threadId,
            messageId: MessageId.make("msg:5"),
            text: "Held after explicit stop",
            attachments: [],
            dispatchMode: { type: "queue_after_active" },
            createdBy: "user",
            creationSource: "web",
          });
          const beforeStopProjection = yield* awaitThreadProjection(
            orchestrator,
            threadId,
            (projection) => projection.runs.some((run) => run.status === "running"),
            "run 4 running",
          );
          const runningRun = beforeStopProjection.runs.find((run) => run.status === "running");
          assert.isDefined(runningRun);
          yield* orchestrator.dispatch({
            type: "run.interrupt",
            commandId: CommandId.make("cmd:stop-hold"),
            threadId,
            runId: runningRun.id,
            holdQueue: true,
          });
          const afterStop = yield* awaitThreadProjection(
            orchestrator,
            threadId,
            (projection) =>
              projection.runs.find((run) => run.id === runningRun.id)?.status === "interrupted",
            "run 4 interrupted",
          );
          const heldRun = afterStop.runs.find((run) => run.status === "queued");
          assert.equal(heldRun?.queueHeld, true);
          yield* orchestrator.resumeQueuedRuns;
          assert.deepStrictEqual(controllable.startedTexts(), [
            "First message on new thread",
            "Second edited",
            "Fourth FIFO",
          ]);
        }).pipe(Effect.provide(layer));
      }).pipe(Effect.provide(NodeServices.layer)),
    ),
);

it.live(
  "auto-dispatches voice ingress FIFO on busy→idle, stays idempotent on replay, drains on queued-run.cancel readiness transition, and preserves explicit holds across reconnect",
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const cwd = yield* fs.makeTempDirectoryScoped({
          prefix: "t3-queue-auto-dispatch-readiness-",
        });
        const controllable = yield* makeControllableAdapter(cwd, {
          capabilities: {
            supportsActiveSteering: false,
            supportsSteeringByInterruptRestart: false,
          },
        });
        const layer = makeHarnessLayer("queue-auto-dispatch-readiness", controllable.adapter);

        yield* Effect.gen(function* () {
          const orchestrator = yield* Orchestrator.OrchestratorV2;
          const threads = yield* ThreadManagementService.ThreadManagementService;
          const projectId = ProjectId.make("project:queue-readiness");
          const threadId = ThreadId.make("thread:queue-readiness");

          yield* orchestrator.dispatch({
            type: "thread.create",
            commandId: CommandId.make("cmd:create-ready"),
            threadId,
            projectId,
            title: "Queue readiness",
            modelSelection,
            runtimeMode: "full-access",
            interactionMode: "default",
            branch: null,
            worktreePath: cwd,
            createdBy: "user",
            creationSource: "web",
          });

          // Voice ingress on an idle thread starts immediately; duplicate replay is idempotent.
          const voice = bindVoiceThreadWork(threads, { projectId, threadId });
          const voiceReceipt1 = yield* voice.submit("op-1", "Voice hello", modelSelection, "auto");
          const voiceReplay1 = yield* voice.submit("op-1", "Voice hello", modelSelection, "auto");
          assert.equal(voiceReceipt1.runId, voiceReplay1.runId);
          const voiceTurn1 = yield* controllable.takeStarted();
          assert.include(voiceTurn1.text, "Voice hello");

          // Queue two voice follow-ups while busy; busy→idle drains them strictly FIFO, exactly once.
          const voiceReceipt2 = yield* voice.submit(
            "op-2",
            "Voice second FIFO",
            modelSelection,
            "immediate",
          );
          const voiceReceipt3 = yield* voice.submit(
            "op-3",
            "Voice third FIFO",
            modelSelection,
            "immediate",
          );
          assert.equal(voiceReceipt2.status, "queued");
          assert.equal(voiceReceipt3.status, "queued");

          yield* voiceTurn1.complete;
          const voiceTurn2 = yield* controllable.takeStarted();
          assert.include(voiceTurn2.text, "Voice second FIFO");

          // Replaying the same voice op after dispatch/reconnect never duplicates the turn.
          const voiceReplay2 = yield* voice.submit(
            "op-2",
            "Voice second FIFO",
            modelSelection,
            "immediate",
          );
          assert.equal(voiceReplay2.runId, voiceReceipt2.runId);

          yield* voiceTurn2.complete;
          const voiceTurn3 = yield* controllable.takeStarted();
          assert.include(voiceTurn3.text, "Voice third FIFO");

          // Explicitly stop with holdQueue: true while a follow-up is queued.
          yield* orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make("cmd:msg-held"),
            threadId,
            messageId: MessageId.make("msg:ready-held"),
            text: "Must stay held across reconnect",
            attachments: [],
            dispatchMode: { type: "queue_after_active" },
            createdBy: "user",
            creationSource: "web",
          });
          yield* awaitThreadProjection(
            orchestrator,
            threadId,
            (projection) =>
              projection.runs.find((run) => run.id === voiceReceipt3.runId)?.status === "running",
            "voice turn 3 running",
          );
          yield* orchestrator.dispatch({
            type: "run.interrupt",
            commandId: CommandId.make("cmd:hold-3"),
            threadId,
            runId: voiceReceipt3.runId,
            holdQueue: true,
          });
          yield* awaitThreadProjection(
            orchestrator,
            threadId,
            (projection) =>
              projection.runs.find((run) => run.id === voiceReceipt3.runId)?.status ===
              "interrupted",
            "voice turn 3 interrupted",
          );

          // Reconnect recovery (resumeQueuedRuns) must NOT override explicit hold.
          yield* orchestrator.resumeQueuedRuns;
          assert.equal(controllable.startedTexts().length, 3);
        }).pipe(Effect.provide(layer));
      }).pipe(Effect.provide(NodeServices.layer)),
    ),
);

it.live(
  "does not skip active compaction and drains queued follow-up once compaction completes",
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const cwd = yield* fs.makeTempDirectoryScoped({
          prefix: "t3-queue-auto-dispatch-compaction-",
        });
        const controllable = yield* makeControllableAdapter(cwd);
        const layer = makeHarnessLayer("queue-auto-dispatch-compaction", controllable.adapter);

        yield* Effect.gen(function* () {
          const orchestrator = yield* Orchestrator.OrchestratorV2;
          const projectId = ProjectId.make("project:queue-compact");
          const threadId = ThreadId.make("thread:queue-compact");

          yield* orchestrator.dispatch({
            type: "thread.create",
            commandId: CommandId.make("cmd:create-compact"),
            threadId,
            projectId,
            title: "Compaction queue",
            modelSelection,
            runtimeMode: "full-access",
            interactionMode: "default",
            branch: null,
            worktreePath: cwd,
            createdBy: "user",
            creationSource: "web",
          });

          // Establish a native provider thread first so /compact runs natively.
          yield* orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make("cmd:seed"),
            threadId,
            messageId: MessageId.make("msg:seed"),
            text: "Seed turn",
            attachments: [],
            dispatchMode: { type: "start_immediately" },
            createdBy: "user",
            creationSource: "web",
          });
          const seedTurn = yield* controllable.takeStarted();
          yield* seedTurn.complete;
          yield* awaitThreadProjection(
            orchestrator,
            threadId,
            (projection) => projection.runs[0]?.status === "completed",
            "seed turn completed",
          );

          // Start /compact, then submit a follow-up with deliveryIntent: "auto".
          yield* orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make("cmd:compact"),
            threadId,
            messageId: MessageId.make("msg:compact"),
            text: "/compact",
            attachments: [],
            dispatchMode: { type: "start_immediately" },
            createdBy: "user",
            creationSource: "web",
          });
          const compactTurn = yield* controllable.takeStarted();
          assert.equal(compactTurn.text, "/compact");

          yield* orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make("cmd:after-compact"),
            threadId,
            messageId: MessageId.make("msg:after-compact"),
            text: "Follow-up after compact",
            attachments: [],
            deliveryIntent: "auto",
            dispatchMode: { type: "start_immediately" },
            createdBy: "user",
            creationSource: "web",
          });

          // Must queue behind compaction, never steer or skip compaction.
          assert.equal(controllable.steerCalls(), 0);
          const duringCompact = yield* orchestrator.getThreadProjection(threadId);
          assert.equal(duringCompact.runs.filter((run) => run.status === "queued").length, 1);

          // Once compaction finishes, the queued follow-up auto-dispatches cleanly.
          yield* compactTurn.complete;
          const followUpTurn = yield* controllable.takeStarted();
          assert.equal(followUpTurn.text, "Follow-up after compact");
          yield* followUpTurn.complete;
        }).pipe(Effect.provide(layer));
      }).pipe(Effect.provide(NodeServices.layer)),
    ),
);
