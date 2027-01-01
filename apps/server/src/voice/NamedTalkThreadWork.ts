import { modelSelectionsEqual } from "@t3tools/shared/model";
import {
  CommandId,
  type ModelSelection,
  type ProjectId,
  type RunId,
  type ThreadId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { looksLikeSecret } from "../memory/secretFilter.ts";
import {
  isTerminalRunStatus,
  type ThreadManagementService,
} from "../orchestration-v2/ThreadManagementService.ts";
import { classifyVoiceTurn } from "./turnFilter.ts";
import { bindRealtimeVoiceWork, realtimeVoiceText } from "./VoiceRealtimeWork.ts";
import { bindVoiceThreadWork } from "./VoiceThreadWork.ts";

const NAMED_TALK_PROGRESS_MILESTONES = [
  "planning",
  "inspecting_files",
  "searching_web",
  "running_checks",
  "editing_files",
  "delegating_work",
  "waiting_for_input",
  "wrapping_up",
] as const;

export type NamedTalkProgressMilestone = (typeof NAMED_TALK_PROGRESS_MILESTONES)[number];

/**
 * Extracts only high-level structural lifecycle milestones strictly scoped to `runId`.
 * Never inspects raw tool output, command lines, file diffs, hidden reasoning, draft assistant
 * text, user messages, or secrets.
 */
export function extractSanitizedRunMilestone(
  event: { readonly type: string; readonly payload: Record<string, unknown> },
  runId: string,
): NamedTalkProgressMilestone | null {
  const payload = event.payload;
  if (event.type === "turn-item.updated") {
    if (payload.runId !== runId) return null;
    const itemType = payload.type;
    const status = payload.status;
    if (status === "failed" || status === "cancelled") return null;
    switch (itemType) {
      case "proposed_plan":
      case "todo_list":
        return "planning";
      case "file_search":
        return status === "completed" ? null : "inspecting_files";
      case "web_search":
        return status === "completed" ? null : "searching_web";
      case "command_execution":
        return status === "completed" ? null : "running_checks";
      case "file_change":
        return "editing_files";
      case "subagent":
        return status === "completed" ? "wrapping_up" : "delegating_work";
      case "approval_request":
      case "user_input_request":
        return status === "completed" ? null : "waiting_for_input";
      case "checkpoint":
        return "wrapping_up";
      // Explicitly ignore reasoning, assistant_message, user_message, dynamic_tool, etc.
      default:
        return null;
    }
  }
  if (event.type === "subagent.updated") {
    if (payload.runId !== runId) return null;
    if (payload.status === "running" || payload.status === "pending") return "delegating_work";
    if (payload.status === "completed") return "wrapping_up";
    return null;
  }
  if (event.type === "runtime-request.updated") {
    if (payload.runId !== runId) return null;
    if (payload.status === "pending") return "waiting_for_input";
    return null;
  }
  return null;
}

export const NAMED_TALK_TURN_TIMEOUT_MS = 180_000;

export function bindNamedTalkThreadWork(
  threads: ThreadManagementService["Service"],
  realtime: ReturnType<typeof bindRealtimeVoiceWork>,
  target: { projectId: ProjectId; threadId: ThreadId },
  title: string,
  model: ModelSelection,
  options?: { readonly turnTimeoutMs?: number },
) {
  const turnTimeoutMs = Math.max(1, options?.turnTimeoutMs ?? NAMED_TALK_TURN_TIMEOUT_MS);
  const work = bindVoiceThreadWork(threads, target);
  return async (
    operation: string,
    rawText: string,
    onRun: (runId: string, messageId: string) => void,
    signal: AbortSignal,
    onText?: (delta: { runId: string; messageId: string; sequence: number; text: string }) => void,
    completedResultOnly = false,
    onAccepted?: () => void,
    onProgress?: (progress: {
      runId: string;
      sequence: number;
      milestone: NamedTalkProgressMilestone;
    }) => void,
  ) => {
    const cancel = (runId: RunId) =>
      Effect.runPromise(
        threads.interruptThread({
          ...target,
          runId,
          commandId: CommandId.make(`named-talk-interrupt:${operation}`),
          reason: "Voice interrupted",
        }),
      );
    const text = realtimeVoiceText(rawText, 4000);
    if (text === "[credential removed]" || classifyVoiceTurn(text, false).kind !== "utterance") {
      return { status: "ignored", text: "" };
    }
    signal.throwIfAborted();
    const current = await Effect.runPromise(realtime.find(target.threadId));
    if (!current || !modelSelectionsEqual(current.modelSelection, model)) {
      throw new Error("Named Talk target changed.");
    }
    signal.throwIfAborted();
    signal.throwIfAborted();
    onAccepted?.();
    if (completedResultOnly && /^(?:hey|hi|hello|thanks|thank you)[.!?]*$/i.test(text)) {
      return { status: "ignored", text: "" };
    }
    const needsEventStream =
      onText !== undefined || (completedResultOnly && onProgress !== undefined);
    const afterSequence = needsEventStream
      ? await Effect.runPromise(threads.getThreadEventSequence(target.threadId)).catch(
          () => undefined,
        )
      : undefined;
    signal.throwIfAborted();
    const receipt = await Effect.runPromise(work.submit(operation, text, model, "immediate"));
    const cancelReceipt = async () => {
      if (receipt.status === "queued") {
        try {
          await Effect.runPromise(
            threads.dispatch({
              type: "queued-run.cancel",
              threadId: target.threadId,
              runId: receipt.runId,
              commandId: CommandId.make(`named-talk-cancel-queued:${operation}`),
            }),
          );
          return;
        } catch {
          // A queued run may have started before the cancellation command committed.
        }
      }
      await cancel(receipt.runId);
    };
    let cancellation: ReturnType<typeof cancelReceipt> | undefined;
    const interrupt = () => {
      cancellation ??= cancelReceipt();
      void cancellation.catch(() => undefined);
    };
    signal.addEventListener("abort", interrupt, { once: true });
    if (signal.aborted) interrupt();
    try {
      onRun(receipt.runId, receipt.messageId);
      if (completedResultOnly) {
        const progressAbort = new AbortController();
        const stopProgress = () => progressAbort.abort();
        signal.addEventListener("abort", stopProgress, { once: true });
        if (signal.aborted) stopProgress();
        if (onProgress && afterSequence !== undefined && !progressAbort.signal.aborted) {
          let progressSequence = 0;
          let lastMilestone: NamedTalkProgressMilestone | null = null;
          const progressEvents = threads.streamStoredEventsFrom({
            threadId: target.threadId,
            afterSequence,
          });
          // Observe sanitized milestones asynchronously so progress narration never delays dispatch or final completion.
          void Effect.runPromise(
            progressEvents.pipe(
              Stream.takeUntil(
                ({ event }) =>
                  event.type === "run.updated" &&
                  event.payload.id === receipt.runId &&
                  isTerminalRunStatus(event.payload.status),
              ),
              Stream.runForEach(({ event }) =>
                Effect.sync(() => {
                  if (progressAbort.signal.aborted || signal.aborted) return;
                  const milestone = extractSanitizedRunMilestone(
                    event as unknown as {
                      readonly type: string;
                      readonly payload: Record<string, unknown>;
                    },
                    receipt.runId,
                  );
                  if (!milestone || milestone === lastMilestone) return;
                  lastMilestone = milestone;
                  onProgress({
                    runId: receipt.runId,
                    sequence: ++progressSequence,
                    milestone,
                  });
                }),
              ),
            ),
            { signal: progressAbort.signal },
          ).catch(() => undefined);
        }
        const turnDeadline = new AbortController();
        // oxlint-disable-next-line effecttsgo/global-timers -- Plain async turn deadline AbortController.
        const turnTimer = setTimeout(() => turnDeadline.abort(), turnTimeoutMs);
        const waitSignal = AbortSignal.any([signal, turnDeadline.signal]);
        try {
          const { run, timedOut } = await Effect.runPromise(
            threads.waitForThread({
              ...target,
              runId: receipt.runId,
              timeoutMs: turnTimeoutMs,
            }),
            { signal: waitSignal },
          );
          stopProgress();
          if (timedOut || turnDeadline.signal.aborted) {
            return { status: "timed_out", text: "" };
          }
          if (run?.id !== receipt.runId) throw new Error("Named Talk exact run unavailable.");
          if (run.status !== "completed") return { status: run.status, text: "" };
          if (!modelSelectionsEqual(run.modelSelection, model))
            throw new Error("Named Talk run model changed.");
          const { messages } = await Effect.runPromise(
            threads.getProjectThreadRecords(target, ["messages"], {
              messageRunIds: [receipt.runId],
              messageRoles: ["assistant"],
            }),
            { signal },
          );
          const text = messages
            .filter(
              (message) =>
                message.runId === receipt.runId &&
                message.role === "assistant" &&
                !message.streaming &&
                !looksLikeSecret(message.text),
            )
            .map((message) => message.text)
            .join("\n");
          return { status: run.status, text: text.length <= 16_000 ? text : "" };
        } catch (error) {
          stopProgress();
          if (signal.aborted) {
            await cancellation;
            return { status: "interrupted", text: "" };
          }
          if (turnDeadline.signal.aborted) {
            return { status: "timed_out", text: "" };
          }
          throw error;
        } finally {
          clearTimeout(turnTimer);
          stopProgress();
          signal.removeEventListener("abort", stopProgress);
        }
      }
      if (onText && afterSequence !== undefined) {
        const seen = new Set<string>();
        let sequence = 0;
        let status: string = receipt.status;
        const events = threads.streamStoredEventsFrom({ threadId: target.threadId, afterSequence });
        try {
          await Effect.runPromise(
            events.pipe(
              Stream.takeUntil(
                ({ event }) =>
                  event.type === "run.updated" &&
                  event.payload.id === receipt.runId &&
                  isTerminalRunStatus(event.payload.status),
              ),
              Stream.runForEach(({ event }) =>
                Effect.sync(() => {
                  if (event.type === "run.updated" && event.payload.id === receipt.runId)
                    status = event.payload.status;
                  if (signal.aborted || event.type !== "message.updated") return;
                  const message = event.payload;
                  if (
                    message.runId !== receipt.runId ||
                    message.role !== "assistant" ||
                    message.streaming ||
                    !message.text.trim() ||
                    seen.has(message.id)
                  )
                    return;
                  seen.add(message.id);
                  if (looksLikeSecret(message.text)) return;
                  for (const text of message.text.match(/[^]{1,1000}/gu) ?? []) {
                    if (signal.aborted) break;
                    onText({
                      runId: receipt.runId,
                      messageId: message.id,
                      sequence: ++sequence,
                      text,
                    });
                  }
                }),
              ),
            ),
            { signal },
          );
        } catch {
          if (signal.aborted) {
            await cancellation;
            return { status: "interrupted", text: "" };
          }
          throw new Error("Named Talk run text stream closed.");
        }
        return { status, text: "" };
      }
      const result = await Effect.runPromise(
        Effect.flatten(realtime.watch({ target, title, runId: receipt.runId })),
      );
      if (!result) throw new Error("Named Talk run unavailable.");
      return { status: result.status, text: signal.aborted ? "" : result.text };
    } finally {
      signal.removeEventListener("abort", interrupt);
    }
  };
}
