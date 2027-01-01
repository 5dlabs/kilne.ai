import type {
  OrchestrationV2ConversationMessage,
  OrchestrationV2ProjectedTurnItem,
  OrchestrationV2ThreadProjection,
  OrchestrationV2TurnItem,
  ProjectId,
  ThreadId,
} from "@t3tools/contracts";
import type {
  SuperbotTaskOption,
  SuperbotTaskPickerState,
  SuperbotTaskProjectOption,
} from "@t3tools/shared/superbotTaskPicker";
import { msg } from "gt-react";
import { m } from "../../i18n/messages";
import type { VoiceTranscriptEntry } from "../../speech/voiceConversation";

const VOICE_UTTERANCE_PREFIX = /^\[voice\]\s*/i;
const DELEGATED_RETURN_PREFIX = /^Delegated task \[[^\]]+\]:\s*/i;
const QUOTED_THREAD_NAME_PATTERN = /"([^"]+)"/;
const MAX_CONVERSATION_ITEMS = 80;
const MAX_UPDATE_TILES = 16;

export type SuperbotConversationSpeakerKind = "human" | "superbot" | "thread";

export interface SuperbotApprovedConversationItem {
  readonly id: string;
  readonly speakerKind: SuperbotConversationSpeakerKind;
  readonly speakerLabel: string;
  readonly originThreadId: ThreadId | null;
  readonly sourceSummary?: string;
  readonly text: string;
  readonly timestampLabel: string;
  readonly status: "streaming" | "final";
}

export interface SuperbotThreadUpdateDetailLine {
  readonly id: string;
  readonly kind: "tool" | "command" | "file" | "search" | "status" | "message" | "error";
  readonly label: string;
  readonly detail?: string;
}

export interface SuperbotThreadUpdateTile {
  readonly id: string;
  readonly threadId: ThreadId;
  readonly threadTitle: string;
  readonly headline: string;
  readonly ageLabel: string;
  readonly statusLabel?: string;
  readonly sortTimestampMs: number;
  readonly detailLines: ReadonlyArray<SuperbotThreadUpdateDetailLine>;
}

export interface SuperbotProjectScopeSummary {
  readonly activeProjectId: ProjectId | null;
  readonly activeProjectName: string;
  readonly projects: ReadonlyArray<SuperbotTaskProjectOption>;
  readonly scopedThreads: ReadonlyArray<SuperbotTaskOption>;
  readonly runningCount: number;
  readonly runningLabel: string;
}

export interface ConversationMessageLike {
  readonly id: string;
  readonly role: "user" | "assistant" | "system";
  readonly text: string;
  readonly streaming: boolean;
  readonly runId?: string | null | undefined;
  readonly createdAt?: unknown;
  readonly updatedAt?: unknown;
  readonly createdBy?: string | undefined;
  readonly creationSource?: string | undefined;
  readonly senderThreadId?: ThreadId | undefined;
  readonly notification?: { readonly summary?: string | undefined } | undefined;
  /** Forward-compatible hook for future SuperbotConversationAttributionRecord metadata. */
  readonly attribution?:
    | {
        readonly speaker?: SuperbotConversationSpeakerKind | undefined;
        readonly speakerLabel?: string | undefined;
        readonly originThreadId?: ThreadId | null | undefined;
      }
    | undefined;
}

export interface ThreadProjectionLike {
  readonly messages?: ReadonlyArray<ConversationMessageLike>;
  readonly visibleTurnItems?: ReadonlyArray<OrchestrationV2ProjectedTurnItem>;
  readonly turnItems?: ReadonlyArray<OrchestrationV2TurnItem>;
  readonly updatedAt?: unknown;
}

function stripVoicePrefix(text: string): string {
  return text.replace(VOICE_UTTERANCE_PREFIX, "").trim();
}

/** System-appended trailing watched-thread context link (from NamedTalkThreadWork). */
const TRAILING_T3_CONTEXT_FOOTER =
  /\n\n!?\[[^\]\n]{0,512}\]\(t3-context:\/\/v1\/[^\s)]{1,200}\)\s*$/;

const PRIVATE_FILE_URI = /\bfile:\/\/\S+/i;
const INTERNAL_SCHEME_MARKDOWN_LINK =
  /\[[^\]\n]{1,200}\]\((?:file:|t3-context:|t3-thread:|t3:|vscode:|cursor:)/i;
const LOCAL_FILESYSTEM_PATH =
  /(?:^|[\s(`"'])(?:\/Users\/|\/home\/|\/var\/|\/tmp\/|\/etc\/|\/opt\/|\/private\/|[A-Za-z]:\\)\S+/m;

const SERVER_RELAY_DIRECTIVE =
  /\bREPORT_ONLY\b|This is a report for the user, not a request to you\.|Open the source link for the full result\./i;
const AUDIT_KEY_VALUE_FIELD =
  /\b(?:environmentId|threadId|runId|messageId|commandId|attemptId|providerSessionId|providerThreadId|providerTurnId|wsTicket|traceId|sessionId|executionMessageId|executionRunId|checkpointId|nodeId|clientRequestId)\s*[:=]\s*\S+/i;
const PREFIXED_SERVER_AUDIT_ID =
  /\b(?:message:(?:voice-watch|superbot-delegation-return|voice-realtime|voice):|server:voice-watch:|voice-work:|(?:thread|run|env|cmd|attempt|checkpoint|subagent):[a-z0-9_.:-]{4,})\S*/i;
const SERVER_RELAY_HEADER_LINE =
  /^(?:Delegated task \[|Source thread:\s|Run:\s*\S+|Exit code:\s*-?\d+|Command:\s|Commit:\s*[0-9a-f]{7,40}\b|PID:\s*\d+)/im;

const DIFF_OR_HUNK_LINE = /^diff --git\s|^@@\s-\d+/m;
const STACK_TRACE_LINE = /^\s+at\s+\S+\s+\([^)]+:\d+:\d+\)/m;
const SHELL_PROMPT_LINE = /^\$\s+\S+/m;
const INTERNAL_XML_TAG =
  /^<\s*(?:t3_context|tool_call|tool_result|system_reminder|voice_router_instructions|voice_turn_instructions)\b/im;

const MARKDOWN_HEADING_LINE = /^\s{0,3}#{1,6}\s+\S/m;
const MARKDOWN_TABLE_BLOCK = /^\s*\|.+\|\s*\n\s*\|[\s:|-]+\|\s*$/m;
const MARKDOWN_HORIZONTAL_RULE = /^\s*(?:---+|___+|\*\*\*+)\s*$/m;
const MARKDOWN_LINK_PATTERN = /\[[^\]\n]{1,160}\]\((?:\/|https?:\/\/|file:|t3-)/i;
const MARKDOWN_BOLD_LABEL_LINE = /^\s*(?:[-*+]\s+)?\*\*[^*\n]{2,60}\*\*\s*:/gm;
const MARKDOWN_LIST_ITEM_LINE = /^\s*(?:[-*+]|\d+\.)\s+\S/gm;
const CONSOLE_KEY_VALUE_LINE = /^[A-Za-z][A-Za-z0-9 _/-]{1,28}:\s+\S/gm;

/**
 * Cleans only system-added voice prefix and system-appended trailing `t3-context://` footer from
 * human-authored turns. Never strips inline code, paths, or human-typed content.
 */
function normalizeHumanConversationText(raw: string): string {
  const withoutVoicePrefix = stripVoicePrefix(raw);
  return withoutVoicePrefix.replace(TRAILING_T3_CONTEXT_FOOTER, "").trim();
}

/**
 * Whole-message clean-speech gate applied strictly to non-human turns (Superbot, handoffs,
 * work-thread replies, and retained non-human entries). Never rewrites text or strips inline code
 * from ordinary spoken/typed turns; withholds raw Markdown reports, private `file:///` links,
 * local filesystem paths, raw execution artifacts, and server audit identifiers.
 */
export function classifyNonHumanTranscriptBlockReason(text: string): string | null {
  const trimmed = text.trim();
  if (trimmed.length === 0) return "raw_execution_output";

  if (
    PRIVATE_FILE_URI.test(trimmed) ||
    INTERNAL_SCHEME_MARKDOWN_LINK.test(trimmed) ||
    LOCAL_FILESYSTEM_PATH.test(trimmed)
  ) {
    return "private_file_link";
  }

  if (
    SERVER_RELAY_DIRECTIVE.test(trimmed) ||
    AUDIT_KEY_VALUE_FIELD.test(trimmed) ||
    PREFIXED_SERVER_AUDIT_ID.test(trimmed) ||
    SERVER_RELAY_HEADER_LINE.test(trimmed)
  ) {
    return "server_audit_identifier";
  }

  if (
    trimmed.includes("```") ||
    DIFF_OR_HUNK_LINE.test(trimmed) ||
    STACK_TRACE_LINE.test(trimmed) ||
    SHELL_PROMPT_LINE.test(trimmed) ||
    INTERNAL_XML_TAG.test(trimmed)
  ) {
    return "raw_execution_output";
  }

  if (
    MARKDOWN_HEADING_LINE.test(trimmed) ||
    MARKDOWN_TABLE_BLOCK.test(trimmed) ||
    MARKDOWN_HORIZONTAL_RULE.test(trimmed) ||
    MARKDOWN_LINK_PATTERN.test(trimmed)
  ) {
    return "raw_report_or_markdown";
  }

  const boldLabelCount = trimmed.match(MARKDOWN_BOLD_LABEL_LINE)?.length ?? 0;
  if (boldLabelCount >= 2) {
    return "raw_report_or_markdown";
  }

  const listLineCount = trimmed.match(MARKDOWN_LIST_ITEM_LINE)?.length ?? 0;
  if (
    listLineCount >= 3 ||
    (listLineCount >= 2 &&
      (trimmed.includes("**") || trimmed.includes("`") || trimmed.length >= 220))
  ) {
    return "raw_report_or_markdown";
  }

  const keyValueLineCount = trimmed.match(CONSOLE_KEY_VALUE_LINE)?.length ?? 0;
  if (keyValueLineCount >= 3) {
    return "raw_report_or_markdown";
  }

  return null;
}

function toEpochMs(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === "string" && value.trim().length > 0) {
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? null : parsed;
  }
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isNaN(ms) ? null : ms;
  }
  if (typeof value === "object" && value !== null && "epochMillis" in value) {
    const epochMillis = (value as { readonly epochMillis?: unknown }).epochMillis;
    if (typeof epochMillis === "number" && Number.isFinite(epochMillis)) {
      return epochMillis;
    }
  }
  return null;
}

function formatShortClockTime(value: unknown): string {
  const ms = toEpochMs(value);
  if (ms === null) return "";
  const date = new Date(ms);
  const hours = date.getHours();
  const minutes = String(date.getMinutes()).padStart(2, "0");
  const hour12 = hours % 12 || 12;
  return `${hour12}:${minutes}`;
}

function formatRelativeAge(timestampMs: number | null, nowMs: number): string {
  if (timestampMs === null) return "";
  const deltaSec = Math.max(0, Math.floor((nowMs - timestampMs) / 1000));
  if (deltaSec < 5) return "just now";
  if (deltaSec < 60) return `${deltaSec}s ago`;
  const deltaMin = Math.floor(deltaSec / 60);
  if (deltaMin < 60) return `${deltaMin}m ago`;
  const deltaHours = Math.floor(deltaMin / 60);
  if (deltaHours < 24) return `${deltaHours}h ago`;
  const deltaDays = Math.floor(deltaHours / 24);
  return `${deltaDays}d ago`;
}

function extractQuotedThreadTitle(summary: string | undefined): string | null {
  if (!summary) return null;
  const match = QUOTED_THREAD_NAME_PATTERN.exec(summary);
  const candidate = match?.[1]?.trim();
  return candidate && candidate.length > 0 ? candidate : null;
}

function resolveOriginThreadLabel(
  message: ConversationMessageLike,
  knownThreadTitlesById: ReadonlyMap<ThreadId, string>,
): string | null {
  if (message.attribution?.speakerLabel?.trim()) {
    return message.attribution.speakerLabel.trim();
  }
  if (message.senderThreadId) {
    const matched = knownThreadTitlesById.get(message.senderThreadId)?.trim();
    if (matched) return matched;
  }
  const fromSummary = extractQuotedThreadTitle(message.notification?.summary);
  if (fromSummary) return fromSummary;
  return null;
}

function cleanPlainSentence(raw: string, maxLength = 120): string {
  const collapsed = raw.replace(/\s+/g, " ").trim();
  if (collapsed.length === 0) return "";
  const firstSentenceMatch = /^[^.!?\n]+[.!?]?/.exec(collapsed);
  const candidate = firstSentenceMatch?.[0]?.trim() || collapsed;
  if (candidate.length <= maxLength) return candidate;
  return `${candidate.slice(0, Math.max(1, maxLength - 1)).trimEnd()}…`;
}

function truncateLine(raw: string, maxLength = 96): string {
  const collapsed = raw.replace(/\s+/g, " ").trim();
  if (collapsed.length <= maxLength) return collapsed;
  return `${collapsed.slice(0, Math.max(1, maxLength - 1)).trimEnd()}…`;
}

/**
 * Projects Superbot's always-visible conversation transcript with stable speaker attribution:
 * You, Superbot, or the retained originating work thread name.
 * Never mutates historical speaker labels when the user selects a different work thread,
 * and never injects raw tool/execution items into the conversation transcript.
 */
export function projectApprovedConversationItems(input: {
  readonly durableMessages: ReadonlyArray<
    OrchestrationV2ConversationMessage | ConversationMessageLike
  >;
  readonly conversationThreadId: ThreadId | null;
  readonly knownThreadTitlesById: ReadonlyMap<ThreadId, string>;
  readonly voiceTargetsSuperbot: boolean;
  readonly liveTranscript?: ReadonlyArray<VoiceTranscriptEntry> | undefined;
  readonly provisionalHeard?: string | undefined;
  readonly heardFinal?: boolean | undefined;
}): ReadonlyArray<SuperbotApprovedConversationItem> {
  const durableItems: Array<SuperbotApprovedConversationItem> = [];

  for (const message of input.durableMessages.slice(-MAX_CONVERSATION_ITEMS)) {
    if (message.role !== "user" && message.role !== "assistant") continue;

    const explicitAttribution = "attribution" in message ? message.attribution : undefined;
    const originThreadId = explicitAttribution?.originThreadId ?? message.senderThreadId ?? null;
    const isThreadReturn = originThreadId !== null && originThreadId !== input.conversationThreadId;
    if (explicitAttribution?.speaker === "thread" && !isThreadReturn) continue;
    if (
      !isThreadReturn &&
      message.role === "user" &&
      (message.createdBy === "agent" || message.createdBy === "system" || message.notification)
    )
      continue;

    let speakerKind: SuperbotConversationSpeakerKind;
    let speakerLabel: string;
    let text = message.text;

    if (isThreadReturn) {
      speakerKind = "thread";
      const label =
        input.knownThreadTitlesById.get(originThreadId)?.trim() ||
        resolveOriginThreadLabel(message, input.knownThreadTitlesById);
      if (!label) continue;
      speakerLabel = label;
      const cleaned = text.replace(DELEGATED_RETURN_PREFIX, "").trim();
      text = cleaned.length > 0 ? cleaned : text.trim();
    } else if (message.role === "user") {
      speakerKind = explicitAttribution?.speaker ?? "human";
      speakerLabel = explicitAttribution?.speakerLabel?.trim() || "You";
      text = normalizeHumanConversationText(text);
    } else {
      speakerKind = explicitAttribution?.speaker ?? "superbot";
      speakerLabel = explicitAttribution?.speakerLabel?.trim() || "Kilne";
      text = text.trim();
    }

    if (text.length === 0 && !message.streaming) continue;
    if (speakerKind !== "human" && text && classifyNonHumanTranscriptBlockReason(text)) continue;

    durableItems.push({
      id: message.id,
      speakerKind,
      speakerLabel,
      originThreadId,
      ...(message.notification?.summary ? { sourceSummary: message.notification.summary } : {}),
      text,
      timestampLabel: formatShortClockTime(message.createdAt ?? message.updatedAt),
      status: message.streaming ? "streaming" : "final",
    });
  }

  const merged: Array<SuperbotApprovedConversationItem> = [...durableItems];
  if (input.voiceTargetsSuperbot) {
    const seenKeys = new Set<string>(
      durableItems.map((item) => `${item.speakerKind}:${stripVoicePrefix(item.text)}`),
    );

    for (const entry of input.liveTranscript ?? []) {
      const normalized =
        entry.role === "user"
          ? normalizeHumanConversationText(entry.text)
          : stripVoicePrefix(entry.text);
      if (
        normalized.length === 0 ||
        (entry.role !== "user" && classifyNonHumanTranscriptBlockReason(normalized))
      )
        continue;
      const speakerKind: SuperbotConversationSpeakerKind =
        entry.role === "user" ? "human" : "superbot";
      const dedupeKey = `${speakerKind}:${normalized}`;
      if (seenKeys.has(dedupeKey)) continue;
      seenKeys.add(dedupeKey);
      merged.push({
        id: entry.id,
        speakerKind,
        speakerLabel: speakerKind === "human" ? m(msg("You")) : m(msg("Kilne")),
        originThreadId: null,
        text: normalized,
        timestampLabel: formatShortClockTime(entry.timestamp),
        status: entry.final ? "final" : "streaming",
      });
    }

    const provisional =
      !input.heardFinal && typeof input.provisionalHeard === "string"
        ? normalizeHumanConversationText(input.provisionalHeard)
        : "";
    if (provisional.length > 0 && !seenKeys.has(`human:${provisional}`)) {
      merged.push({
        id: "live-provisional-heard",
        speakerKind: "human",
        speakerLabel: m(msg("You")),
        originThreadId: null,
        text: provisional,
        timestampLabel: "",
        status: "streaming",
      });
    }
  }

  return merged.slice(-MAX_CONVERSATION_ITEMS);
}

function summarizeWorkTurnItem(item: OrchestrationV2TurnItem): {
  readonly headline: string;
  readonly detailLine: SuperbotThreadUpdateDetailLine;
} | null {
  switch (item.type) {
    case "file_change": {
      const counts =
        item.additions !== undefined || item.deletions !== undefined
          ? ` (+${item.additions ?? 0}/-${item.deletions ?? 0})`
          : "";
      return {
        headline: m(msg`Updated ${{ fileName: item.fileName }}.`),
        detailLine: {
          id: item.id,
          kind: "file",
          label: "edit_file",
          detail: `${item.fileName}${counts}`,
        },
      };
    }
    case "command_execution": {
      const commandPreview = truncateLine(item.input, 72);
      const exitSuffix =
        item.exitCode === undefined
          ? ""
          : item.exitCode === 0
            ? " (passed)"
            : ` (exit ${item.exitCode})`;
      const headline =
        item.exitCode === undefined
          ? m(msg("Running a workspace check."))
          : item.exitCode === 0
            ? m(msg("Finished a workspace command."))
            : m(msg("A workspace command reported an error."));
      return {
        headline,
        detailLine: {
          id: item.id,
          kind: item.outputIndicatesFailure || (item.exitCode ?? 0) !== 0 ? "error" : "command",
          label: "run_command",
          detail: `${commandPreview}${exitSuffix}`,
        },
      };
    }
    case "file_search": {
      const pattern = item.pattern?.trim();
      return {
        headline: m(msg("Searching project files.")),
        detailLine: {
          id: item.id,
          kind: "search",
          label: "file_search",
          ...(pattern ? { detail: truncateLine(pattern, 72) } : {}),
        },
      };
    }
    case "web_search": {
      const pattern = item.patterns?.[0]?.trim();
      return {
        headline: m(msg("Looking up reference details.")),
        detailLine: {
          id: item.id,
          kind: "search",
          label: "web_search",
          ...(pattern ? { detail: truncateLine(pattern, 72) } : {}),
        },
      };
    }
    case "dynamic_tool": {
      const toolName = item.toolName?.trim() || "tool";
      const detail = item.viewedImagePath
        ? truncateLine(item.viewedImagePath, 72)
        : typeof item.input === "string" && item.input.trim().length > 0
          ? truncateLine(item.input, 72)
          : undefined;
      return {
        headline: item.viewedImagePath
          ? m(msg("Reviewing an attached visual."))
          : m(msg("Working through a tool step.")),
        detailLine: {
          id: item.id,
          kind: "tool",
          label: toolName,
          ...(detail ? { detail } : {}),
        },
      };
    }
    case "subagent": {
      const detail = item.progress?.trim() || item.result?.trim() || item.prompt.trim();
      return {
        headline: item.result
          ? m(msg("A delegated subtask finished."))
          : m(msg("Coordinating a subtask.")),
        detailLine: {
          id: item.id,
          kind: "status",
          label: "subagent",
          ...(detail ? { detail: truncateLine(detail, 84) } : {}),
        },
      };
    }
    case "todo_list": {
      const completed = item.steps.filter((step) => step.status === "completed").length;
      const activeStep = item.steps.find((step) => step.status === "running");
      return {
        headline: activeStep
          ? cleanPlainSentence(activeStep.text, 96)
          : m(msg`Updated plan (${{ completed }}/${{ total: item.steps.length }} complete).`),
        detailLine: {
          id: item.id,
          kind: "status",
          label: "plan",
          detail: activeStep
            ? `${activeStep.text} (${completed}/${item.steps.length})`
            : `${completed}/${item.steps.length} steps complete`,
        },
      };
    }
    case "approval_request": {
      return {
        headline: m(msg("Waiting for approval to continue.")),
        detailLine: {
          id: item.id,
          kind: "status",
          label: "approval",
          detail: truncateLine(item.prompt ?? item.reason ?? item.requestKind, 84),
        },
      };
    }
    case "user_input_request": {
      const firstQuestion = item.questions[0]?.question;
      return {
        headline: m(msg("Waiting for your input.")),
        detailLine: {
          id: item.id,
          kind: "status",
          label: "question",
          ...(firstQuestion ? { detail: truncateLine(firstQuestion, 84) } : {}),
        },
      };
    }
    case "error": {
      return {
        headline: m(msg("Hit an issue while working on this thread.")),
        detailLine: {
          id: item.id,
          kind: "error",
          label: "error",
          detail: truncateLine(item.failure.message, 96),
        },
      };
    }
    case "system_notice": {
      return {
        headline: cleanPlainSentence(item.message, 96) || m(msg("Thread status updated.")),
        detailLine: {
          id: item.id,
          kind: "status",
          label: "notice",
          detail: truncateLine(item.message, 96),
        },
      };
    }
    default:
      return null;
  }
}

/**
 * Projects collapsible, strictly read-only work updates from the selected thread's REAL
 * projection (`visibleTurnItems`, `turnItems`, and `messages`).
 * Never invents mock updates when a thread has no activity.
 */
export function projectSelectedThreadUpdates(input: {
  readonly selectedTask: SuperbotTaskOption | null;
  readonly projection: OrchestrationV2ThreadProjection | ThreadProjectionLike | null | undefined;
  readonly nowMs: number;
}): ReadonlyArray<SuperbotThreadUpdateTile> {
  const { selectedTask, projection, nowMs } = input;
  if (!selectedTask || !projection) return [];

  const threadTitle = selectedTask.title;
  const threadId = selectedTask.threadId;
  const messages = (projection.messages ?? []).filter(
    (message) => message.role === "assistant" || message.role === "user",
  );
  const assistantMessageByRunId = new Map<string, ConversationMessageLike>();
  for (const message of messages) {
    if (message.role === "assistant" && message.runId) {
      assistantMessageByRunId.set(message.runId, message);
    }
  }

  const rawTurnItems: ReadonlyArray<OrchestrationV2TurnItem> =
    projection.visibleTurnItems && projection.visibleTurnItems.length > 0
      ? projection.visibleTurnItems.map((entry) => entry.item)
      : (projection.turnItems ?? []);

  const tiles: Array<SuperbotThreadUpdateTile> = [];
  const consumedRunIds = new Set<string>();

  // Group real execution items per run so collapsed tiles show one calm plain-language summary
  // while expanding reveals the exact tool/step detail lines.
  const groupsByKey = new Map<
    string,
    {
      readonly runId: string | null;
      headline: string;
      latestMs: number | null;
      readonly detailLines: Array<SuperbotThreadUpdateDetailLine>;
    }
  >();

  for (const item of rawTurnItems) {
    const summary = summarizeWorkTurnItem(item);
    if (!summary) continue;
    const runKey = item.runId ? `run:${item.runId}` : `item:${item.id}`;
    const rawTimestamp =
      item.completedAt ??
      ("startedAt" in item ? item.startedAt : undefined) ??
      ("createdAt" in item ? item.createdAt : undefined);
    const itemMs = toEpochMs(rawTimestamp);
    const existing = groupsByKey.get(runKey);
    if (existing) {
      existing.headline = summary.headline;
      if (itemMs !== null && (existing.latestMs === null || itemMs >= existing.latestMs)) {
        existing.latestMs = itemMs;
      }
      existing.detailLines.push(summary.detailLine);
    } else {
      groupsByKey.set(runKey, {
        runId: item.runId ?? null,
        headline: summary.headline,
        latestMs: itemMs,
        detailLines: [summary.detailLine],
      });
    }
  }

  for (const [key, group] of groupsByKey.entries()) {
    const matchingAssistant = group.runId ? assistantMessageByRunId.get(group.runId) : undefined;
    if (group.runId && matchingAssistant) {
      consumedRunIds.add(group.runId);
    }
    const matchingAssistantText = matchingAssistant?.text.trim() ?? "";
    const matchingAssistantIsRawReport =
      matchingAssistantText.length > 0 &&
      classifyNonHumanTranscriptBlockReason(matchingAssistantText) !== null;
    const headline =
      (matchingAssistantText.length > 0 && !matchingAssistantIsRawReport
        ? cleanPlainSentence(matchingAssistantText, 108)
        : "") || group.headline;
    const detailLines: Array<SuperbotThreadUpdateDetailLine> = matchingAssistantIsRawReport
      ? [
          ...group.detailLines,
          {
            id: `${matchingAssistant!.id}:body`,
            kind: "message",
            label: "report",
            detail: matchingAssistantText,
          },
        ]
      : group.detailLines;
    const sortMs =
      group.latestMs ??
      toEpochMs(matchingAssistant?.updatedAt ?? matchingAssistant?.createdAt) ??
      toEpochMs(selectedTask.updatedAt) ??
      0;
    tiles.push({
      id: `tile:${threadId}:${key}`,
      threadId,
      threadTitle,
      headline,
      ageLabel: formatRelativeAge(group.latestMs ?? toEpochMs(matchingAssistant?.updatedAt), nowMs),
      sortTimestampMs: sortMs,
      detailLines,
    });
  }

  // Include real selected-thread messages whose run was not already summarized by a tool cluster,
  // preserving full read-only visibility into real delegated prompts and replies.
  for (const message of messages.slice(-MAX_UPDATE_TILES)) {
    if (message.role === "assistant" && message.runId && consumedRunIds.has(message.runId)) {
      continue;
    }
    const trimmed = message.text.trim();
    if (trimmed.length === 0) continue;
    const isDelegatedPrompt =
      message.role === "user" && message.createdBy === "agent" && message.creationSource === "mcp";
    const speakerTag =
      message.role === "assistant" ? "reply" : isDelegatedPrompt ? "delegated" : "prompt";
    const msgMs = toEpochMs(message.updatedAt ?? message.createdAt);
    tiles.push({
      id: `tile:${threadId}:msg:${message.id}`,
      threadId,
      threadTitle,
      headline: classifyNonHumanTranscriptBlockReason(trimmed)
        ? message.role === "assistant"
          ? m(msg("Work report"))
          : m(msg("Thread message"))
        : cleanPlainSentence(trimmed, 108),
      ageLabel: formatRelativeAge(msgMs, nowMs),
      sortTimestampMs: msgMs ?? toEpochMs(selectedTask.updatedAt) ?? 0,
      detailLines: [
        {
          id: `${message.id}:body`,
          kind: "message",
          label: speakerTag,
          detail: trimmed,
        },
      ],
    });
  }

  // Newest updates surface first so the compact drawer always shows fresh work at the top.
  return tiles
    .toSorted((left, right) => right.sortTimestampMs - left.sortTimestampMs)
    .slice(0, MAX_UPDATE_TILES);
}

/**
 * Resolves the active Project filter scope, matching threads, and live running-thread count.
 */
export function deriveProjectScopeSummary(input: {
  readonly pickerState: SuperbotTaskPickerState;
  readonly preferredProjectId: ProjectId | null;
}): SuperbotProjectScopeSummary {
  const { pickerState, preferredProjectId } = input;
  const projects = pickerState.projects;

  let activeProjectId: ProjectId | null = null;
  if (preferredProjectId !== null && projects.some((p) => p.id === preferredProjectId)) {
    activeProjectId = preferredProjectId;
  } else if (
    pickerState.selection.kind === "selected" &&
    pickerState.selection.option.projectId !== null
  ) {
    activeProjectId = pickerState.selection.option.projectId;
  } else if (projects.length === 1) {
    activeProjectId = projects[0]?.id ?? null;
  }

  const activeProjectName =
    activeProjectId === null
      ? "All projects"
      : (projects.find((p) => p.id === activeProjectId)?.name ?? activeProjectId);

  const scopedThreads =
    activeProjectId === null
      ? pickerState.options
      : pickerState.options.filter((option) => option.projectId === activeProjectId);

  const runningCount = scopedThreads.filter(
    (option) => option.progress.status === "running",
  ).length;
  const runningLabel = runningCount === 1 ? "1 thread running" : `${runningCount} threads running`;

  return {
    activeProjectId,
    activeProjectName,
    projects,
    scopedThreads,
    runningCount,
    runningLabel,
  };
}
