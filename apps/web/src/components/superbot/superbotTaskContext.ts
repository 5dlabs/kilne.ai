import type { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { msg } from "gt-react";
import { m } from "~/i18n/messages";
import {
  buildSuperbotTurnPayload,
  collectConfiguredSuperbotThreadIds,
  DEFAULT_SUPERBOT_TASK_FILTER,
  deriveSuperbotStatusFilters,
  deriveSuperbotTaskProgress,
  filterSuperbotTaskOptions,
  isEligibleSuperbotTaskThread,
  resolveSuperbotConversationThreadId,
  resolveSuperbotTaskPickerState,
  type FilteredSuperbotTaskResult,
  type SuperbotStatusFilterOption,
  type SuperbotTaskFilter,
  type SuperbotTaskOption,
  type SuperbotTaskPickerState,
  type SuperbotTaskProgress,
  type SuperbotTaskProgressTone,
  type SuperbotTaskProjectLike,
  type SuperbotTaskProjectOption,
  type SuperbotTaskSelection,
  type SuperbotTaskSelectionState,
  type SuperbotTaskStatus,
  type SuperbotTaskThreadLike,
} from "@t3tools/shared/superbotTaskPicker";
import { useSyncExternalStore } from "react";

export {
  buildSuperbotTurnPayload,
  collectConfiguredSuperbotThreadIds,
  DEFAULT_SUPERBOT_TASK_FILTER,
  deriveSuperbotStatusFilters,
  deriveSuperbotTaskProgress,
  filterSuperbotTaskOptions,
  isEligibleSuperbotTaskThread,
  resolveSuperbotConversationThreadId,
  resolveSuperbotTaskPickerState,
  type FilteredSuperbotTaskResult,
  type SuperbotStatusFilterOption,
  type SuperbotTaskFilter,
  type SuperbotTaskOption,
  type SuperbotTaskPickerState,
  type SuperbotTaskProgress,
  type SuperbotTaskProgressTone,
  type SuperbotTaskProjectLike,
  type SuperbotTaskProjectOption,
  type SuperbotTaskSelection,
  type SuperbotTaskSelectionState,
  type SuperbotTaskStatus,
  type SuperbotTaskThreadLike,
};

const STORAGE_KEY = "t3:superbot-selected-task:v1";

function readPersistedSelection(): SuperbotTaskSelection | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage?.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      typeof (parsed as { environmentId?: unknown }).environmentId !== "string" ||
      typeof (parsed as { threadId?: unknown }).threadId !== "string" ||
      typeof (parsed as { title?: unknown }).title !== "string"
    ) {
      return null;
    }
    const candidate = parsed as { environmentId: string; threadId: string; title: string };
    if (!candidate.environmentId.trim() || !candidate.threadId.trim()) return null;
    return {
      environmentId: candidate.environmentId as EnvironmentId,
      threadId: candidate.threadId as ThreadId,
      title: candidate.title.trim() || m(msg("Untitled thread")),
    };
  } catch {
    return null;
  }
}

function writePersistedSelection(selection: SuperbotTaskSelection | null): void {
  if (typeof window === "undefined") return;
  try {
    if (selection === null) {
      window.localStorage?.removeItem(STORAGE_KEY);
    } else {
      window.localStorage?.setItem(STORAGE_KEY, JSON.stringify(selection));
    }
  } catch {
    // Storage may be unavailable in restricted contexts; keep in-memory selection.
  }
}

let selectedTask: SuperbotTaskSelection | null = readPersistedSelection();
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

export function getSelectedSuperbotTask(): SuperbotTaskSelection | null {
  return selectedTask;
}

/**
 * Updates the task thread selected in Superbot's compact header picker.
 * Purely local selection state: never sends a message, executes a task, invokes a provider,
 * retargets an in-flight turn, or alters Superbot's own conversation history.
 */
export function selectSuperbotTask(next: SuperbotTaskSelection | null): void {
  if (
    selectedTask?.environmentId === next?.environmentId &&
    selectedTask?.threadId === next?.threadId &&
    selectedTask?.title === next?.title
  ) {
    return;
  }
  selectedTask = next;
  writePersistedSelection(next);
  emit();
}

function subscribeSelectedSuperbotTask(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useSelectedSuperbotTask(): SuperbotTaskSelection | null {
  return useSyncExternalStore(subscribeSelectedSuperbotTask, getSelectedSuperbotTask, () => null);
}

export function resetSuperbotTaskContextForTests(): void {
  selectedTask = null;
  writePersistedSelection(null);
  emit();
}

export const SUPERBOT_THREAD_STORAGE_PREFIX = "t3:superbot-thread-id:v1:";

export function superbotThreadScopeKey(
  environmentId: EnvironmentId,
  projectId?: ProjectId | null | undefined,
): string {
  return projectId != null ? `${environmentId}:project:${projectId}` : environmentId;
}

export function readCachedSuperbotThreadId(
  environmentId: EnvironmentId | null,
  projectId?: ProjectId | null | undefined,
): ThreadId | null {
  if (environmentId === null || typeof window === "undefined") return null;
  try {
    const key = superbotThreadScopeKey(environmentId, projectId);
    const raw = window.localStorage?.getItem(`${SUPERBOT_THREAD_STORAGE_PREFIX}${key}`);
    return raw && raw.trim().length > 0 ? (raw.trim() as ThreadId) : null;
  } catch {
    return null;
  }
}
