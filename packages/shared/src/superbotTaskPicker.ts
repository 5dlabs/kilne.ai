import {
  isProviderNativeSubagentThread,
  type EnvironmentId,
  type OrchestrationMessageContext,
  type OrchestrationV2ThreadShell,
  type ProjectId,
  type ThreadId,
} from "@t3tools/contracts";
import { superbotTaskContextRecord } from "./composerContextReferences.ts";

export interface SuperbotTaskSelection {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly title: string;
}

export type SuperbotTaskProgressTone = "running" | "attention" | "done" | "error" | "idle";

/**
 * Existing orchestration thread/run statuses surfaced directly in the Superbot task picker.
 * No synthetic or remapped statuses are invented.
 */
export type SuperbotTaskStatus =
  | "running"
  | "waiting"
  | "queued"
  | "preparing"
  | "starting"
  | "completed"
  | "idle"
  | "failed"
  | "interrupted";

export interface SuperbotTaskProgress {
  readonly status: SuperbotTaskStatus;
  readonly label: string;
  readonly tone: SuperbotTaskProgressTone;
}

export interface SuperbotTaskProjectOption {
  readonly id: ProjectId;
  readonly name: string;
}

export interface SuperbotTaskOption {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly projectId: ProjectId | null;
  readonly projectName: string | null;
  readonly title: string;
  readonly updatedAt: string;
  readonly progress: SuperbotTaskProgress;
}

export type SuperbotTaskSelectionState =
  | { readonly kind: "none" }
  | { readonly kind: "loading"; readonly threadId: ThreadId; readonly title: string }
  | { readonly kind: "selected"; readonly option: SuperbotTaskOption }
  | { readonly kind: "archived"; readonly threadId: ThreadId; readonly title: string }
  | {
      readonly kind: "unavailable";
      readonly threadId: ThreadId;
      readonly title: string;
      readonly reason: "unauthorized" | "unavailable";
    };

export interface SuperbotTaskPickerState {
  readonly status: "loading" | "unauthorized" | "empty" | "ready";
  readonly options: ReadonlyArray<SuperbotTaskOption>;
  readonly projects: ReadonlyArray<SuperbotTaskProjectOption>;
  readonly selection: SuperbotTaskSelectionState;
}

export interface SuperbotTaskFilter {
  readonly query: string;
  readonly status: SuperbotTaskStatus | null;
  readonly projectId: ProjectId | null;
}

export const DEFAULT_SUPERBOT_TASK_FILTER: SuperbotTaskFilter = {
  query: "",
  status: null,
  projectId: null,
};

export interface SuperbotStatusFilterOption {
  readonly status: SuperbotTaskStatus;
  readonly label: string;
  readonly tone: SuperbotTaskProgressTone;
}

const STATUS_FILTER_CATALOG: ReadonlyArray<SuperbotStatusFilterOption> = [
  { status: "running", label: "Running", tone: "running" },
  { status: "waiting", label: "Waiting", tone: "attention" },
  { status: "completed", label: "Done", tone: "done" },
  { status: "idle", label: "Idle", tone: "idle" },
  { status: "failed", label: "Failed", tone: "error" },
  { status: "queued", label: "Queued", tone: "running" },
  { status: "interrupted", label: "Stopped", tone: "idle" },
  { status: "starting", label: "Starting", tone: "running" },
  { status: "preparing", label: "Preparing", tone: "running" },
];

const ALWAYS_VISIBLE_STATUS_FILTERS: ReadonlySet<SuperbotTaskStatus> = new Set([
  "running",
  "waiting",
  "completed",
  "idle",
  "failed",
]);

export interface SuperbotTaskThreadLike {
  readonly environmentId: EnvironmentId;
  readonly id: ThreadId;
  readonly projectId?: ProjectId | null | undefined;
  readonly title: string;
  readonly updatedAt: string;
  readonly archivedAt: string | null;
  readonly lineage: {
    readonly sideChat?: boolean | undefined;
  };
  readonly runtime?:
    | {
        readonly status?: string | undefined;
      }
    | null
    | undefined;
  readonly latestRun?:
    | {
        readonly status?: string | undefined;
      }
    | null
    | undefined;
  readonly hasPendingApprovals?: boolean | undefined;
  readonly hasPendingUserInput?: boolean | undefined;
  readonly blockedOnThreadWait?: boolean | undefined;
  readonly source?: Pick<OrchestrationV2ThreadShell, "creationSource" | "lineage"> | undefined;
}

export interface SuperbotTaskProjectLike {
  readonly environmentId?: EnvironmentId | undefined;
  readonly id: ProjectId;
  readonly name: string;
}

export function deriveSuperbotTaskProgress(shell: SuperbotTaskThreadLike): SuperbotTaskProgress {
  if (shell.hasPendingApprovals) {
    return { status: "waiting", label: "Needs approval", tone: "attention" };
  }
  if (shell.hasPendingUserInput) {
    return { status: "waiting", label: "Needs input", tone: "attention" };
  }
  if (shell.blockedOnThreadWait) {
    return { status: "waiting", label: "Waiting", tone: "attention" };
  }
  const status = shell.runtime?.status ?? shell.latestRun?.status ?? "idle";
  switch (status) {
    case "preparing":
      return { status, label: "Preparing", tone: "running" };
    case "queued":
      return { status, label: "Queued", tone: "running" };
    case "starting":
      return { status, label: "Starting", tone: "running" };
    case "running":
      return { status, label: "Running", tone: "running" };
    case "waiting":
      return { status, label: "Waiting", tone: "attention" };
    case "completed":
      return { status, label: "Done", tone: "done" };
    case "failed":
      return { status, label: "Failed", tone: "error" };
    case "interrupted":
      return { status, label: "Stopped", tone: "idle" };
    default:
      return { status: "idle", label: "Idle", tone: "idle" };
  }
}

export function isEligibleSuperbotTaskThread(
  thread: SuperbotTaskThreadLike,
  environmentId: EnvironmentId,
  conversationThreadId: ThreadId | null | undefined,
  excludedThreadIds?: ReadonlySet<ThreadId> | undefined,
): boolean {
  if (thread.environmentId !== environmentId) return false;
  if (thread.archivedAt !== null) return false;
  if (thread.lineage.sideChat === true) return false;
  if (thread.source && isProviderNativeSubagentThread(thread.source)) return false;
  if (conversationThreadId && thread.id === conversationThreadId) return false;
  if (excludedThreadIds?.has(thread.id)) return false;
  return true;
}

export function resolveSuperbotTaskPickerState(input: {
  readonly environmentId: EnvironmentId | null;
  readonly canRead: boolean;
  readonly shellStatus: string | null;
  readonly hasShellSnapshot: boolean;
  readonly activeThreads: ReadonlyArray<SuperbotTaskThreadLike>;
  readonly projects?: ReadonlyArray<SuperbotTaskProjectLike> | undefined;
  readonly archivedThreadIds?: ReadonlySet<ThreadId> | undefined;
  readonly selected: SuperbotTaskSelection | null;
  readonly conversationThreadId?: ThreadId | null | undefined;
  readonly excludedThreadIds?: ReadonlySet<ThreadId> | undefined;
}): SuperbotTaskPickerState {
  const {
    environmentId,
    canRead,
    shellStatus,
    hasShellSnapshot,
    activeThreads,
    projects,
    archivedThreadIds,
    selected,
    conversationThreadId,
    excludedThreadIds,
  } = input;

  if (!canRead) {
    return {
      status: "unauthorized",
      options: [],
      projects: [],
      selection: selected
        ? {
            kind: "unavailable",
            threadId: selected.threadId,
            title: selected.title,
            reason: "unauthorized",
          }
        : { kind: "none" },
    };
  }

  const isLoading =
    environmentId === null ||
    (!hasShellSnapshot &&
      (shellStatus === null || shellStatus === "empty" || shellStatus === "synchronizing"));

  if (isLoading) {
    return {
      status: "loading",
      options: [],
      projects: [],
      selection: selected
        ? { kind: "loading", threadId: selected.threadId, title: selected.title }
        : { kind: "none" },
    };
  }

  const projectNameById = new Map<ProjectId, string>();
  for (const project of projects ?? []) {
    if (project.environmentId !== undefined && project.environmentId !== environmentId) continue;
    const trimmed = project.name.trim();
    projectNameById.set(project.id, trimmed || project.id);
  }

  const options: SuperbotTaskOption[] = activeThreads
    .filter((thread) =>
      isEligibleSuperbotTaskThread(thread, environmentId, conversationThreadId, excludedThreadIds),
    )
    .map((thread) => {
      const projectId = thread.projectId ?? null;
      const projectName = projectId === null ? null : (projectNameById.get(projectId) ?? projectId);
      return {
        environmentId: thread.environmentId,
        threadId: thread.id,
        projectId,
        projectName,
        title: thread.title.trim() || "Untitled thread",
        updatedAt: thread.updatedAt,
        progress: deriveSuperbotTaskProgress(thread),
      };
    })
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));

  const projectOptions = deriveSuperbotProjectFilters(options, projects, environmentId);

  let selection: SuperbotTaskSelectionState = { kind: "none" };
  if (selected !== null) {
    if (selected.environmentId !== environmentId) {
      selection = {
        kind: "unavailable",
        threadId: selected.threadId,
        title: selected.title,
        reason: "unauthorized",
      };
    } else {
      const matched = options.find((option) => option.threadId === selected.threadId);
      if (matched) {
        selection = { kind: "selected", option: matched };
      } else {
        const archivedActive = activeThreads.find(
          (thread) =>
            thread.environmentId === environmentId &&
            thread.id === selected.threadId &&
            thread.archivedAt !== null,
        );
        if (archivedActive || archivedThreadIds?.has(selected.threadId)) {
          selection = {
            kind: "archived",
            threadId: selected.threadId,
            title: archivedActive?.title.trim() || selected.title,
          };
        } else {
          selection = {
            kind: "unavailable",
            threadId: selected.threadId,
            title: selected.title,
            reason: "unavailable",
          };
        }
      }
    }
  }

  return {
    status: options.length === 0 ? "empty" : "ready",
    options,
    projects: projectOptions,
    selection,
  };
}

/**
 * Returns the compact Status filter options: core existing statuses (Running, Waiting,
 * Done, Idle, Failed) plus any additional existing statuses currently present in `options`.
 */
export function deriveSuperbotStatusFilters(
  options: ReadonlyArray<SuperbotTaskOption>,
  activeStatus?: SuperbotTaskStatus | null,
): ReadonlyArray<SuperbotStatusFilterOption> {
  const present = new Set<SuperbotTaskStatus>(options.map((option) => option.progress.status));
  if (activeStatus) present.add(activeStatus);
  return STATUS_FILTER_CATALOG.filter(
    (entry) => ALWAYS_VISIBLE_STATUS_FILTERS.has(entry.status) || present.has(entry.status),
  );
}

/**
 * Returns distinct project filter options from known projects and active task options,
 * sorted deterministically by display name (Hermes-safe).
 */
export function deriveSuperbotProjectFilters(
  options: ReadonlyArray<SuperbotTaskOption>,
  projects?: ReadonlyArray<SuperbotTaskProjectLike> | undefined,
  environmentId?: EnvironmentId | null | undefined,
): ReadonlyArray<SuperbotTaskProjectOption> {
  const byId = new Map<ProjectId, string>();
  for (const project of projects ?? []) {
    if (
      environmentId != null &&
      project.environmentId !== undefined &&
      project.environmentId !== environmentId
    ) {
      continue;
    }
    const name = project.name.trim() || project.id;
    byId.set(project.id, name);
  }
  for (const option of options) {
    if (option.projectId !== null && !byId.has(option.projectId)) {
      byId.set(option.projectId, option.projectName?.trim() || option.projectId);
    }
  }
  return [...byId.entries()]
    .map(([id, name]) => ({ id, name }))
    .sort((left, right) => {
      const byName = left.name.localeCompare(right.name, undefined, { sensitivity: "base" });
      return byName !== 0 ? byName : left.id.localeCompare(right.id);
    });
}

export interface FilteredSuperbotTaskResult {
  readonly options: ReadonlyArray<SuperbotTaskOption>;
  readonly hasActiveFilters: boolean;
  readonly hasActiveQuery: boolean;
  readonly hasActiveStatus: boolean;
  readonly hasActiveProject: boolean;
  readonly selectedHiddenByFilters: boolean;
}

/**
 * Applies search query, Status filter, and Project filter with AND semantics.
 * Never mutates the active task selection or in-flight turn scope.
 */
export function filterSuperbotTaskOptions(
  options: ReadonlyArray<SuperbotTaskOption>,
  filter: SuperbotTaskFilter,
  selectedThreadId?: ThreadId | null,
): FilteredSuperbotTaskResult {
  const normalizedQuery = filter.query.trim().toLowerCase();
  const hasActiveQuery = normalizedQuery.length > 0;
  const hasActiveStatus = filter.status !== null;
  const hasActiveProject = filter.projectId !== null;
  const hasActiveFilters = hasActiveQuery || hasActiveStatus || hasActiveProject;

  const matched = options.filter((option) => {
    if (filter.status !== null && option.progress.status !== filter.status) {
      return false;
    }
    if (filter.projectId !== null && option.projectId !== filter.projectId) {
      return false;
    }
    if (hasActiveQuery) {
      const haystack = [
        option.title,
        option.projectName ?? "",
        option.projectId ?? "",
        option.progress.label,
      ]
        .join(" ")
        .toLowerCase();
      if (!haystack.includes(normalizedQuery)) {
        return false;
      }
    }
    return true;
  });

  const selectedExistsInUnfiltered =
    selectedThreadId != null && options.some((option) => option.threadId === selectedThreadId);
  const selectedExistsInFiltered =
    selectedThreadId != null && matched.some((option) => option.threadId === selectedThreadId);

  return {
    options: matched,
    hasActiveFilters,
    hasActiveQuery,
    hasActiveStatus,
    hasActiveProject,
    selectedHiddenByFilters:
      hasActiveFilters && selectedExistsInUnfiltered && !selectedExistsInFiltered,
  };
}

export interface SuperbotThreadSettingsLike {
  readonly superbotThreadId?: ThreadId | null | undefined;
  readonly voiceRouterThreadId?: ThreadId | null | undefined;
  readonly superbotThreadIdsByProject?: Readonly<Record<string, ThreadId>> | null | undefined;
}

/** Collects every configured global and per-project Superbot thread ID for an environment. */
export function collectConfiguredSuperbotThreadIds(
  settings: SuperbotThreadSettingsLike | null | undefined,
): ReadonlySet<ThreadId> {
  const ids = new Set<ThreadId>();
  if (!settings) return ids;
  if (settings.superbotThreadId) ids.add(settings.superbotThreadId);
  if (settings.voiceRouterThreadId) ids.add(settings.voiceRouterThreadId);
  if (settings.superbotThreadIdsByProject) {
    for (const threadId of Object.values(settings.superbotThreadIdsByProject)) {
      if (threadId) ids.add(threadId);
    }
  }
  return ids;
}

export function isConfiguredSuperbotThreadId(
  settings: SuperbotThreadSettingsLike | null | undefined,
  threadId: ThreadId,
): boolean {
  if (!settings) return false;
  if (settings.superbotThreadId === threadId || settings.voiceRouterThreadId === threadId) {
    return true;
  }
  if (settings.superbotThreadIdsByProject) {
    for (const configured of Object.values(settings.superbotThreadIdsByProject)) {
      if (configured === threadId) return true;
    }
  }
  return false;
}

/**
 * Resolves the Super Thread ID for Superbot: isolated strictly to `projectId` when set,
 * or global IDs then `superbotThreadIdsByProject` when omitted. Skips unavailable,
 * un-listed (`liveThreadIds`), or non-live (`isLiveThread`) candidates.
 */
export function resolveSuperbotConversationThreadId(input: {
  readonly projectId?: ProjectId | null | undefined;
  readonly superbotThreadIdsByProject?: Readonly<Record<string, ThreadId>> | null | undefined;
  readonly superbotThreadId: ThreadId | null | undefined;
  readonly provisionedThreadId?: ThreadId | null | undefined;
  readonly voiceRouterThreadId?: ThreadId | null | undefined;
  readonly unavailableThreadIds?: ReadonlySet<ThreadId> | undefined;
  readonly liveThreadIds?: ReadonlySet<ThreadId> | undefined;
  readonly isLiveThread?: ((threadId: ThreadId) => boolean) | undefined;
}): ThreadId | null {
  const candidates =
    input.projectId != null
      ? [input.superbotThreadIdsByProject?.[input.projectId], input.provisionedThreadId]
      : [
          input.superbotThreadId,
          input.provisionedThreadId,
          input.voiceRouterThreadId,
          ...Object.values(input.superbotThreadIdsByProject ?? {}),
        ];
  for (const candidate of candidates) {
    if (candidate == null) continue;
    if (input.unavailableThreadIds?.has(candidate)) continue;
    if (input.liveThreadIds !== undefined && !input.liveThreadIds.has(candidate)) continue;
    if (input.isLiveThread !== undefined && !input.isLiveThread(candidate)) continue;
    return candidate;
  }
  return null;
}

/**
 * Builds the immutable outbound payload for a Superbot user message at submit time.
 * Only an authorized active selected task thread produces a `superbot-task` context record;
 * no-selection, loading, archived, or unavailable states never attach stale task context.
 */
export function buildSuperbotTurnPayload(input: {
  readonly text: string;
  readonly selection: SuperbotTaskSelectionState;
}): {
  readonly text: string;
  readonly context?: OrchestrationMessageContext | undefined;
} {
  if (input.selection.kind !== "selected") {
    return { text: input.text };
  }
  const { option } = input.selection;
  return {
    text: input.text,
    context: {
      version: 1,
      records: [
        superbotTaskContextRecord(
          { environmentId: option.environmentId, threadId: option.threadId },
          option.title,
        ),
      ],
    },
  };
}
