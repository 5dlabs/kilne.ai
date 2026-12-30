import type { EnvironmentId, MessageId, ThreadId } from "@t3tools/contracts";
import {
  SUPERBOT_DELEGATION_RETURN_ID_PREFIX,
  SUPERBOT_EXECUTION_TURN_ITEM_TYPES,
  SUPERBOT_VOICE_WATCH_ID_PREFIX,
  stripSuperbotVoicePrefix,
  type SuperbotCapturedProvenance,
  type SuperbotConversationAttributionRecord,
  type SuperbotConversationEntry,
  type SuperbotConversationEntryKind,
  type SuperbotConversationSpeaker,
  type SuperbotLiveVoiceTurnInput,
  type SuperbotProjectionSourceMessage,
  type SuperbotProjectionTurnItemLike,
  type SuperbotTaskThreadInput,
  type SuperbotThreadInput,
} from "@t3tools/shared/superbotConversationProjection";
import * as DateTime from "effect/DateTime";
import { msg } from "gt-react-native";

import { m } from "../../../i18n/messages";

export type MobileSuperbotWithheldReason =
  | "workflow_or_compaction"
  | "system_or_notification_dump"
  | "commentary_phase"
  | "tool_bearing_run"
  | "non_superbot_origin"
  | "raw_execution_output"
  | "private_file_link"
  | "server_audit_identifier"
  | "raw_report_or_markdown"
  | "retained_entry_rejected";

export interface MobileSuperbotWithheldEntry {
  readonly id: string;
  readonly reason: MobileSuperbotWithheldReason;
  readonly provenance: SuperbotCapturedProvenance;
}

export interface ProjectMobileSuperbotConversationInput {
  readonly superbotThread: SuperbotThreadInput | null;
  readonly taskThreads?: ReadonlyArray<SuperbotTaskThreadInput> | undefined;
  /** Known work-thread titles in this environment for verifying direct senderThreadId attribution. */
  readonly knownThreadTitlesById?: ReadonlyMap<ThreadId, string> | undefined;
  /**
   * Previously retained durable entries for this Superbot scope. Every retained entry is
   * re-validated through the clean-speech and provenance gates so earlier bad entries are evicted.
   */
  readonly priorEntries?: ReadonlyArray<SuperbotConversationEntry> | undefined;
  readonly voiceTargetsSuperbot?: boolean | undefined;
  readonly liveVoiceTurns?: ReadonlyArray<SuperbotLiveVoiceTurnInput> | undefined;
  readonly provisionalHeard?: string | null | undefined;
  readonly heardFinal?: boolean | undefined;
  readonly maxEntries?: number | undefined;
}

export interface MobileSuperbotConversationProjection {
  readonly conversationScopeKey: string | null;
  readonly entries: ReadonlyArray<SuperbotConversationEntry>;
  readonly durableEntries: ReadonlyArray<SuperbotConversationEntry>;
  readonly withheld: ReadonlyArray<MobileSuperbotWithheldEntry>;
}

export const MOBILE_SUPERBOT_CONVERSATION_MAX_ENTRIES = 80;

const KIND_ORDER: Record<SuperbotConversationEntryKind, number> = {
  human: 0,
  superbot: 1,
  superbot_to_t3bot: 2,
  t3bot_reply: 3,
};

const DELEGATED_RETURN_PREFIX = /^Delegated task \[[^\]]+\]:\s*/i;
const QUOTED_THREAD_NAME_PATTERN = /"([^"]+)"/;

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
export function normalizeHumanConversationText(raw: string): string {
  const withoutVoicePrefix = stripSuperbotVoicePrefix(raw);
  return withoutVoicePrefix.replace(TRAILING_T3_CONTEXT_FOOTER, "").trim();
}

/**
 * Whole-message clean-speech gate applied strictly to non-human turns (Superbot, handoffs,
 * work-thread replies, and retained non-human entries). Never rewrites text or strips inline code
 * from ordinary spoken/typed turns; withholds raw Markdown reports, private `file:///` links,
 * local filesystem paths, raw execution artifacts, and server audit identifiers.
 */
export function classifyNonHumanTranscriptBlockReason(
  text: string,
): MobileSuperbotWithheldReason | null {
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

function toIsoTimestamp(value: DateTime.Utc | string | undefined, fallbackOrder: number): string {
  if (typeof value === "string" && value.trim().length > 0) {
    return value.trim();
  }
  if (value !== undefined && typeof value !== "string") {
    return DateTime.formatIso(value);
  }
  return new Date(fallbackOrder * 1_000).toISOString();
}

function parseTimestampMs(iso: string): number {
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? parsed : 0;
}

function sanitizeLabel(label: string | undefined, fallback: string): string {
  const trimmed = label?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : fallback;
}

function stripLegacyT3BotPrefix(label: string): string {
  const stripped = label.replace(/^T3Bot\s*·\s*/i, "").trim();
  return stripped.length > 0 ? stripped : label;
}

function extractQuotedThreadTitle(summary: string | undefined): string | null {
  if (!summary) return null;
  const match = QUOTED_THREAD_NAME_PATTERN.exec(summary);
  const candidate = match?.[1]?.trim();
  return candidate && candidate.length > 0 ? candidate : null;
}

function isInternalWorkflowOrCompaction(message: SuperbotProjectionSourceMessage): boolean {
  if (message.workflowScript === true) return true;
  if (message.idleCompaction !== undefined) return true;
  const trimmed = message.text.trimStart();
  if (trimmed === "/compact" || trimmed.startsWith("/compact ")) return true;
  return false;
}

function isSystemOrNotificationDump(message: SuperbotProjectionSourceMessage): boolean {
  if (message.role === "system") return true;
  if (message.notification !== undefined) return true;
  if (message.delegatedCompletion !== undefined) return true;
  if (message.createdBy === "agent" && message.creationSource === "server") return true;
  if (
    typeof message.id === "string" &&
    (message.id.startsWith(SUPERBOT_DELEGATION_RETURN_ID_PREFIX) ||
      message.id.startsWith(SUPERBOT_VOICE_WATCH_ID_PREFIX))
  ) {
    return true;
  }
  return false;
}

function isNonHumanInjectedUserMessage(message: SuperbotProjectionSourceMessage): boolean {
  if (message.role !== "user") return false;
  if (message.createdBy === "agent") return true;
  if (message.senderThreadId !== undefined) return true;
  if (message.linkedSender !== undefined) return true;
  return false;
}

/**
 * Genuine provenance check for a Superbot-originated handoff into a watched work thread.
 * Requires explicit `senderThreadId` or `linkedSender.threadId` matching Superbot's thread —
 * never infers Superbot origin from generic `createdBy === "agent" && creationSource === "mcp"`.
 */
function hasExplicitSuperbotHandoffOrigin(
  message: SuperbotProjectionSourceMessage,
  superbotThreadId: ThreadId,
): boolean {
  if (message.role !== "user") return false;
  if (message.senderThreadId !== undefined) {
    return message.senderThreadId === superbotThreadId;
  }
  if (message.linkedSender !== undefined) {
    return message.linkedSender.threadId === superbotThreadId;
  }
  return false;
}

function inspectTurnItems(items: ReadonlyArray<SuperbotProjectionTurnItemLike> | undefined): {
  readonly toolBearingRunIds: ReadonlySet<string>;
  readonly commentaryMessageIds: ReadonlySet<string>;
} {
  const toolBearingRunIds = new Set<string>();
  const commentaryMessageIds = new Set<string>();
  if (!items || items.length === 0) {
    return { toolBearingRunIds, commentaryMessageIds };
  }
  for (const projected of items) {
    const item = projected.item;
    if (
      item.type === "assistant_message" &&
      item.phase === "commentary" &&
      typeof item.messageId === "string"
    ) {
      commentaryMessageIds.add(item.messageId);
      continue;
    }
    if (
      SUPERBOT_EXECUTION_TURN_ITEM_TYPES.has(item.type) &&
      typeof item.runId === "string" &&
      item.runId.length > 0
    ) {
      toolBearingRunIds.add(item.runId);
    }
  }
  return { toolBearingRunIds, commentaryMessageIds };
}

function provenanceMessageKey(
  environmentId: EnvironmentId,
  threadId: ThreadId,
  messageId: string | undefined,
): string | null {
  if (!messageId) return null;
  return `${environmentId}:${threadId}:${messageId}`;
}

function dedupeKeyFor(speaker: SuperbotConversationSpeaker, text: string): string {
  return `${speaker}:${stripSuperbotVoicePrefix(text)}`;
}

interface SortableEntry {
  readonly entry: SuperbotConversationEntry;
  readonly createdAtMs: number;
  readonly sourceOrder: number;
}

function projectExplicitAttribution(input: {
  readonly record: SuperbotConversationAttributionRecord;
  readonly message: SuperbotProjectionSourceMessage;
  readonly defaultCreatedAt: string;
}):
  | { readonly ok: true; readonly entry: SuperbotConversationEntry }
  | { readonly ok: false; readonly reason: MobileSuperbotWithheldReason | null } {
  const text = input.record.text.trim();
  if (text.length === 0) return { ok: false, reason: null };
  const blockReason = classifyNonHumanTranscriptBlockReason(text);
  if (blockReason !== null) {
    return { ok: false, reason: blockReason };
  }
  const capturedAt = input.record.source.capturedAt || input.defaultCreatedAt;
  if (input.record.kind === "superbot_to_t3bot") {
    const target = input.record.target ?? input.record.source;
    const targetLabel = sanitizeLabel(stripLegacyT3BotPrefix(target.label), "Work thread");
    const canonicalMsgId = input.record.executionMessageId ?? input.message.id;
    return {
      ok: true,
      entry: {
        id: `handoff:${target.environmentId}:${target.threadId}:${canonicalMsgId}`,
        speaker: "superbot",
        kind: "superbot_to_t3bot",
        speakerLabel: m(msg`${{ product: "Kilne" }} → ${{ targetLabel }}`),
        text,
        status: input.message.streaming ? "streaming" : "final",
        source: "durable",
        createdAt: capturedAt,
        provenance: {
          ...input.record.source,
          // oxlint-disable-next-line t3code/no-untranslated-copy -- product name
          label: "Kilne",
          capturedAt,
        },
        targetProvenance: {
          ...target,
          label: targetLabel,
          capturedAt,
        },
      },
    };
  }

  const sourceLabel = sanitizeLabel(
    stripLegacyT3BotPrefix(input.record.source.label),
    "Work thread",
  );
  const canonicalMsgId = input.record.executionMessageId ?? input.message.id;
  return {
    ok: true,
    entry: {
      id: `t3bot:${input.record.source.environmentId}:${input.record.source.threadId}:${canonicalMsgId}`,
      speaker: "t3bot",
      kind: "t3bot_reply",
      speakerLabel: sourceLabel,
      text,
      status: input.message.streaming ? "streaming" : "final",
      source: "durable",
      createdAt: capturedAt,
      provenance: {
        ...input.record.source,
        label: sourceLabel,
        capturedAt,
      },
    },
  };
}

/**
 * Projects the three-speaker mobile conversation (`You`, `Superbot`, named work threads): keeps
 * human text verbatim, filters raw tool/markdown/path dumps from non-human turns, requires explicit
 * provenance with a matching `runId` for work-thread speech, and re-validates `priorEntries`.
 */
export function projectMobileSuperbotConversation(
  input: ProjectMobileSuperbotConversationInput,
): MobileSuperbotConversationProjection {
  const maxEntries = input.maxEntries ?? MOBILE_SUPERBOT_CONVERSATION_MAX_ENTRIES;
  const superbotThread = input.superbotThread;
  const conversationScopeKey =
    superbotThread !== null ? `${superbotThread.environmentId}:${superbotThread.threadId}` : null;

  const byId = new Map<string, SortableEntry>();
  const withheld: MobileSuperbotWithheldEntry[] = [];
  const withheldMessageKeys = new Set<string>();
  let sourceOrderCounter = 0;

  const recordWithheld = (
    id: string,
    reason: MobileSuperbotWithheldReason,
    provenance: SuperbotCapturedProvenance,
  ) => {
    withheld.push({ id, reason, provenance });
    const msgKey = provenanceMessageKey(
      provenance.environmentId,
      provenance.threadId,
      provenance.messageId ? String(provenance.messageId) : undefined,
    );
    if (msgKey !== null) {
      withheldMessageKeys.add(msgKey);
    }
  };

  const upsertDurable = (entry: SuperbotConversationEntry, preferExistingProvenance: boolean) => {
    const existing = byId.get(entry.id);
    if (existing && preferExistingProvenance) {
      const merged: SuperbotConversationEntry = {
        ...entry,
        speakerLabel: existing.entry.speakerLabel,
        createdAt: existing.entry.createdAt,
        provenance: existing.entry.provenance,
        ...(existing.entry.targetProvenance !== undefined
          ? { targetProvenance: existing.entry.targetProvenance }
          : {}),
      };
      byId.set(entry.id, {
        entry: merged,
        createdAtMs: existing.createdAtMs,
        sourceOrder: existing.sourceOrder,
      });
      return;
    }
    byId.set(entry.id, {
      entry,
      createdAtMs: parseTimestampMs(entry.createdAt),
      sourceOrder: existing ? existing.sourceOrder : sourceOrderCounter++,
    });
  };

  // 0. Re-validate and seed prior retained durable entries for this scope.
  // Earlier bad entries (raw reports, private file links, audit IDs, or bogus thread provenance)
  // are rejected here instead of lingering across thread switches.
  if (superbotThread !== null && input.priorEntries && input.priorEntries.length > 0) {
    for (const prior of input.priorEntries) {
      if (prior.source !== "durable") continue;
      if (prior.provenance.environmentId !== superbotThread.environmentId) continue;
      if (
        (prior.kind === "human" || prior.kind === "superbot") &&
        prior.provenance.threadId !== superbotThread.threadId
      ) {
        continue;
      }

      if (prior.speaker === "human") {
        const cleaned = normalizeHumanConversationText(prior.text);
        if (cleaned.length === 0) continue;
        upsertDurable(
          {
            ...prior,
            speakerLabel: m(msg("You")),
            text: cleaned,
            provenance: { ...prior.provenance, label: m(msg("You")) },
          },
          false,
        );
        continue;
      }

      // Non-human retained entry must pass the clean-speech gate AND genuine provenance checks.
      const blockReason = classifyNonHumanTranscriptBlockReason(prior.text);
      if (blockReason !== null) {
        recordWithheld(`withheld:retained:${prior.id}`, blockReason, prior.provenance);
        continue;
      }
      if (prior.kind === "t3bot_reply" && prior.provenance.threadId === superbotThread.threadId) {
        recordWithheld(
          `withheld:retained:${prior.id}`,
          "retained_entry_rejected",
          prior.provenance,
        );
        continue;
      }

      if (prior.kind === "t3bot_reply") {
        const cleanLabel = sanitizeLabel(
          stripLegacyT3BotPrefix(prior.provenance.label || prior.speakerLabel),
          "Work thread",
        );
        upsertDurable(
          {
            ...prior,
            speakerLabel: cleanLabel,
            provenance: { ...prior.provenance, label: cleanLabel },
          },
          false,
        );
      } else if (prior.kind === "superbot_to_t3bot") {
        const targetLabel = sanitizeLabel(
          stripLegacyT3BotPrefix(
            prior.targetProvenance?.label ||
              prior.speakerLabel.replace(/^(?:Kilne|Superbot)\s*→\s*/i, ""),
          ),
          "Work thread",
        );
        upsertDurable(
          {
            ...prior,
            speakerLabel: m(msg`${{ product: "Kilne" }} → ${{ targetLabel }}`),
            // oxlint-disable-next-line t3code/no-untranslated-copy -- product name
            provenance: { ...prior.provenance, label: "Kilne" },
            ...(prior.targetProvenance
              ? { targetProvenance: { ...prior.targetProvenance, label: targetLabel } }
              : {}),
          },
          false,
        );
      } else {
        upsertDurable(
          {
            ...prior,
            // oxlint-disable-next-line t3code/no-untranslated-copy -- product name
            speakerLabel: "Kilne",
            // oxlint-disable-next-line t3code/no-untranslated-copy -- product name
            provenance: { ...prior.provenance, label: "Kilne" },
          },
          false,
        );
      }
    }
  }

  // 1. Project durable Superbot thread messages (You, Superbot, explicit attribution, or genuine
  //    named work-thread replies sent directly into Superbot's thread).
  if (superbotThread !== null) {
    const { commentaryMessageIds } = inspectTurnItems(superbotThread.visibleTurnItems);

    for (let index = 0; index < superbotThread.messages.length; index++) {
      const message = superbotThread.messages[index]!;
      const createdAt = toIsoTimestamp(message.createdAt, index + 1);
      const baseProvenance: SuperbotCapturedProvenance = {
        environmentId: superbotThread.environmentId,
        threadId: superbotThread.threadId,
        // oxlint-disable-next-line t3code/no-untranslated-copy -- product name
        label: message.role === "user" ? m(msg("You")) : "Kilne",
        messageId: message.id as MessageId,
        runId: message.runId ?? null,
        capturedAt: createdAt,
      };

      if (isInternalWorkflowOrCompaction(message)) {
        recordWithheld(
          `withheld:${superbotThread.environmentId}:${superbotThread.threadId}:${message.id}`,
          "workflow_or_compaction",
          baseProvenance,
        );
        continue;
      }

      if (message.superbotConversation !== undefined) {
        const attributed = projectExplicitAttribution({
          record: message.superbotConversation,
          message,
          defaultCreatedAt: createdAt,
        });
        if (attributed.ok) {
          upsertDurable(attributed.entry, true);
        } else if (attributed.reason !== null) {
          recordWithheld(
            `withheld:${superbotThread.environmentId}:${superbotThread.threadId}:${message.id}`,
            attributed.reason,
            baseProvenance,
          );
        }
        continue;
      }

      const directOriginThreadId =
        message.role === "user" &&
        !(typeof message.id === "string" && message.id.startsWith(SUPERBOT_VOICE_WATCH_ID_PREFIX))
          ? (message.senderThreadId ?? message.linkedSender?.threadId ?? null)
          : null;
      const isDelegatedThreadReturn =
        directOriginThreadId !== null && directOriginThreadId !== superbotThread.threadId;

      if (isDelegatedThreadReturn) {
        const knownSenderLabel =
          input.knownThreadTitlesById?.get(directOriginThreadId)?.trim() ||
          message.linkedSender?.title?.trim() ||
          extractQuotedThreadTitle(message.notification?.summary) ||
          "";
        if (!knownSenderLabel) {
          recordWithheld(
            `withheld:${superbotThread.environmentId}:${superbotThread.threadId}:${message.id}`,
            "system_or_notification_dump",
            baseProvenance,
          );
          continue;
        }
        const senderProvenance: SuperbotCapturedProvenance = {
          environmentId: message.linkedSender?.environmentId ?? superbotThread.environmentId,
          threadId: directOriginThreadId,
          label: knownSenderLabel,
          messageId: message.id as MessageId,
          runId: message.runId ?? null,
          capturedAt: createdAt,
        };
        const rawTrimmed = message.text.trim();
        const stripped = rawTrimmed.replace(DELEGATED_RETURN_PREFIX, "").trim();
        const cleaned = stripped.length > 0 ? stripped : rawTrimmed;
        const blockReason = classifyNonHumanTranscriptBlockReason(cleaned);
        if (blockReason !== null) {
          recordWithheld(
            `withheld:${senderProvenance.environmentId}:${directOriginThreadId}:${message.id}`,
            blockReason,
            senderProvenance,
          );
          continue;
        }
        upsertDurable(
          {
            id: `t3bot:${senderProvenance.environmentId}:${directOriginThreadId}:${message.id}`,
            speaker: "t3bot",
            kind: "t3bot_reply",
            speakerLabel: knownSenderLabel,
            text: cleaned,
            status: message.streaming ? "streaming" : "final",
            source: "durable",
            createdAt,
            provenance: senderProvenance,
          },
          true,
        );
        continue;
      }

      if (isSystemOrNotificationDump(message)) {
        recordWithheld(
          `withheld:${superbotThread.environmentId}:${superbotThread.threadId}:${message.id}`,
          "system_or_notification_dump",
          baseProvenance,
        );
        continue;
      }

      if (message.role === "user") {
        // Agent/MCP/thread-injected messages without a valid originating work thread are NEVER human ("You") speech.
        if (isNonHumanInjectedUserMessage(message)) {
          recordWithheld(
            `withheld:${superbotThread.environmentId}:${superbotThread.threadId}:${message.id}`,
            "system_or_notification_dump",
            baseProvenance,
          );
          continue;
        }

        // Genuine human turn: preserve actual human text verbatim (never strip code or paths).
        const text = normalizeHumanConversationText(message.text);
        if (text.length === 0) continue;
        upsertDurable(
          {
            id: `durable:${superbotThread.environmentId}:${superbotThread.threadId}:${message.id}`,
            speaker: "human",
            kind: "human",
            speakerLabel: m(msg("You")),
            text,
            status: message.streaming ? "streaming" : "final",
            source: "durable",
            createdAt,
            provenance: baseProvenance,
          },
          true,
        );
        continue;
      }

      if (message.role === "assistant") {
        if (commentaryMessageIds.has(String(message.id))) {
          recordWithheld(
            `withheld:${superbotThread.environmentId}:${superbotThread.threadId}:${message.id}`,
            "commentary_phase",
            baseProvenance,
          );
          continue;
        }
        const text = message.text.trim();
        if (text.length === 0) continue;
        const blockReason = classifyNonHumanTranscriptBlockReason(text);
        if (blockReason !== null) {
          recordWithheld(
            `withheld:${superbotThread.environmentId}:${superbotThread.threadId}:${message.id}`,
            blockReason,
            baseProvenance,
          );
          continue;
        }
        upsertDurable(
          {
            id: `durable:${superbotThread.environmentId}:${superbotThread.threadId}:${message.id}`,
            speaker: "superbot",
            kind: "superbot",
            // oxlint-disable-next-line t3code/no-untranslated-copy -- product name
            speakerLabel: "Kilne",
            text,
            status: message.streaming ? "streaming" : "final",
            source: "durable",
            createdAt,
            provenance: baseProvenance,
          },
          true,
        );
      }
    }
  }

  // 2. Project genuinely attributed conversational handoffs & replies from watched work threads.
  //    Requires explicit Superbot origin (senderThreadId / linkedSender === superbotThreadId)
  //    with matching non-empty runId — never generic MCP inference or runless fallback.
  if (superbotThread !== null && input.taskThreads && input.taskThreads.length > 0) {
    for (const taskThread of input.taskThreads) {
      if (
        taskThread.environmentId === superbotThread.environmentId &&
        taskThread.threadId === superbotThread.threadId
      ) {
        continue;
      }
      const taskLabel = sanitizeLabel(taskThread.label, "Work thread");
      const { toolBearingRunIds, commentaryMessageIds } = inspectTurnItems(
        taskThread.visibleTurnItems,
      );
      const superbotOriginatedRunIds = new Set<string>();

      for (let index = 0; index < taskThread.messages.length; index++) {
        const message = taskThread.messages[index]!;
        const createdAt = toIsoTimestamp(message.createdAt, 1_000 + index + 1);
        const taskProvenance: SuperbotCapturedProvenance = {
          environmentId: taskThread.environmentId,
          threadId: taskThread.threadId,
          label: taskLabel,
          messageId: message.id as MessageId,
          runId: message.runId ?? null,
          capturedAt: createdAt,
        };

        if (isInternalWorkflowOrCompaction(message)) {
          recordWithheld(
            `withheld:${taskThread.environmentId}:${taskThread.threadId}:${message.id}`,
            "workflow_or_compaction",
            taskProvenance,
          );
          continue;
        }

        if (message.superbotConversation !== undefined) {
          if (
            message.superbotConversation.kind === "superbot_to_t3bot" &&
            typeof message.runId === "string" &&
            message.runId.length > 0
          ) {
            superbotOriginatedRunIds.add(message.runId);
          }
          const attributed = projectExplicitAttribution({
            record: message.superbotConversation,
            message,
            defaultCreatedAt: createdAt,
          });
          if (attributed.ok) {
            upsertDurable(attributed.entry, true);
          } else if (attributed.reason !== null) {
            recordWithheld(
              `withheld:${taskThread.environmentId}:${taskThread.threadId}:${message.id}`,
              attributed.reason,
              taskProvenance,
            );
          }
          continue;
        }

        if (isSystemOrNotificationDump(message)) {
          recordWithheld(
            `withheld:${taskThread.environmentId}:${taskThread.threadId}:${message.id}`,
            "system_or_notification_dump",
            taskProvenance,
          );
          continue;
        }

        if (message.role === "user") {
          if (!hasExplicitSuperbotHandoffOrigin(message, superbotThread.threadId)) {
            recordWithheld(
              `withheld:${taskThread.environmentId}:${taskThread.threadId}:${message.id}`,
              "non_superbot_origin",
              taskProvenance,
            );
            continue;
          }
          if (typeof message.runId === "string" && message.runId.length > 0) {
            superbotOriginatedRunIds.add(message.runId);
          }
          const text = message.text.trim();
          if (text.length === 0) continue;
          const blockReason = classifyNonHumanTranscriptBlockReason(text);
          if (blockReason !== null) {
            recordWithheld(
              `withheld:${taskThread.environmentId}:${taskThread.threadId}:${message.id}`,
              blockReason,
              taskProvenance,
            );
            continue;
          }
          upsertDurable(
            {
              id: `handoff:${taskThread.environmentId}:${taskThread.threadId}:${message.id}`,
              speaker: "superbot",
              kind: "superbot_to_t3bot",
              speakerLabel: m(msg`${{ product: "Kilne" }} → ${{ taskLabel }}`),
              text,
              status: message.streaming ? "streaming" : "final",
              source: "durable",
              createdAt,
              provenance: {
                environmentId: superbotThread.environmentId,
                threadId: superbotThread.threadId,
                // oxlint-disable-next-line t3code/no-untranslated-copy -- product name
                label: "Kilne",
                messageId: message.id as MessageId,
                runId: message.runId ?? null,
                capturedAt: createdAt,
              },
              targetProvenance: taskProvenance,
            },
            true,
          );
          continue;
        }

        if (message.role === "assistant") {
          const belongsToSuperbotRun =
            typeof message.runId === "string" &&
            message.runId.length > 0 &&
            superbotOriginatedRunIds.has(message.runId);
          if (!belongsToSuperbotRun) {
            recordWithheld(
              `withheld:${taskThread.environmentId}:${taskThread.threadId}:${message.id}`,
              "non_superbot_origin",
              taskProvenance,
            );
            continue;
          }
          if (commentaryMessageIds.has(String(message.id))) {
            recordWithheld(
              `withheld:${taskThread.environmentId}:${taskThread.threadId}:${message.id}`,
              "commentary_phase",
              taskProvenance,
            );
            continue;
          }
          const runIsToolBearing =
            message.hasToolActivity === true ||
            (typeof message.runId === "string" &&
              message.runId.length > 0 &&
              toolBearingRunIds.has(message.runId));
          if (runIsToolBearing) {
            recordWithheld(
              `withheld:${taskThread.environmentId}:${taskThread.threadId}:${message.id}`,
              "tool_bearing_run",
              taskProvenance,
            );
            continue;
          }
          const text = message.text.trim();
          if (text.length === 0) continue;
          const blockReason = classifyNonHumanTranscriptBlockReason(text);
          if (blockReason !== null) {
            recordWithheld(
              `withheld:${taskThread.environmentId}:${taskThread.threadId}:${message.id}`,
              blockReason,
              taskProvenance,
            );
            continue;
          }
          upsertDurable(
            {
              id: `t3bot:${taskThread.environmentId}:${taskThread.threadId}:${message.id}`,
              speaker: "t3bot",
              kind: "t3bot_reply",
              speakerLabel: taskLabel,
              text,
              status: message.streaming ? "streaming" : "final",
              source: "durable",
              createdAt,
              provenance: taskProvenance,
            },
            true,
          );
        }
      }
    }
  }

  // Evict any previously retained entry whose underlying message was explicitly withheld in the
  // current snapshot (e.g., once visibleTurnItems loaded and revealed commentary/tool-bearing run).
  if (withheldMessageKeys.size > 0) {
    for (const [id, item] of byId.entries()) {
      const targetKey = item.entry.targetProvenance
        ? provenanceMessageKey(
            item.entry.targetProvenance.environmentId,
            item.entry.targetProvenance.threadId,
            item.entry.targetProvenance.messageId
              ? String(item.entry.targetProvenance.messageId)
              : undefined,
          )
        : null;
      const sourceKey = provenanceMessageKey(
        item.entry.provenance.environmentId,
        item.entry.provenance.threadId,
        item.entry.provenance.messageId ? String(item.entry.provenance.messageId) : undefined,
      );
      if (
        (sourceKey !== null && withheldMessageKeys.has(sourceKey)) ||
        (targetKey !== null && withheldMessageKeys.has(targetKey))
      ) {
        byId.delete(id);
      }
    }
  }

  const sortedDurable = Array.from(byId.values()).sort((left, right) => {
    if (left.createdAtMs !== right.createdAtMs) return left.createdAtMs - right.createdAtMs;
    const kindDiff = KIND_ORDER[left.entry.kind] - KIND_ORDER[right.entry.kind];
    if (kindDiff !== 0) return kindDiff;
    if (left.sourceOrder !== right.sourceOrder) return left.sourceOrder - right.sourceOrder;
    return left.entry.id < right.entry.id ? -1 : left.entry.id > right.entry.id ? 1 : 0;
  });

  const durableEntries = sortedDurable.map((item) => item.entry);
  const combined: SuperbotConversationEntry[] = [...durableEntries];

  // 3. Merge optional live voice turns & provisional heard with reconnect deduplication.
  if (input.voiceTargetsSuperbot === true) {
    const seenVoiceKeys = new Set<string>();
    for (const entry of durableEntries) {
      if (entry.kind === "human" || entry.kind === "superbot") {
        seenVoiceKeys.add(dedupeKeyFor(entry.speaker, entry.text));
      }
    }
    const lastDurableMs =
      sortedDurable.length > 0 ? sortedDurable[sortedDurable.length - 1]!.createdAtMs : 0;
    const superbotEnvId = superbotThread?.environmentId ?? ("env:live-voice" as EnvironmentId);
    const superbotId = superbotThread?.threadId ?? ("thread:live-voice" as ThreadId);

    const liveTurns = input.liveVoiceTurns ?? [];
    for (let index = 0; index < liveTurns.length; index++) {
      const turn = liveTurns[index]!;
      const normalized =
        turn.role === "user"
          ? normalizeHumanConversationText(turn.text)
          : stripSuperbotVoicePrefix(turn.text);
      if (normalized.length === 0) continue;
      if (turn.role === "assistant" && classifyNonHumanTranscriptBlockReason(normalized) !== null) {
        continue;
      }
      const speaker: SuperbotConversationSpeaker = turn.role === "user" ? "human" : "superbot";
      const key = dedupeKeyFor(speaker, normalized);
      if (seenVoiceKeys.has(key)) continue;
      seenVoiceKeys.add(key);
      const createdAt =
        turn.createdAt && turn.createdAt.trim().length > 0
          ? turn.createdAt.trim()
          : new Date(lastDurableMs + (index + 1) * 100).toISOString();
      combined.push({
        id: `voice:${turn.id}`,
        speaker,
        kind: speaker === "human" ? "human" : "superbot",
        // oxlint-disable-next-line t3code/no-untranslated-copy -- product name
        speakerLabel: speaker === "human" ? m(msg("You")) : "Kilne",
        text: normalized,
        status: turn.final ? "final" : "streaming",
        source: "live_voice",
        createdAt,
        provenance: {
          environmentId: superbotEnvId,
          threadId: superbotId,
          // oxlint-disable-next-line t3code/no-untranslated-copy -- product name
          label: speaker === "human" ? m(msg("You")) : "Kilne",
          capturedAt: createdAt,
        },
      });
    }

    const provisional =
      !input.heardFinal && typeof input.provisionalHeard === "string"
        ? normalizeHumanConversationText(input.provisionalHeard)
        : "";
    if (provisional.length > 0 && !seenVoiceKeys.has(dedupeKeyFor("human", provisional))) {
      const createdAt = new Date(lastDurableMs + (liveTurns.length + 1) * 100).toISOString();
      combined.push({
        id: "voice:provisional-heard",
        speaker: "human",
        kind: "human",
        speakerLabel: m(msg("You")),
        text: provisional,
        status: "streaming",
        source: "live_voice",
        createdAt,
        provenance: {
          environmentId: superbotEnvId,
          threadId: superbotId,
          label: m(msg("You")),
          capturedAt: createdAt,
        },
      });
    }
  }

  const trimmedEntries =
    combined.length > maxEntries ? combined.slice(combined.length - maxEntries) : combined;
  const trimmedDurable =
    durableEntries.length > maxEntries
      ? durableEntries.slice(durableEntries.length - maxEntries)
      : durableEntries;

  return {
    conversationScopeKey,
    entries: trimmedEntries,
    durableEntries: trimmedDurable,
    withheld,
  };
}
