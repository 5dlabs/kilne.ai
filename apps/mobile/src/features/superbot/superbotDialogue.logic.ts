import { formatRelativeTimeCompact } from "@t3tools/client-runtime/voice-conversation";
import type { OrchestrationV2ConversationMessage, ThreadId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { msg } from "gt-react-native";

import { m } from "../../i18n/messages";

export type SuperbotDialogueMode = "superbot" | "task";

export type SuperbotDialogueAuthorKind =
  | "user"
  | "assistant"
  | "superbot_delegated"
  | "delegated"
  | "system";

export type SuperbotDialogueSourceMessage = Pick<
  OrchestrationV2ConversationMessage,
  | "id"
  | "role"
  | "text"
  | "streaming"
  | "createdBy"
  | "creationSource"
  | "senderThreadId"
  | "linkedSender"
  | "workflowScript"
  | "notification"
  | "delegatedCompletion"
  | "idleCompaction"
> & {
  readonly createdAt: DateTime.Utc | string;
};

export interface SuperbotDialogueEntry {
  readonly id: string;
  readonly authorKind: SuperbotDialogueAuthorKind;
  readonly authorLabel: string;
  readonly text: string;
  readonly streaming: boolean;
  readonly timeLabel: string;
}

export interface SuperbotDialogueView {
  readonly entries: ReadonlyArray<SuperbotDialogueEntry>;
  readonly totalCount: number;
  readonly omittedCount: number;
}

const DEFAULT_MAX_MESSAGES = 40;

function toIsoString(value: DateTime.Utc | string): string {
  return typeof value === "string" ? value : DateTime.formatIso(value);
}

/**
 * Formats conversation message text for compact read-only display, turning raw `t3-context://`
 * markdown chips into readable inline labels without altering message meaning.
 */
export function formatDialogueMessageText(
  message: Pick<SuperbotDialogueSourceMessage, "text" | "streaming" | "notification">,
): string {
  const cleaned = message.text
    .replace(/!?\[([^\]]*)\]\(t3-context:\/\/[^)]+\)/g, (_match, label: string) =>
      label.trim().length > 0 ? `[${label.trim()}]` : "",
    )
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (cleaned.length > 0) return cleaned;
  if (message.notification?.summary) return message.notification.summary.trim();
  if (message.streaming) return m(msg("Thinking…"));
  return "";
}

function classifyDialogueAuthor(input: {
  readonly message: SuperbotDialogueSourceMessage;
  readonly mode: SuperbotDialogueMode;
  readonly superbotThreadId: ThreadId | null;
}): {
  readonly authorKind: SuperbotDialogueAuthorKind;
  readonly authorLabel: string;
} {
  const { message, mode, superbotThreadId } = input;

  if (message.role === "system" || message.notification || message.delegatedCompletion) {
    return {
      authorKind: "system",
      authorLabel: message.delegatedCompletion
        ? mode === "superbot"
          ? m(msg("Task update"))
          : m(msg("Delegated update"))
        : m(msg("System")),
    };
  }

  if (message.role === "assistant") {
    return {
      authorKind: "assistant",
      // oxlint-disable-next-line t3code/no-untranslated-copy -- product name
      authorLabel: mode === "superbot" ? "Kilne" : m(msg("Task reply")),
    };
  }

  if (mode === "task") {
    const matchesSuperbot =
      superbotThreadId !== null &&
      (message.senderThreadId === superbotThreadId ||
        message.linkedSender?.threadId === superbotThreadId);
    if (matchesSuperbot) {
      return {
        authorKind: "superbot_delegated",
        authorLabel: m(msg`Kilne · delegated`),
      };
    }
    const isDelegatedByAgent =
      message.senderThreadId !== undefined ||
      message.linkedSender !== undefined ||
      (message.createdBy === "agent" && message.creationSource === "mcp");
    if (isDelegatedByAgent) {
      const linkedTitle = message.linkedSender?.title?.trim();
      return {
        authorKind: "delegated",
        authorLabel: linkedTitle
          ? m(msg`Delegated · ${{ title: linkedTitle }}`)
          : m(msg("Delegated")),
      };
    }
  }

  return {
    authorKind: "user",
    authorLabel: m(msg("You")),
  };
}

/**
 * Projects a thread's real `projection.messages` into chronological dialogue entries.
 * In `"task"` mode this surfaces the selected task's real user turns, Superbot's separate
 * delegated messages, and task assistant replies without ever mirroring Superbot transcripts.
 */
export function deriveSuperbotDialogueEntries(input: {
  readonly messages: ReadonlyArray<SuperbotDialogueSourceMessage> | null | undefined;
  readonly mode: SuperbotDialogueMode;
  readonly superbotThreadId: ThreadId | null;
  readonly nowMs: number;
  readonly maxMessages?: number;
}): SuperbotDialogueView {
  const source = input.messages ?? [];
  if (source.length === 0) {
    return { entries: [], totalCount: 0, omittedCount: 0 };
  }

  const allEntries: SuperbotDialogueEntry[] = [];
  for (const message of source) {
    if (message.workflowScript === true) continue;
    if (message.idleCompaction !== undefined) continue;
    const text = formatDialogueMessageText(message);
    if (text.length === 0) continue;
    const { authorKind, authorLabel } = classifyDialogueAuthor({
      message,
      mode: input.mode,
      superbotThreadId: input.superbotThreadId,
    });
    allEntries.push({
      id: message.id,
      authorKind,
      authorLabel,
      text,
      streaming: message.streaming,
      timeLabel: formatRelativeTimeCompact(toIsoString(message.createdAt), input.nowMs),
    });
  }

  const limit = input.maxMessages ?? DEFAULT_MAX_MESSAGES;
  const totalCount = allEntries.length;
  if (totalCount <= limit) {
    return { entries: allEntries, totalCount, omittedCount: 0 };
  }
  return {
    entries: allEntries.slice(totalCount - limit),
    totalCount,
    omittedCount: totalCount - limit,
  };
}
