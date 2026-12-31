import { AuthOrchestrationOperateScope, AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import {
  CommandId,
  EnvironmentId,
  MessageId,
  ProjectId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import { type OrchestrationProjectShell } from "@t3tools/contracts/orchestrationProject";
import { type OrchestrationV2ThreadShell } from "@t3tools/contracts/orchestrationV2";
import {
  projectComposerContextForProvider,
  superbotTaskContextRecord,
} from "@t3tools/shared/composerContextReferences";
import { it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { describe, expect, vi } from "vite-plus/test";
import * as ServerConfig from "../config.ts";
import * as DocumentText from "../provider/DocumentText.ts";
import { ServerEnvironment } from "../environment/ServerEnvironment.ts";
import * as ProjectStore from "./ProjectStore.ts";
import {
  resolveMessageSuperbotTaskContext,
  SuperbotTaskContextError,
} from "./SuperbotTaskContext.ts";
import * as ThreadManagement from "./ThreadManagementService.ts";
import * as ThreadMessageIntake from "./ThreadMessageIntake.ts";

const LOCAL_ENV = EnvironmentId.make("env:local-dev");
const OTHER_ENV = EnvironmentId.make("env:other-account");
const PROJECT_A = ProjectId.make("project:alpha");
const PROJECT_B = ProjectId.make("project:beta");
const SUPERBOT_THREAD = ThreadId.make("thread:superbot-durable");
const TASK_A = ThreadId.make("thread:task-a");
const TASK_B = ThreadId.make("thread:task-b");
const ARCHIVED_TASK = ThreadId.make("thread:task-archived");
const DELETED_TASK = ThreadId.make("thread:task-deleted");
const SIDECHAT_TASK = ThreadId.make("thread:task-sidechat");
const SUBAGENT_TASK = ThreadId.make("thread:task-subagent");
const ORPHAN_PROJECT_TASK = ThreadId.make("thread:task-orphan-project");
const SECRET_TASK = ThreadId.make("thread:task-secret");

const NOW = DateTime.makeUnsafe("2026-11-26T20:00:00.000Z");

function makeShell(
  overrides: Partial<OrchestrationV2ThreadShell> & {
    readonly id: ThreadId;
    readonly projectId: ProjectId;
    readonly title: string;
  },
): OrchestrationV2ThreadShell {
  return {
    providerInstanceId: "codex" as never,
    modelSelection: { provider: "codex", model: "gpt-5" } as never,
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: "main",
    worktreePath: null,
    lineage: {
      rootThreadId: overrides.id,
      parentThreadId: null,
      parentTurnId: null,
      depth: 0,
      relation: "root",
      sideChat: false,
      providerNativeSubagent: false,
    } as never,
    forkedFrom: null,
    activeProviderThreadId: null,
    latestRunId: null,
    activeRunId: null,
    status: "running",
    pendingRuntimeRequest: null,
    latestVisibleMessage: null,
    latestUserMessageAt: null,
    hasActionableProposedPlan: false,
    pendingBackgroundTasks: [],
    providerInstanceHistory: [],
    itemCount: 2,
    visibleItemCount: 2,
    createdAt: NOW,
    updatedAt: NOW,
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    deletedAt: null,
    createdBy: "user",
    creationSource: "web",
    ...overrides,
  } as OrchestrationV2ThreadShell;
}

function makeHarness() {
  const shells = new Map<ThreadId, OrchestrationV2ThreadShell>([
    [
      SUPERBOT_THREAD,
      makeShell({
        id: SUPERBOT_THREAD,
        projectId: PROJECT_A,
        title: "Superbot Main",
        status: "idle",
      }),
    ],
    [
      TASK_A,
      makeShell({
        id: TASK_A,
        projectId: PROJECT_A,
        title: "Deploy API gateway",
        status: "running",
        branch: "feat/gateway",
      }),
    ],
    [
      TASK_B,
      makeShell({
        id: TASK_B,
        projectId: PROJECT_B,
        title: "Migrate billing schema",
        status: "completed",
        branch: "feat/billing",
        pendingRuntimeRequest: {
          requestId: "req-1" as never,
          kind: "permission",
          createdAt: NOW,
        } as never,
      }),
    ],
    [
      ARCHIVED_TASK,
      makeShell({
        id: ARCHIVED_TASK,
        projectId: PROJECT_A,
        title: "Archived cleanup",
        status: "completed",
        archivedAt: NOW,
      }),
    ],
    [
      DELETED_TASK,
      makeShell({
        id: DELETED_TASK,
        projectId: PROJECT_A,
        title: "Deleted task",
        status: "completed",
        deletedAt: NOW,
      }),
    ],
    [
      SIDECHAT_TASK,
      makeShell({
        id: SIDECHAT_TASK,
        projectId: PROJECT_A,
        title: "Side chat",
        status: "idle",
        lineage: {
          rootThreadId: TASK_A,
          parentThreadId: TASK_A,
          parentTurnId: null,
          depth: 1,
          relation: "child",
          sideChat: true,
        } as never,
      }),
    ],
    [
      SUBAGENT_TASK,
      makeShell({
        id: SUBAGENT_TASK,
        projectId: PROJECT_A,
        title: "Internal subagent",
        status: "running",
        creationSource: "provider",
        lineage: {
          rootThreadId: TASK_A,
          parentThreadId: TASK_A,
          parentTurnId: null,
          depth: 1,
          relationshipToParent: "subagent",
        } as never,
      }),
    ],
    [
      ORPHAN_PROJECT_TASK,
      makeShell({
        id: ORPHAN_PROJECT_TASK,
        projectId: ProjectId.make("project:deleted-workspace"),
        title: "Orphaned workspace task",
        status: "idle",
      }),
    ],
    [
      SECRET_TASK,
      makeShell({
        id: SECRET_TASK,
        projectId: PROJECT_A,
        title: "Rotate keys",
        status: "completed",
      }),
    ],
  ]);

  const assistantMessages = new Map<ThreadId, string>([
    [TASK_A, "Built gateway image and running smoke checks on staging."],
    [TASK_B, "Prepared billing migration script; awaiting approval before apply."],
    [SECRET_TASK, "Found token sk-live-1234567890abcdefghijklmnop in env file."],
  ]);

  const activeProjects = new Map<ProjectId, OrchestrationProjectShell>([
    [PROJECT_A, { id: PROJECT_A, name: "Alpha", workspaceRoot: "/tmp/alpha" } as never],
    [PROJECT_B, { id: PROJECT_B, name: "Beta", workspaceRoot: "/tmp/beta" } as never],
  ]);

  const dispatchSpy = vi.fn((command: unknown) =>
    Effect.succeed({ sequence: 1, replayed: false, storedEvents: [], command } as never),
  );
  const sendToThreadSpy = vi.fn();

  const layer = Layer.mergeAll(
    Layer.succeed(ServerEnvironment, {
      getEnvironmentId: Effect.succeed(LOCAL_ENV),
      getDescriptor: Effect.die("unused"),
    }),
    Layer.succeed(ServerConfig.ServerConfig, {
      attachmentsDir: "/tmp/t3-test-attachments",
    } as never),
    Layer.succeed(FileSystem.FileSystem, {} as never),
    Layer.succeed(DocumentText.DocumentText, {} as never),
    Layer.succeed(ProjectStore.ProjectStoreV2, {
      getShell: (projectId: ProjectId) =>
        Effect.succeed(Option.fromUndefinedOr(activeProjects.get(projectId))),
    } as never),
    Layer.succeed(ThreadManagement.ThreadManagementService, {
      getThreadShell: (threadId: ThreadId) => Effect.succeed(shells.get(threadId) ?? null),
      getProjectThreadRecords: (target: { projectId: ProjectId; threadId: ThreadId }) => {
        const text = assistantMessages.get(target.threadId);
        return Effect.succeed({
          messages: text
            ? [{ id: MessageId.make("msg-a"), role: "assistant", text, streaming: false }]
            : [],
        } as never);
      },
      dispatch: dispatchSpy,
      sendToThread: sendToThreadSpy,
    } as never),
  );

  return { layer, dispatchSpy, sendToThreadSpy };
}

describe("SuperbotTaskContext server-side authorization & bounded projection", () => {
  it.effect(
    "switches between two authorized threads so each request carries only the intended thread's bounded server-verified context",
    () =>
      Effect.gen(function* () {
        const { layer, dispatchSpy, sendToThreadSpy } = makeHarness();

        const recordA = superbotTaskContextRecord(
          { environmentId: LOCAL_ENV, threadId: TASK_A },
          "Spoofed Client Title A",
        );
        const recordB = superbotTaskContextRecord(
          { environmentId: LOCAL_ENV, threadId: TASK_B },
          "Spoofed Client Title B",
        );

        const resolvedA = yield* resolveMessageSuperbotTaskContext({
          context: {
            version: 1,
            records: [
              {
                ...recordA,
                // Client attempts to spoof summary data; server must overwrite it.
                taskSummary: {
                  status: "completed",
                  progressLabel: "Spoofed Done",
                  updatedAt: "1999-01-01T00:00:00.000Z",
                  latestSummary: "Forged client summary",
                },
              },
            ],
          },
          callerScopes: [AuthOrchestrationReadScope, AuthOrchestrationOperateScope],
          targetThreadId: SUPERBOT_THREAD,
        }).pipe(Effect.provide(layer));

        const projectedA = projectComposerContextForProvider({
          text: "What is the status of this task?",
          records: resolvedA?.records ?? [],
        });

        expect(projectedA).toContain("What is the status of this task?");
        expect(projectedA).toContain("title: Deploy API gateway");
        expect(projectedA).toContain(`threadId: ${TASK_A}`);
        expect(projectedA).toContain("status: running (Running)");
        expect(projectedA).toContain("branch: feat/gateway");
        expect(projectedA).toContain("Built gateway image and running smoke checks on staging.");
        expect(projectedA).not.toContain("Spoofed Client Title A");
        expect(projectedA).not.toContain("Forged client summary");
        expect(projectedA).not.toContain("Migrate billing schema");
        expect(projectedA).not.toContain(TASK_B);

        const resolvedB = yield* resolveMessageSuperbotTaskContext({
          context: { version: 1, records: [recordB] },
          callerScopes: [AuthOrchestrationReadScope, AuthOrchestrationOperateScope],
          targetThreadId: SUPERBOT_THREAD,
        }).pipe(Effect.provide(layer));

        const projectedB = projectComposerContextForProvider({
          text: "Anything waiting on me here?",
          records: resolvedB?.records ?? [],
        });

        expect(projectedB).toContain("title: Migrate billing schema");
        expect(projectedB).toContain(`threadId: ${TASK_B}`);
        expect(projectedB).toContain("Needs approval");
        expect(projectedB).toContain("attention: pending approval");
        expect(projectedB).toContain(
          "Prepared billing migration script; awaiting approval before apply.",
        );
        expect(projectedB).not.toContain("Deploy API gateway");
        expect(projectedB).not.toContain(TASK_A);

        // Strictly read-only: resolving task context never dispatches or sends to any task thread.
        expect(dispatchSpy).not.toHaveBeenCalled();
        expect(sendToThreadSpy).not.toHaveBeenCalled();
      }),
  );

  it.effect("passes through cleanly when no task thread is selected", () =>
    Effect.gen(function* () {
      const { layer } = makeHarness();
      const resolved = yield* resolveMessageSuperbotTaskContext({
        context: undefined,
        callerScopes: [AuthOrchestrationReadScope],
        targetThreadId: SUPERBOT_THREAD,
      }).pipe(Effect.provide(layer));
      expect(resolved).toBeUndefined();
      expect(
        projectComposerContextForProvider({ text: "Just chatting with Superbot.", records: [] }),
      ).toBe("Just chatting with Superbot.");
    }),
  );

  it.effect(
    "rejects unauthorized callers missing AuthOrchestrationReadScope and never leaks task data",
    () =>
      Effect.gen(function* () {
        const { layer } = makeHarness();
        const record = superbotTaskContextRecord(
          { environmentId: LOCAL_ENV, threadId: TASK_A },
          "Deploy API gateway",
        );

        for (const callerScopes of [undefined, [], [AuthOrchestrationOperateScope]]) {
          const exit = yield* Effect.exit(
            resolveMessageSuperbotTaskContext({
              context: { version: 1, records: [record] },
              callerScopes,
              targetThreadId: SUPERBOT_THREAD,
            }).pipe(Effect.provide(layer)),
          );
          expect(Exit.isFailure(exit)).toBe(true);
          if (Exit.isFailure(exit)) {
            const failure = exit.cause.reasons.find((reason) => reason._tag === "Fail")?.error;
            expect(failure).toBeInstanceOf(SuperbotTaskContextError);
            expect((failure as SuperbotTaskContextError).reason).toBe("unauthorized");
            expect((failure as SuperbotTaskContextError).detail).not.toContain(
              "Deploy API gateway",
            );
          }
        }
      }),
  );

  it.effect(
    "rejects cross-environment, guest, multi-context, archived, deleted, missing, side-chat, subagent, and missing-workspace threads",
    () =>
      Effect.gen(function* () {
        const { layer } = makeHarness();
        const scopes = [AuthOrchestrationReadScope, AuthOrchestrationOperateScope];

        const cases: ReadonlyArray<{
          readonly name: string;
          readonly input: Parameters<typeof resolveMessageSuperbotTaskContext>[0];
          readonly expectedReason: SuperbotTaskContextError["reason"];
        }> = [
          {
            name: "cross-environment thread",
            input: {
              context: {
                version: 1,
                records: [
                  superbotTaskContextRecord({ environmentId: OTHER_ENV, threadId: TASK_A }, "X"),
                ],
              },
              callerScopes: scopes,
            },
            expectedReason: "cross-environment",
          },
          {
            name: "guest message with superbot-task context",
            input: {
              context: {
                version: 1,
                records: [
                  superbotTaskContextRecord({ environmentId: LOCAL_ENV, threadId: TASK_A }, "X"),
                ],
              },
              guestMessageId: "guest-msg-1",
              callerScopes: scopes,
            },
            expectedReason: "guest-not-allowed",
          },
          {
            name: "multiple superbot-task records in one message",
            input: {
              context: {
                version: 1,
                records: [
                  superbotTaskContextRecord({ environmentId: LOCAL_ENV, threadId: TASK_A }, "A"),
                  superbotTaskContextRecord({ environmentId: LOCAL_ENV, threadId: TASK_B }, "B"),
                ],
              },
              callerScopes: scopes,
            },
            expectedReason: "multiple-task-contexts",
          },
          {
            name: "archived task thread",
            input: {
              context: {
                version: 1,
                records: [
                  superbotTaskContextRecord(
                    { environmentId: LOCAL_ENV, threadId: ARCHIVED_TASK },
                    "A",
                  ),
                ],
              },
              callerScopes: scopes,
            },
            expectedReason: "archived",
          },
          {
            name: "deleted task thread",
            input: {
              context: {
                version: 1,
                records: [
                  superbotTaskContextRecord(
                    { environmentId: LOCAL_ENV, threadId: DELETED_TASK },
                    "D",
                  ),
                ],
              },
              callerScopes: scopes,
            },
            expectedReason: "unavailable",
          },
          {
            name: "unknown thread id",
            input: {
              context: {
                version: 1,
                records: [
                  superbotTaskContextRecord(
                    { environmentId: LOCAL_ENV, threadId: ThreadId.make("thread:does-not-exist") },
                    "Missing",
                  ),
                ],
              },
              callerScopes: scopes,
            },
            expectedReason: "unavailable",
          },
          {
            name: "side-chat thread",
            input: {
              context: {
                version: 1,
                records: [
                  superbotTaskContextRecord(
                    { environmentId: LOCAL_ENV, threadId: SIDECHAT_TASK },
                    "S",
                  ),
                ],
              },
              callerScopes: scopes,
            },
            expectedReason: "ineligible",
          },
          {
            name: "provider-native subagent thread",
            input: {
              context: {
                version: 1,
                records: [
                  superbotTaskContextRecord(
                    { environmentId: LOCAL_ENV, threadId: SUBAGENT_TASK },
                    "Sub",
                  ),
                ],
              },
              callerScopes: scopes,
            },
            expectedReason: "ineligible",
          },
          {
            name: "deleted/missing workspace project",
            input: {
              context: {
                version: 1,
                records: [
                  superbotTaskContextRecord(
                    { environmentId: LOCAL_ENV, threadId: ORPHAN_PROJECT_TASK },
                    "Orphan",
                  ),
                ],
              },
              callerScopes: scopes,
            },
            expectedReason: "workspace-unavailable",
          },
        ];

        for (const testCase of cases) {
          const exit = yield* Effect.exit(
            resolveMessageSuperbotTaskContext(testCase.input).pipe(Effect.provide(layer)),
          );
          expect(Exit.isFailure(exit), testCase.name).toBe(true);
          if (Exit.isFailure(exit)) {
            const failure = exit.cause.reasons.find((reason) => reason._tag === "Fail")?.error;
            expect(failure, testCase.name).toBeInstanceOf(SuperbotTaskContextError);
            expect((failure as SuperbotTaskContextError).reason, testCase.name).toBe(
              testCase.expectedReason,
            );
          }
        }
      }),
  );

  it.effect("redacts secret-like assistant excerpts before attaching bounded task context", () =>
    Effect.gen(function* () {
      const { layer } = makeHarness();
      const resolved = yield* resolveMessageSuperbotTaskContext({
        context: {
          version: 1,
          records: [
            superbotTaskContextRecord({ environmentId: LOCAL_ENV, threadId: SECRET_TASK }, "Keys"),
          ],
        },
        callerScopes: [AuthOrchestrationReadScope],
      }).pipe(Effect.provide(layer));

      const projected = projectComposerContextForProvider({
        text: "Did rotation finish?",
        records: resolved?.records ?? [],
      });
      expect(projected).toContain("latestProgress:\n  [redacted]");
      expect(projected).not.toContain("sk-live-1234567890");
    }),
  );

  it.effect(
    "enforces authorization through ThreadMessageIntake.dispatchCommand and keeps Superbot thread separate from task threads during concurrent turns",
    () =>
      Effect.gen(function* () {
        const { layer, dispatchSpy } = makeHarness();

        // Turn 1 with Task A and Turn 2 with Task B dispatched concurrently to the SAME Superbot thread.
        yield* Effect.all(
          [
            ThreadMessageIntake.dispatchCommand(
              {
                type: "message.dispatch",
                commandId: CommandId.make("cmd-turn-1"),
                threadId: SUPERBOT_THREAD,
                messageId: MessageId.make("msg-turn-1"),
                text: "Check gateway status",
                attachments: [],
                context: {
                  version: 1,
                  records: [
                    superbotTaskContextRecord(
                      { environmentId: LOCAL_ENV, threadId: TASK_A },
                      "Gateway",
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
            ).pipe(Effect.provide(layer)),
            ThreadMessageIntake.dispatchCommand(
              {
                type: "message.dispatch",
                commandId: CommandId.make("cmd-turn-2"),
                threadId: SUPERBOT_THREAD,
                messageId: MessageId.make("msg-turn-2"),
                text: "Check billing status",
                attachments: [],
                context: {
                  version: 1,
                  records: [
                    superbotTaskContextRecord(
                      { environmentId: LOCAL_ENV, threadId: TASK_B },
                      "Billing",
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
            ).pipe(Effect.provide(layer)),
          ],
          { concurrency: "unbounded" },
        );

        expect(dispatchSpy).toHaveBeenCalledTimes(2);
        const dispatched = dispatchSpy.mock.calls.map(
          (call) =>
            call[0] as {
              threadId: ThreadId;
              text: string;
              context?: { records: ReadonlyArray<Record<string, unknown>> };
            },
        );

        // Both messages went to the ONE durable Superbot thread, never to Task A or Task B.
        expect(dispatched.map((cmd) => cmd.threadId)).toEqual([SUPERBOT_THREAD, SUPERBOT_THREAD]);
        const turn1 = dispatched.find((cmd) => cmd.text === "Check gateway status")!;
        const turn2 = dispatched.find((cmd) => cmd.text === "Check billing status")!;

        expect(turn1.context?.records).toHaveLength(1);
        expect(turn1.context?.records[0]).toMatchObject({
          threadId: TASK_A,
          title: "Deploy API gateway",
          scopeMode: "superbot-task",
        });

        expect(turn2.context?.records).toHaveLength(1);
        expect(turn2.context?.records[0]).toMatchObject({
          threadId: TASK_B,
          title: "Migrate billing schema",
          scopeMode: "superbot-task",
        });
      }),
  );
});
