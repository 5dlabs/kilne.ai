import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import type {
  OrchestrationV2ThreadProjection,
  OrchestrationV2TurnItem,
  ProjectId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { msg, part, plural } from "gt-react-native";

import { m } from "../../../i18n/messages";
import { scopedThreadKey } from "../../../lib/scopedEntities";
import { classifyNonHumanTranscriptBlockReason } from "./superbotMobileConversation.logic";
import {
  formatRelativeTimeCompact,
  summarizeWatchedThreadProgress,
  type WatchedThreadPhase,
} from "../superbotWorkspace.logic";

export interface SuperbotProjectThreadEntry {
  readonly key: string;
  readonly thread: EnvironmentThreadShell;
  readonly title: string;
  readonly phase: WatchedThreadPhase;
  readonly phaseLabel: string;
  readonly isRunning: boolean;
  readonly updatedLabel: string;
}

export interface SuperbotProjectScope {
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly activeProject: EnvironmentProject | null;
  readonly activeProjectName: string;
  readonly threads: ReadonlyArray<SuperbotProjectThreadEntry>;
  readonly runningCount: number;
  readonly runningSummaryLabel: string;
  readonly selectedEntry: SuperbotProjectThreadEntry | null;
}

function isRunningPhase(phase: WatchedThreadPhase): boolean {
  return phase === "running" || phase === "waiting" || phase === "starting" || phase === "queued";
}

function compactStatusLabel(phase: WatchedThreadPhase): string {
  switch (phase) {
    case "running":
      return m(msg("Running"));
    case "waiting":
      return m(msg("Waiting"));
    case "starting":
      return m(msg("Starting"));
    case "queued":
      return m(msg("Queued"));
    case "failed":
      return m(msg("Failed"));
    case "completed":
      return m(msg("Complete"));
    case "idle":
      return m(msg("Idle"));
  }
}

/**
 * Derives the Project → Work Thread scope and project-scoped running count from actual
 * environment projects and watchable thread shells. Never uses synthetic/mock threads.
 */
export function deriveSuperbotProjectScope(input: {
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly watchableThreads: ReadonlyArray<EnvironmentThreadShell>;
  readonly selectedProjectId: ProjectId | null;
  readonly fallbackProjectId?: ProjectId | null;
  readonly watchedKey: string | null;
  readonly nowMs: number;
}): SuperbotProjectScope {
  const { projects, watchableThreads, nowMs } = input;
  const watchedFromAll =
    input.watchedKey !== null
      ? (watchableThreads.find(
          (thread) => scopedThreadKey(thread.environmentId, thread.id) === input.watchedKey,
        ) ?? null)
      : null;

  const explicitProject =
    input.selectedProjectId !== null
      ? (projects.find((project) => project.id === input.selectedProjectId) ?? null)
      : null;
  const fallbackProject =
    input.fallbackProjectId !== undefined && input.fallbackProjectId !== null
      ? (projects.find((project) => project.id === input.fallbackProjectId) ?? null)
      : null;
  const watchedProject =
    watchedFromAll !== null
      ? (projects.find((project) => project.id === watchedFromAll.projectId) ?? null)
      : null;

  const activeProject =
    explicitProject ??
    watchedProject ??
    fallbackProject ??
    projects.find((project) =>
      watchableThreads.some((thread) => thread.projectId === project.id),
    ) ??
    projects[0] ??
    null;

  const scopedThreads = activeProject
    ? watchableThreads.filter((thread) => thread.projectId === activeProject.id)
    : watchableThreads;

  const entries: SuperbotProjectThreadEntry[] = scopedThreads.map((thread) => {
    const progress = summarizeWatchedThreadProgress({
      thread,
      pendingRequestCount: thread.hasPendingApprovals || thread.hasPendingUserInput ? 1 : 0,
      nowMs,
    });
    return {
      key: scopedThreadKey(thread.environmentId, thread.id),
      thread,
      title: thread.title.trim() || m(msg("Untitled thread")),
      phase: progress.phase,
      phaseLabel: compactStatusLabel(progress.phase),
      isRunning: isRunningPhase(progress.phase),
      updatedLabel: progress.updatedLabel,
    };
  });

  const runningCount = entries.filter((entry) => entry.isRunning).length;
  const runningSummaryLabel =
    runningCount === 0
      ? entries.length === 0
        ? m(msg("No threads"))
        : m(msg("All idle"))
      : m(
          msg`${plural(
            { count: runningCount },
            {
              one: part`${{ count: runningCount }} thread running`,
              other: part`${{ count: runningCount }} threads running`,
            },
          )}`,
        );

  const selectedEntry =
    (input.watchedKey !== null
      ? (entries.find((entry) => entry.key === input.watchedKey) ?? null)
      : null) ??
    entries.find((entry) => entry.isRunning) ??
    entries[0] ??
    null;

  return {
    projects,
    activeProject,
    activeProjectName: activeProject?.title.trim() || m(msg("All projects")),
    threads: entries,
    runningCount,
    runningSummaryLabel,
    selectedEntry,
  };
}

export type SuperbotFeedEventTone = "neutral" | "active" | "warning" | "error";

export interface SuperbotThreadUpdateEvent {
  readonly id: string;
  readonly badge: string;
  readonly summary: string;
  readonly detail: string | null;
  readonly tone: SuperbotFeedEventTone;
  readonly createdAt: string;
  readonly timeLabel: string;
}

export interface SuperbotThreadUpdateFeed {
  readonly threadKey: string | null;
  readonly threadTitle: string | null;
  readonly headline: string;
  readonly latestTimeLabel: string;
  readonly events: ReadonlyArray<SuperbotThreadUpdateEvent>;
  readonly totalEventCount: number;
}

function isoFromItemDate(value: DateTime.Utc | string | null | undefined): string {
  if (typeof value === "string") return value;
  if (value !== undefined && value !== null) return DateTime.formatIso(value);
  return "";
}

function trimLine(raw: string | undefined | null, maxLen = 120): string {
  if (!raw) return "";
  const compact = raw.replace(/\s+/g, " ").trim();
  if (compact.length <= maxLen) return compact;
  return `${compact.slice(0, maxLen - 1)}…`;
}

function shortFileName(path: string): string {
  const parts = path.split("/");
  return parts[parts.length - 1] || path;
}

function mapTurnItemToUpdateEvent(
  item: OrchestrationV2TurnItem,
  nowMs: number,
): SuperbotThreadUpdateEvent | null {
  const createdAt = isoFromItemDate(item.updatedAt ?? item.startedAt);
  const timeLabel = createdAt ? formatRelativeTimeCompact(createdAt, nowMs) : "";

  switch (item.type) {
    case "command_execution": {
      const failed =
        item.outputIndicatesFailure === true ||
        (item.exitCode !== undefined && item.exitCode !== 0);
      const exitLabel =
        item.exitCode !== undefined
          ? item.exitCode === 0
            ? m(msg("Exited 0"))
            : m(msg`Exit ${{ code: item.exitCode }}`)
          : null;
      const inlineOutput = item.output ? trimLine(item.output, 140) : null;
      const omittedNote = item.outputOmitted ? m(msg("Output truncated on wire")) : null;
      const detailParts = [exitLabel, inlineOutput ?? omittedNote].filter(Boolean);
      return {
        id: `item:${item.id}`,
        badge: item.monitor ? "monitor" : "command",
        summary: trimLine(item.input, 96) || m(msg("Running command")),
        detail: detailParts.length > 0 ? detailParts.join(" · ") : null,
        tone: failed ? "error" : item.exitCode === undefined ? "active" : "neutral",
        createdAt,
        timeLabel,
      };
    }
    case "file_change": {
      const counts = [
        item.additions !== undefined ? `+${item.additions}` : null,
        item.deletions !== undefined ? `-${item.deletions}` : null,
      ]
        .filter(Boolean)
        .join(" / ");
      return {
        id: `item:${item.id}`,
        badge: "file_change",
        summary: shortFileName(item.fileName),
        detail: counts ? `${item.fileName} (${counts})` : item.fileName,
        tone: "neutral",
        createdAt,
        timeLabel,
      };
    }
    case "file_search": {
      const count = item.results?.length;
      return {
        id: `item:${item.id}`,
        badge: "file_search",
        summary: trimLine(item.pattern, 80) || m(msg("Searching files")),
        detail:
          count !== undefined
            ? m(
                msg`${plural(
                  { count },
                  {
                    one: part`${{ count }} match`,
                    other: part`${{ count }} matches`,
                  },
                )}`,
              )
            : null,
        tone: "neutral",
        createdAt,
        timeLabel,
      };
    }
    case "web_search": {
      const query = item.patterns?.filter(Boolean).join(", ");
      const count = item.results?.length;
      return {
        id: `item:${item.id}`,
        badge: "web_search",
        summary: trimLine(query, 80) || m(msg("Web search")),
        detail:
          count !== undefined
            ? m(
                msg`${plural(
                  { count },
                  {
                    one: part`${{ count }} result`,
                    other: part`${{ count }} results`,
                  },
                )}`,
              )
            : null,
        tone: "neutral",
        createdAt,
        timeLabel,
      };
    }
    case "dynamic_tool": {
      const title = item.toolName ?? "tool";
      return {
        id: `item:${item.id}`,
        badge: title,
        summary: item.viewedImagePath ? shortFileName(item.viewedImagePath) : title,
        detail: item.outputOmitted ? m(msg("Output truncated on wire")) : null,
        tone: "neutral",
        createdAt,
        timeLabel,
      };
    }
    case "subagent": {
      return {
        id: `item:${item.id}`,
        badge: "subagent",
        summary: trimLine(item.progress ?? item.prompt, 96) || m(msg("Subagent task")),
        detail: item.result ? trimLine(item.result, 120) : null,
        tone: item.result === null ? "active" : "neutral",
        createdAt,
        timeLabel,
      };
    }
    case "approval_request":
      return {
        id: `item:${item.id}`,
        badge: "approval",
        summary: trimLine(item.prompt ?? item.reason, 96) || m(msg("Approval requested")),
        detail: item.appName ?? item.requestKind,
        tone: "warning",
        createdAt,
        timeLabel,
      };
    case "user_input_request":
      return {
        id: `item:${item.id}`,
        badge: "input_needed",
        summary: trimLine(item.questions[0]?.question, 96) || m(msg("Waiting for input")),
        detail:
          item.questions.length > 1
            ? m(msg`${{ count: item.questions.length }} questions pending`)
            : null,
        tone: "warning",
        createdAt,
        timeLabel,
      };
    case "error":
      return {
        id: `item:${item.id}`,
        badge: "error",
        summary: trimLine(item.failure.message, 120) || m(msg("Run error")),
        detail: item.failure.code ?? null,
        tone: "error",
        createdAt,
        timeLabel,
      };
    case "checkpoint":
      return {
        id: `item:${item.id}`,
        badge: "checkpoint",
        summary: m(
          msg`${plural(
            { count: item.files.length },
            {
              one: part`${{ count: item.files.length }} file snapshotted`,
              other: part`${{ count: item.files.length }} files snapshotted`,
            },
          )}`,
        ),
        detail: null,
        tone: "neutral",
        createdAt,
        timeLabel,
      };
    case "assistant_message": {
      const trimmed = item.text.trim();
      if (trimmed.length === 0) return null;
      if (classifyNonHumanTranscriptBlockReason(trimmed) === null) return null;
      const reportKey =
        "messageId" in item && typeof item.messageId === "string" && item.messageId.length > 0
          ? item.messageId
          : item.id;
      return {
        id: `report:${reportKey}`,
        badge: "report",
        summary: m(msg("Work report")),
        detail: trimmed,
        tone: "neutral",
        createdAt,
        timeLabel,
      };
    }
    default:
      return null;
  }
}

function summarizeEventsCompactly(events: ReadonlyArray<SuperbotThreadUpdateEvent>): string {
  if (events.length === 0) return "";
  let fileChanges = 0;
  let commands = 0;
  let searches = 0;
  let subagents = 0;
  let approvals = 0;
  let errors = 0;
  let reports = 0;
  for (const event of events) {
    if (event.badge === "file_change") fileChanges += 1;
    else if (event.badge === "command" || event.badge === "monitor") commands += 1;
    else if (event.badge === "file_search" || event.badge === "web_search") searches += 1;
    else if (event.badge === "subagent") subagents += 1;
    else if (event.badge === "approval" || event.badge === "input") approvals += 1;
    else if (event.badge === "error") errors += 1;
    else if (event.badge === "report") reports += 1;
  }
  const parts: string[] = [];
  if (approvals > 0) {
    parts.push(`${approvals} ${approvals === 1 ? "request" : "requests"} waiting`);
  }
  if (errors > 0) {
    parts.push(`${errors} ${errors === 1 ? "error" : "errors"}`);
  }
  if (fileChanges > 0) {
    parts.push(`${fileChanges} ${fileChanges === 1 ? "file" : "files"} updated`);
  }
  if (commands > 0) {
    parts.push(`${commands} ${commands === 1 ? "command" : "commands"}`);
  }
  if (searches > 0) {
    parts.push(`${searches} ${searches === 1 ? "search" : "searches"}`);
  }
  if (subagents > 0) {
    parts.push(`${subagents} ${subagents === 1 ? "subagent" : "subagents"}`);
  }
  if (parts.length > 0) return parts.slice(0, 3).join(" · ");
  if (reports > 0) {
    return `${reports} ${reports === 1 ? "report" : "reports"}`;
  }
  return `${events.length} ${events.length === 1 ? "update" : "updates"}`;
}

/**
 * Projects actual selected-thread turn items and raw work reports into a compact collapsible
 * activity tile feed. Raw execution and report detail lives strictly inside expanded `events`,
 * while the collapsed `headline` compactly describes work in plain language without raw Markdown,
 * `file:///` links, or audit IDs.
 */
export function deriveSuperbotThreadUpdateFeed(input: {
  readonly watchedThread: EnvironmentThreadShell | null;
  readonly projection: OrchestrationV2ThreadProjection | null;
  readonly nowMs: number;
  readonly maxEvents?: number;
}): SuperbotThreadUpdateFeed {
  const { watchedThread, projection, nowMs } = input;
  const maxEvents = input.maxEvents ?? 8;

  if (!watchedThread) {
    return {
      threadKey: null,
      threadTitle: null,
      headline: m(msg("Select a work thread to follow live updates.")),
      latestTimeLabel: "",
      events: [],
      totalEventCount: 0,
    };
  }

  const threadKey = scopedThreadKey(watchedThread.environmentId, watchedThread.id);
  const threadTitle = watchedThread.title.trim() || m(msg("Untitled thread"));
  const allMapped: SuperbotThreadUpdateEvent[] = [];
  const seenEventIds = new Set<string>();

  const visibleTurnItems = projection?.visibleTurnItems ?? [];
  for (const projected of visibleTurnItems) {
    const mapped = mapTurnItemToUpdateEvent(projected.item, nowMs);
    if (mapped !== null && !seenEventIds.has(mapped.id)) {
      seenEventIds.add(mapped.id);
      allMapped.push(mapped);
    }
  }

  // Retain raw assistant reports (and standalone thread replies when no tool events exist)
  // inside expanded Thread updates, matching desktop 5ae4666 projectSelectedThreadUpdates.
  const projectionMessages = projection?.messages ?? [];
  if (projectionMessages.length > 0) {
    const hadToolEvents = allMapped.some((event) => event.badge !== "report");
    for (const message of projectionMessages) {
      if (message.role !== "assistant") continue;
      const trimmed = message.text.trim();
      if (trimmed.length === 0) continue;
      const isRawReport = classifyNonHumanTranscriptBlockReason(trimmed) !== null;
      const createdAt = isoFromItemDate(message.updatedAt ?? message.createdAt);
      const timeLabel = createdAt ? formatRelativeTimeCompact(createdAt, nowMs) : "";
      if (isRawReport) {
        const reportId = `report:${message.id}`;
        if (!seenEventIds.has(reportId)) {
          seenEventIds.add(reportId);
          allMapped.push({
            id: reportId,
            badge: "report",
            summary: m(msg("Work report")),
            detail: trimmed,
            tone: "neutral",
            createdAt,
            timeLabel,
          });
        }
      } else if (!hadToolEvents) {
        const msgId = `msg:${message.id}`;
        if (!seenEventIds.has(msgId)) {
          seenEventIds.add(msgId);
          allMapped.push({
            id: msgId,
            badge: "reply",
            summary: trimLine(trimmed, 120),
            detail: trimmed.length > 120 ? trimmed : null,
            tone: "neutral",
            createdAt,
            timeLabel,
          });
        }
      }
    }
  }

  const recentEvents = allMapped.slice(-maxEvents).reverse();

  // Collapsed summary uses plain-language latest assistant note only when it is not a raw report;
  // otherwise compactly summarizes the real execution work (keeping raw details in expanded tiles).
  let latestPlainSummary = "";
  if (visibleTurnItems.length > 0) {
    for (let i = visibleTurnItems.length - 1; i >= 0; i -= 1) {
      const item = visibleTurnItems[i]?.item;
      if (item?.type === "assistant_message" && item.text.trim().length > 0) {
        if (classifyNonHumanTranscriptBlockReason(item.text) === null) {
          latestPlainSummary = trimLine(item.text, 120);
        }
        break;
      }
    }
  }

  const pendingCount = (projection?.runtimeRequests ?? []).filter(
    (request) => request.status === "pending",
  ).length;
  const progress = summarizeWatchedThreadProgress({
    thread: watchedThread,
    runs: projection?.runs ?? null,
    messages: projection?.messages ?? null,
    pendingRequestCount: Math.max(
      pendingCount,
      watchedThread.hasPendingApprovals || watchedThread.hasPendingUserInput ? 1 : 0,
    ),
    nowMs,
  });

  const safeProgressHeadline =
    progress.headline && classifyNonHumanTranscriptBlockReason(progress.headline) === null
      ? trimLine(progress.headline, 120)
      : "";
  const compactWorkSummary = summarizeEventsCompactly(allMapped);
  const headline =
    latestPlainSummary || compactWorkSummary || safeProgressHeadline || progress.phaseLabel;
  const latestTimeLabel = recentEvents[0]?.timeLabel || progress.updatedLabel || "";

  return {
    threadKey,
    threadTitle,
    headline,
    latestTimeLabel,
    events: recentEvents,
    totalEventCount: allMapped.length,
  };
}

export interface PausedThreadFeedState {
  readonly paused: boolean;
  readonly threadKey: string | null;
  readonly frozenEvents: ReadonlyArray<SuperbotThreadUpdateEvent>;
  readonly frozenHeadline: string;
  readonly frozenTimeLabel: string;
  readonly seenEventIds: ReadonlySet<string>;
}

export const UNPAUSED_THREAD_FEED: PausedThreadFeedState = {
  paused: false,
  threadKey: null,
  frozenEvents: [],
  frozenHeadline: "",
  frozenTimeLabel: "",
  seenEventIds: new Set(),
};

/**
 * Pure helper for tile-feed-only pause/resume. Freezing the tile feed never affects Talk audio
 * or the main three-speaker conversation stream.
 */
export function resolveDisplayedThreadFeed(input: {
  readonly live: SuperbotThreadUpdateFeed;
  readonly pauseState: PausedThreadFeedState;
}): {
  readonly paused: boolean;
  readonly headline: string;
  readonly latestTimeLabel: string;
  readonly events: ReadonlyArray<SuperbotThreadUpdateEvent>;
  readonly pendingNewCount: number;
} {
  const { live, pauseState } = input;
  if (!pauseState.paused || pauseState.threadKey !== live.threadKey) {
    return {
      paused: false,
      headline: live.headline,
      latestTimeLabel: live.latestTimeLabel,
      events: live.events,
      pendingNewCount: 0,
    };
  }
  const pendingNewCount = live.events.filter(
    (event) => !pauseState.seenEventIds.has(event.id),
  ).length;
  return {
    paused: true,
    headline: pauseState.frozenHeadline,
    latestTimeLabel: pauseState.frozenTimeLabel,
    events: pauseState.frozenEvents,
    pendingNewCount,
  };
}

export function createPausedThreadFeedState(live: SuperbotThreadUpdateFeed): PausedThreadFeedState {
  return {
    paused: true,
    threadKey: live.threadKey,
    frozenEvents: live.events,
    frozenHeadline: live.headline,
    frozenTimeLabel: live.latestTimeLabel,
    seenEventIds: new Set(live.events.map((event) => event.id)),
  };
}
