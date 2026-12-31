import { threadErrorText } from "@t3tools/client-runtime/state/threads";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { EnvironmentThreadState } from "@t3tools/client-runtime/state/threads";
import {
  summarizeWatchedThreadProgress,
  type WatchedThreadPhase,
} from "@t3tools/client-runtime/voice-conversation";
import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import { T, Var, useGT, useMessages } from "gt-react-native";
import { useMemo } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { IconButton } from "../../components/ui/IconButton";
import { ListSection } from "../../components/ui/ListSection";
import {
  deriveSuperbotDialogueEntries,
  type SuperbotDialogueAuthorKind,
  type SuperbotDialogueEntry,
  type SuperbotDialogueMode,
  type SuperbotDialogueSourceMessage,
} from "./superbotDialogue.logic";

function phaseTextClass(phase: WatchedThreadPhase): string {
  switch (phase) {
    case "failed":
      return "text-danger-foreground";
    case "waiting":
    case "running":
    case "starting":
    case "queued":
      return "text-foreground";
    case "completed":
    case "idle":
      return "text-foreground-muted";
  }
}

function authorLabelClass(kind: SuperbotDialogueAuthorKind): string {
  switch (kind) {
    case "superbot_delegated":
      return "font-t3-medium text-primary-text";
    case "delegated":
    case "user":
    case "assistant":
      return "font-t3-medium text-foreground";
    case "system":
      return "text-foreground-muted";
  }
}

function entryContainerClass(kind: SuperbotDialogueAuthorKind): string {
  switch (kind) {
    case "superbot_delegated":
      return "rounded-lg border border-primary/40 bg-primary-subtle px-3 py-2";
    case "user":
      return "rounded-lg border border-border-subtle bg-surface-subtle px-3 py-2";
    case "assistant":
    case "delegated":
    case "system":
      return "rounded-lg border border-border-subtle bg-grouped-card px-3 py-2";
  }
}

export function SuperbotDialogueEntriesView(props: {
  readonly messages: ReadonlyArray<SuperbotDialogueSourceMessage> | null | undefined;
  readonly status: EnvironmentThreadState["status"];
  readonly error: string | null;
  readonly mode: SuperbotDialogueMode;
  readonly superbotThreadId: ThreadId | null;
  readonly nowMs: number;
  readonly maxMessages?: number;
  readonly emptyText: string;
  readonly loadingText: string;
}) {
  const {
    messages,
    status,
    error,
    mode,
    superbotThreadId,
    nowMs,
    maxMessages,
    emptyText,
    loadingText,
  } = props;
  const gt = useGT();

  const dialogue = useMemo(
    () =>
      deriveSuperbotDialogueEntries({
        messages,
        mode,
        superbotThreadId,
        nowMs,
        ...(maxMessages !== undefined ? { maxMessages } : {}),
      }),
    [messages, mode, superbotThreadId, nowMs, maxMessages],
  );

  if (dialogue.entries.length === 0) {
    if (error) {
      return (
        <View className="px-4 py-3">
          <Text textRole="footnote" className="text-danger-foreground">
            {error}
          </Text>
        </View>
      );
    }
    if (status === "empty" || status === "synchronizing") {
      return (
        <View className="px-4 py-3">
          <Text textRole="footnote" className="text-foreground-muted">
            {loadingText}
          </Text>
        </View>
      );
    }
    return (
      <View className="px-4 py-3">
        <Text textRole="footnote" className="text-foreground-muted">
          {emptyText}
        </Text>
      </View>
    );
  }

  return (
    <View className="gap-2 px-4 py-3">
      {dialogue.omittedCount > 0 ? (
        <Text textRole="caption" className="text-foreground-muted">
          {gt`Showing latest ${{ shown: dialogue.entries.length }} of ${{ total: dialogue.totalCount }} messages.`}
        </Text>
      ) : null}
      {dialogue.entries.map((entry: SuperbotDialogueEntry) => (
        <View
          key={entry.id}
          accessibilityLabel={`${entry.authorLabel}${entry.timeLabel ? `, ${entry.timeLabel}` : ""}: ${entry.text}`}
          className={`gap-1 ${entryContainerClass(entry.authorKind)}`}
        >
          <View className="flex-row items-center justify-between gap-2">
            <Text textRole="caption" className={authorLabelClass(entry.authorKind)}>
              {entry.authorLabel}
            </Text>
            <Text textRole="caption" className="text-foreground-muted">
              {entry.streaming ? gt`Streaming…` : entry.timeLabel}
            </Text>
          </View>
          <Text textRole="footnote" className="text-foreground">
            {entry.text}
          </Text>
        </View>
      ))}
    </View>
  );
}

export interface SuperbotReadOnlyTaskPaneProps {
  readonly watchedThread: EnvironmentThreadShell | null;
  readonly superbotThreadId: ThreadId | null;
  readonly threadState: EnvironmentThreadState;
  readonly nowMs: number;
  readonly onClear: () => void;
}

/**
 * Strictly read-only view of the selected task thread's real dialogue (including Superbot's
 * separate delegated messages and task replies). Never includes a composer, send button,
 * microphone/Talk control, or mirrored Superbot voice transcript.
 */
export function SuperbotReadOnlyTaskPane(props: SuperbotReadOnlyTaskPaneProps) {
  const { watchedThread, superbotThreadId, threadState, nowMs, onClear } = props;
  const gt = useGT();

  const resolve = useMessages();
  if (!watchedThread) {
    return (
      <ListSection
        title={gt`Task dialogue · Read-only`}
        footer={gt`${{ product: "Kilne" }}'s persistent conversation is the only place to send text or voice.`}
      >
        <View className="gap-1 px-4 py-3">
          <Text textRole="body" className="font-t3-medium text-foreground">
            <T>No task selected</T>
          </Text>
          <Text textRole="footnote" className="text-foreground-muted">
            <T>
              Select a task thread below to read its real dialogue, including any separate messages{" "}
              <Var>{"Kilne"}</Var> delegated to it and the task's replies.
            </T>
          </Text>
        </View>
      </ListSection>
    );
  }

  const projection = Option.getOrNull(threadState.data);
  const error = Option.getOrNull(
    Option.map(threadState.error, (value) => threadErrorText(value, resolve)),
  );
  const livePendingCount =
    projection?.runtimeRequests.filter((req) => req.status === "pending").length ?? 0;
  const shellNeedsInput = watchedThread.hasPendingApprovals || watchedThread.hasPendingUserInput;
  const progress = summarizeWatchedThreadProgress({
    thread: watchedThread,
    runs: projection?.runs ?? null,
    messages: projection?.messages ?? null,
    pendingRequestCount: Math.max(livePendingCount, shellNeedsInput ? 1 : 0),
    nowMs,
  });

  const metaParts = [
    gt`Read-only`,
    progress.providerLabel,
    ...(progress.queuedCount > 0 ? [gt`${{ count: progress.queuedCount }} queued`] : []),
    ...(progress.updatedLabel ? [progress.updatedLabel] : []),
  ];

  return (
    <ListSection
      title={gt`Task dialogue · Read-only`}
      footer={gt`Read-only view of this task's real dialogue. Send text or voice from the ${{ product: "Kilne" }} tab.`}
    >
      <View className="gap-1 border-b border-border-subtle px-4 py-3">
        <View className="flex-row items-center justify-between gap-2">
          <Text textRole="body" className="flex-1 font-t3-medium text-foreground">
            {watchedThread.title.trim() || gt`Untitled thread`}
          </Text>
          <Text textRole="label" className={phaseTextClass(progress.phase)}>
            {progress.phaseLabel}
          </Text>
          <IconButton
            icon="xmark.circle.fill"
            variant="standard"
            tintColorClassName="accent-foreground-muted"
            accessibilityLabel={gt`Clear focused task`}
            onPress={onClear}
          />
        </View>
        <Text textRole="caption" className="text-foreground-muted">
          {metaParts.join(" · ")}
        </Text>
      </View>

      <SuperbotDialogueEntriesView
        messages={projection?.messages}
        status={threadState.status}
        error={error}
        mode="task"
        superbotThreadId={superbotThreadId}
        nowMs={nowMs}
        maxMessages={40}
        loadingText={gt`Loading task dialogue…`}
        emptyText={gt`No messages in this task yet.`}
      />
    </ListSection>
  );
}
