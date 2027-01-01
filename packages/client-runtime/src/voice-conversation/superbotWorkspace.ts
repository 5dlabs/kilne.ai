import type { EnvironmentThreadShell } from "../state/models.ts";
import { mSource, msg } from "gt-i18n";
import {
  formatComposerContextReference,
  superbotTaskContextRecord,
} from "@t3tools/shared/composerContextReferences";
import {
  isProviderNativeSubagentThread,
  type EnvironmentId,
  type OrchestrationMessageContext,
  type OrchestrationV2Run,
  type ScopedThreadRef,
  type ThreadId,
} from "@t3tools/contracts";

export type SuperbotWorkspaceThread = Pick<
  EnvironmentThreadShell,
  | "environmentId"
  | "id"
  | "title"
  | "archivedAt"
  | "deletedAt"
  | "updatedAt"
  | "providerInstanceId"
  | "modelSelection"
  | "latestRun"
  | "runtime"
  | "lineage"
> & {
  readonly source?: Pick<EnvironmentThreadShell["source"], "creationSource" | "lineage">;
};

export interface ResolvedSuperbotThreads<T extends SuperbotWorkspaceThread> {
  /** The dedicated Superbot super-thread when configured, or the active fallback thread. */
  readonly superbotThread: T | null;
  /** True when `superbotThread` comes from a configured `voiceRouterThreadId`. */
  readonly isDedicatedSuperThread: boolean;
  /** Unarchived T3 task threads eligible to watch in Superbot's progress pane. */
  readonly watchableThreads: ReadonlyArray<T>;
}

export type WatchedThreadPhase =
  | "waiting"
  | "running"
  | "starting"
  | "queued"
  | "failed"
  | "completed"
  | "idle";

export interface WatchedThreadProgress {
  readonly phase: WatchedThreadPhase;
  readonly phaseLabel: string;
  readonly isActive: boolean;
  readonly headline: string;
  readonly providerLabel: string;
  readonly queuedCount: number;
  readonly updatedLabel: string;
}

export interface WatchedThreadMessagePreview {
  readonly role: string;
  readonly text: string;
  readonly streaming?: boolean;
}

function isEligibleThread(thread: SuperbotWorkspaceThread): boolean {
  if (thread.archivedAt !== null || thread.deletedAt !== null) return false;
  if (thread.lineage.sideChat === true) return false;
  if (thread.source && isProviderNativeSubagentThread(thread.source)) return false;
  return true;
}

function threadPriorityRank(thread: SuperbotWorkspaceThread): number {
  const status = thread.runtime?.status ?? thread.latestRun?.status ?? "idle";
  if (status === "waiting") return 0;
  if (status === "running") return 1;
  if (status === "starting" || status === "preparing") return 2;
  if (status === "queued") return 3;
  return 4;
}

function compareWatchableThreads(a: SuperbotWorkspaceThread, b: SuperbotWorkspaceThread): number {
  const rankDiff = threadPriorityRank(a) - threadPriorityRank(b);
  if (rankDiff !== 0) return rankDiff;
  return b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id);
}

/**
 * Separates Superbot's persistent super-thread (`voiceRouterThreadId` when configured, otherwise
 * the active Superbot fallback) from the T3 task threads the user can watch for live progress.
 */
export function resolveSuperbotThreads<T extends SuperbotWorkspaceThread>(input: {
  readonly threads: ReadonlyArray<T>;
  readonly voiceRouterThreadIdsByEnv: ReadonlyMap<EnvironmentId, ThreadId | null>;
  readonly activeSuperbotRef?: ScopedThreadRef | null;
}): ResolvedSuperbotThreads<T> {
  const eligible = input.threads.filter(isEligibleThread);
  let superbotThread: T | null = null;
  let isDedicatedSuperThread = false;

  if (input.activeSuperbotRef) {
    const activeEnvRouterId =
      input.voiceRouterThreadIdsByEnv.get(input.activeSuperbotRef.environmentId) ?? null;
    if (activeEnvRouterId !== null) {
      const configured =
        eligible.find(
          (thread) =>
            thread.environmentId === input.activeSuperbotRef!.environmentId &&
            thread.id === activeEnvRouterId,
        ) ?? null;
      if (configured !== null) {
        superbotThread = configured;
        isDedicatedSuperThread = true;
      }
    }
  }

  if (superbotThread === null) {
    for (const [envId, routerId] of input.voiceRouterThreadIdsByEnv) {
      if (routerId === null) continue;
      const match =
        eligible.find((thread) => thread.environmentId === envId && thread.id === routerId) ?? null;
      if (match !== null) {
        superbotThread = match;
        isDedicatedSuperThread = true;
        break;
      }
    }
  }

  if (superbotThread === null && input.activeSuperbotRef) {
    superbotThread =
      eligible.find(
        (thread) =>
          thread.environmentId === input.activeSuperbotRef!.environmentId &&
          thread.id === input.activeSuperbotRef!.threadId,
      ) ?? null;
  }

  const watchableThreads = eligible
    .filter(
      (thread) =>
        superbotThread === null ||
        thread.environmentId !== superbotThread.environmentId ||
        thread.id !== superbotThread.id,
    )
    .sort(compareWatchableThreads);

  return {
    superbotThread,
    isDedicatedSuperThread,
    watchableThreads,
  };
}

function cleanPreviewText(raw: string): string {
  return raw
    .replace(/!?\[([^\]]*)\]\(t3-context:\/\/[^)]+\)/g, "$1")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/[*_#>]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function formatRelativeTimeCompact(iso: string, nowMs: number): string {
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) return "";
  const diffSec = Math.max(0, Math.floor((nowMs - parsed) / 1000));
  if (diffSec < 45) return mSource(msg("Just now"));
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDays = Math.floor(diffHr / 24);
  return `${diffDays}d ago`;
}

/**
 * Produces the shared live progress summary shown in both Desktop Popout and Mobile Superbot
 * when watching a T3 thread.
 */
export function summarizeWatchedThreadProgress(input: {
  readonly thread: SuperbotWorkspaceThread;
  readonly runs?: ReadonlyArray<Pick<OrchestrationV2Run, "id" | "status">> | null;
  readonly messages?: ReadonlyArray<WatchedThreadMessagePreview> | null;
  readonly pendingRequestCount?: number;
  readonly nowMs: number;
}): WatchedThreadProgress {
  const { thread } = input;
  const runtimeStatus = thread.runtime?.status ?? null;
  const latestStatus = thread.latestRun?.status ?? null;
  const pendingRequests = input.pendingRequestCount ?? 0;
  const queuedCount = (input.runs ?? []).filter((run) => run.status === "queued").length;

  let phase: WatchedThreadPhase = "idle";
  if (pendingRequests > 0 || runtimeStatus === "waiting" || latestStatus === "waiting") {
    phase = "waiting";
  } else if (runtimeStatus === "running" && !thread.latestRun?.turnEnded) {
    phase = "running";
  } else if (
    runtimeStatus === "preparing" ||
    runtimeStatus === "starting" ||
    latestStatus === "preparing" ||
    latestStatus === "starting"
  ) {
    phase = "starting";
  } else if (runtimeStatus === "queued" || latestStatus === "queued") {
    phase = "queued";
  } else if (thread.runtime?.lastError || latestStatus === "failed") {
    phase = "failed";
  } else if (latestStatus === "completed") {
    phase = "completed";
  }

  const phaseLabel: Record<WatchedThreadPhase, string> = {
    waiting: "Needs input",
    running: "Running",
    starting: "Starting",
    queued: "Queued",
    failed: "Failed",
    completed: "Done",
    idle: "Idle",
  };

  const latestAssistant = [...(input.messages ?? [])]
    .reverse()
    .find((message) => message.role === "assistant" && cleanPreviewText(message.text).length > 0);
  const assistantSnippet = latestAssistant
    ? cleanPreviewText(latestAssistant.text).slice(0, 140)
    : null;

  let headline: string;
  if (pendingRequests > 0) {
    headline =
      pendingRequests === 1
        ? "Waiting for your approval or answer."
        : `${pendingRequests} requests waiting for your input.`;
  } else if (phase === "failed") {
    headline = thread.runtime?.lastError?.trim() || "The latest run failed.";
  } else if (phase === "starting" && thread.latestRun?.providerStartingLabel) {
    headline = thread.latestRun.providerStartingLabel;
  } else if (phase === "running") {
    headline = assistantSnippet ?? "Working on the current turn…";
  } else if (phase === "waiting") {
    headline = assistantSnippet ?? "Waiting for your input.";
  } else if (phase === "queued") {
    headline = queuedCount > 1 ? `${queuedCount} turns queued to run.` : "Queued to start next.";
  } else if (assistantSnippet) {
    headline = assistantSnippet;
  } else if (phase === "completed") {
    headline = "Latest turn completed.";
  } else {
    headline = "No runs yet. Ready when you are.";
  }

  return {
    phase,
    phaseLabel: phaseLabel[phase],
    isActive:
      phase === "running" || phase === "waiting" || phase === "starting" || phase === "queued",
    headline,
    providerLabel: thread.runtime?.providerName ?? thread.providerInstanceId,
    queuedCount,
    updatedLabel: formatRelativeTimeCompact(thread.updatedAt, input.nowMs),
  };
}

/**
 * Attaches the watched T3 thread as an Option B implicit-context ThreadContextRecord when sending
 * a typed message to Superbot's super-thread, keeping the visible chat message clean with a native
 * thread chip.
 */
export function buildSuperbotMessageWithWatchedContext(input: {
  readonly text: string;
  readonly targetRef: ScopedThreadRef;
  readonly watched: {
    readonly environmentId: EnvironmentId;
    readonly threadId: ThreadId;
    readonly title: string;
  } | null;
}): {
  readonly text: string;
  readonly context: OrchestrationMessageContext | undefined;
} {
  const trimmed = input.text.trim();
  const { watched, targetRef } = input;
  if (
    !watched ||
    (watched.environmentId === targetRef.environmentId && watched.threadId === targetRef.threadId)
  ) {
    return { text: trimmed, context: undefined };
  }
  const record = superbotTaskContextRecord(
    { environmentId: watched.environmentId, threadId: watched.threadId },
    watched.title || "Watched thread",
  );
  return {
    text: `${trimmed}\n\n${formatComposerContextReference(record)}`,
    context: { version: 1, records: [record] },
  };
}
