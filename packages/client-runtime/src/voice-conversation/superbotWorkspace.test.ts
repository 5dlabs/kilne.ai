import {
  EnvironmentId,
  ProviderInstanceId,
  RunId,
  ThreadId,
  type ModelSelection,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";
import {
  buildSuperbotMessageWithWatchedContext,
  resolveSuperbotThreads,
  summarizeWatchedThreadProgress,
  type SuperbotWorkspaceThread,
} from "./superbotWorkspace.ts";

const ENV_A = EnvironmentId.make("env-a");
const ENV_B = EnvironmentId.make("env-b");

function makeThread(
  id: string,
  overrides: Partial<SuperbotWorkspaceThread> = {},
): SuperbotWorkspaceThread {
  return {
    environmentId: ENV_A,
    id: ThreadId.make(id),
    title: id,
    archivedAt: null,
    deletedAt: null,
    updatedAt: "2026-11-27T10:00:00.000Z",
    providerInstanceId: ProviderInstanceId.make("codex"),
    modelSelection: {
      instanceId: ProviderInstanceId.make("codex"),
      model: "gpt-5.4",
    } as ModelSelection,
    latestRun: null,
    runtime: null,
    lineage: {
      parentThreadId: null,
      relationshipToParent: null,
      rootThreadId: ThreadId.make(id),
      sideChat: false,
    },
    ...overrides,
  };
}

describe("resolveSuperbotThreads", () => {
  it("separates the configured voiceRouterThreadId super-thread and sorts watchable threads by live priority", () => {
    const superbot = makeThread("thread-superbot", {
      title: "Superbot",
      updatedAt: "2026-11-27T12:00:00.000Z",
    });
    const idleRecent = makeThread("thread-idle-new", {
      title: "Idle recent",
      updatedAt: "2026-11-27T11:30:00.000Z",
    });
    const idleOld = makeThread("thread-idle-old", {
      title: "Idle old",
      updatedAt: "2026-11-27T09:00:00.000Z",
    });
    const running = makeThread("thread-running", {
      title: "Running build",
      updatedAt: "2026-11-27T08:00:00.000Z",
      runtime: {
        status: "running",
        activeRunId: RunId.make("run-1"),
        providerInstanceId: ProviderInstanceId.make("codex"),
        providerName: "codex",
        lastError: null,
        updatedAt: "2026-11-27T08:00:00.000Z",
      },
    });
    const waiting = makeThread("thread-waiting", {
      title: "Needs approval",
      updatedAt: "2026-11-27T07:00:00.000Z",
      runtime: {
        status: "waiting",
        activeRunId: RunId.make("run-2"),
        providerInstanceId: ProviderInstanceId.make("codex"),
        providerName: "codex",
        lastError: null,
        updatedAt: "2026-11-27T07:00:00.000Z",
      },
    });
    const starting = makeThread("thread-starting", {
      title: "Starting worker",
      updatedAt: "2026-11-27T06:00:00.000Z",
      runtime: {
        status: "starting",
        activeRunId: RunId.make("run-3"),
        providerInstanceId: ProviderInstanceId.make("codex"),
        providerName: "codex",
        lastError: null,
        updatedAt: "2026-11-27T06:00:00.000Z",
      },
    });
    const archived = makeThread("thread-archived", {
      archivedAt: "2026-11-27T12:00:00.000Z",
    });
    const sideChat = makeThread("thread-side", {
      lineage: {
        parentThreadId: ThreadId.make("thread-running"),
        relationshipToParent: "fork",
        rootThreadId: ThreadId.make("thread-running"),
        sideChat: true,
      },
    });

    const result = resolveSuperbotThreads({
      threads: [idleOld, archived, sideChat, starting, idleRecent, running, superbot, waiting],
      voiceRouterThreadIdsByEnv: new Map([[ENV_A, ThreadId.make("thread-superbot")]]),
    });

    expect(result.isDedicatedSuperThread).toBe(true);
    expect(result.superbotThread?.id).toBe("thread-superbot");
    expect(result.watchableThreads.map((t) => t.id)).toEqual([
      "thread-waiting",
      "thread-running",
      "thread-starting",
      "thread-idle-new",
      "thread-idle-old",
    ]);
  });

  it("falls back to activeSuperbotRef when no voiceRouterThreadId is configured", () => {
    const t1 = makeThread("thread-1", { environmentId: ENV_A });
    const t2 = makeThread("thread-2", { environmentId: ENV_B });
    const result = resolveSuperbotThreads({
      threads: [t1, t2],
      voiceRouterThreadIdsByEnv: new Map([[ENV_A, null]]),
      activeSuperbotRef: { environmentId: ENV_A, threadId: ThreadId.make("thread-1") },
    });
    expect(result.isDedicatedSuperThread).toBe(false);
    expect(result.superbotThread?.id).toBe("thread-1");
    expect(result.watchableThreads.map((t) => t.id)).toEqual(["thread-2"]);
  });
});

describe("summarizeWatchedThreadProgress", () => {
  const nowMs = Date.parse("2026-11-27T10:05:00.000Z");

  it("reports waiting when pending requests exist", () => {
    const thread = makeThread("thread-1", {
      updatedAt: "2026-11-27T10:03:00.000Z",
      runtime: {
        status: "running",
        activeRunId: RunId.make("run-1"),
        providerInstanceId: ProviderInstanceId.make("claude"),
        providerName: "claude",
        lastError: null,
        updatedAt: "2026-11-27T10:03:00.000Z",
      },
    });
    const summary = summarizeWatchedThreadProgress({
      thread,
      pendingRequestCount: 2,
      nowMs,
    });
    expect(summary).toMatchObject({
      phase: "waiting",
      phaseLabel: "Needs input",
      isActive: true,
      headline: "2 requests waiting for your input.",
      providerLabel: "claude",
      updatedLabel: "2m ago",
    });
  });

  it("extracts a clean latest assistant snippet while running", () => {
    const thread = makeThread("thread-1", {
      updatedAt: "2026-11-27T10:04:40.000Z",
      runtime: {
        status: "running",
        activeRunId: RunId.make("run-1"),
        providerInstanceId: ProviderInstanceId.make("codex"),
        providerName: "codex",
        lastError: null,
        updatedAt: "2026-11-27T10:04:40.000Z",
      },
    });
    const summary = summarizeWatchedThreadProgress({
      thread,
      runs: [
        { id: "r1" as never, status: "running" },
        { id: "r2" as never, status: "queued" },
      ],
      messages: [
        { role: "user", text: "Fix tests" },
        {
          role: "assistant",
          text: "Running `vitest` on [Server](t3-context://v1/file/ctx_1) now.",
        },
      ],
      nowMs,
    });
    expect(summary).toMatchObject({
      phase: "running",
      phaseLabel: "Running",
      isActive: true,
      headline: "Running vitest on Server now.",
      queuedCount: 1,
      updatedLabel: "Just now",
    });
  });

  it("surfaces runtime errors when failed", () => {
    const thread = makeThread("thread-1", {
      runtime: {
        status: "failed",
        activeRunId: null,
        providerInstanceId: ProviderInstanceId.make("codex"),
        providerName: "codex",
        lastError: "Provider timed out.",
        updatedAt: "2026-11-27T10:00:00.000Z",
      },
    });
    const summary = summarizeWatchedThreadProgress({ thread, nowMs });
    expect(summary).toMatchObject({
      phase: "failed",
      phaseLabel: "Failed",
      isActive: false,
      headline: "Provider timed out.",
    });
  });
});

describe("buildSuperbotMessageWithWatchedContext", () => {
  it("attaches a watched ThreadContextRecord when watching a different thread", () => {
    const built = buildSuperbotMessageWithWatchedContext({
      text: "  Pause that for a minute  ",
      targetRef: { environmentId: ENV_A, threadId: ThreadId.make("thread-superbot") },
      watched: {
        environmentId: ENV_A,
        threadId: ThreadId.make("thread-deploy"),
        title: "Deploy API",
      },
    });

    expect(built.context?.version).toBe(1);
    expect(built.context?.records).toHaveLength(1);
    expect(built.context?.records[0]).toMatchObject({
      kind: "thread",
      scopeMode: "superbot-task",
      environmentId: ENV_A,
      threadId: "thread-deploy",
      title: "Deploy API",
    });
    expect(built.text).toContain("Pause that for a minute");
    expect(built.text).toContain("t3-context://v1/thread/");
  });

  it("omits watched context when unfocused or watching the same target thread", () => {
    const targetRef = { environmentId: ENV_A, threadId: ThreadId.make("thread-superbot") };
    expect(
      buildSuperbotMessageWithWatchedContext({ text: "Status?", targetRef, watched: null }),
    ).toEqual({ text: "Status?", context: undefined });
    expect(
      buildSuperbotMessageWithWatchedContext({
        text: "Status?",
        targetRef,
        watched: { ...targetRef, title: "Superbot" },
      }),
    ).toEqual({ text: "Status?", context: undefined });
  });
});
