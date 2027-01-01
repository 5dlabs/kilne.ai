import type { ProjectId } from "@t3tools/contracts";
import { T, useGT, Var } from "gt-react";
import { AlertCircle, Check, ChevronDown, Loader2, Search, X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { cn } from "./beui/lib/utils";
import {
  DEFAULT_SUPERBOT_TASK_FILTER,
  deriveSuperbotStatusFilters,
  filterSuperbotTaskOptions,
  type SuperbotTaskFilter,
  type SuperbotTaskPickerState,
  type SuperbotTaskProgressTone,
  type SuperbotTaskSelection,
  type SuperbotTaskStatus,
} from "./superbotTaskContext";

const PROGRESS_DOT_CLASS: Record<SuperbotTaskProgressTone, string> = {
  running: "bg-info animate-pulse",
  attention: "bg-warning",
  done: "bg-success",
  error: "bg-destructive",
  idle: "bg-muted-foreground/50",
};

const PROGRESS_PILL_CLASS: Record<SuperbotTaskProgressTone, string> = {
  running: "bg-info/12 text-info-foreground",
  attention: "bg-warning-surface text-warning-foreground",
  done: "bg-success/12 text-success-foreground",
  error: "bg-destructive/12 text-destructive",
  idle: "bg-muted text-muted-foreground",
};

export interface SuperbotThreadPickerProps {
  readonly state: SuperbotTaskPickerState;
  readonly onSelect: (selection: SuperbotTaskSelection | null) => void;
  readonly className?: string | undefined;
}

/**
 * Compact header thread picker for Superbot. Picking a thread updates local read-only
 * context only; Search, Status, and Project filters narrow options with AND semantics
 * without changing the active selection or in-flight turn scope.
 */
export function SuperbotThreadPicker({ state, onSelect, className }: SuperbotThreadPickerProps) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState<SuperbotTaskFilter>(DEFAULT_SUPERBOT_TASK_FILTER);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const listboxId = useId();

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Closes the popout-safe inline dropdown on outside click or Escape within its ownerDocument.
  useEffect(() => {
    if (!open) return;
    const ownerDoc = containerRef.current?.ownerDocument;
    if (!ownerDoc) return;

    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (target && containerRef.current?.contains(target)) return;
      setOpen(false);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      triggerRef.current?.focus();
    };

    ownerDoc.addEventListener("mousedown", handlePointerDown);
    ownerDoc.addEventListener("keydown", handleKeyDown);
    return () => {
      ownerDoc.removeEventListener("mousedown", handlePointerDown);
      ownerDoc.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  const { selection } = state;
  const selectedThreadId = selection.kind === "selected" ? selection.option.threadId : null;
  const statusFilterOptions = deriveSuperbotStatusFilters(state.options, filter.status);
  const filtered = filterSuperbotTaskOptions(state.options, filter, selectedThreadId);

  let triggerTitle = gt`No thread`;
  let triggerProgress: string | null = null;
  let triggerDotClass = "bg-muted-foreground/45";
  let triggerToneClass = "";

  if (selection.kind === "selected") {
    triggerTitle = selection.option.title;
    triggerProgress = selection.option.progress.label;
    triggerDotClass = PROGRESS_DOT_CLASS[selection.option.progress.tone];
    triggerToneClass = PROGRESS_PILL_CLASS[selection.option.progress.tone];
  } else if (selection.kind === "archived") {
    triggerTitle = selection.title;
    triggerProgress = gt`Archived`;
    triggerDotClass = "bg-warning";
    triggerToneClass = PROGRESS_PILL_CLASS.attention;
  } else if (selection.kind === "unavailable") {
    triggerTitle = selection.title;
    triggerProgress = selection.reason === "unauthorized" ? gt`No access` : gt`Unavailable`;
    triggerDotClass = "bg-warning";
    triggerToneClass = PROGRESS_PILL_CLASS.attention;
  } else if (selection.kind === "loading" || state.status === "loading") {
    triggerTitle = selection.kind === "loading" ? selection.title : gt`Threads`;
    triggerProgress = gt`Loading…`;
    triggerDotClass = "bg-muted-foreground/50 animate-pulse";
    triggerToneClass = PROGRESS_PILL_CLASS.idle;
  }

  const handleChoose = (next: SuperbotTaskSelection | null) => {
    onSelect(next);
    setOpen(false);
    triggerRef.current?.focus();
  };

  const showFilterBar = state.status === "ready" || state.projects.length > 0;

  return (
    <div
      ref={containerRef}
      data-slot="superbot-thread-picker"
      data-selection-kind={selection.kind}
      data-picker-status={state.status}
      className={cn("relative shrink-0", className)}
    >
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        aria-label={
          selection.kind === "selected"
            ? gt`Task thread: ${{ triggerTitle }} (${{ triggerProgress }})`
            : selection.kind === "archived"
              ? gt`Task thread archived: ${{ triggerTitle }}`
              : selection.kind === "unavailable"
                ? gt`Task thread unavailable: ${{ triggerTitle }}`
                : gt`Select task thread context`
        }
        onClick={() => setOpen((prev) => !prev)}
        className={cn(
          "inline-flex max-w-[210px] items-center gap-1.5 rounded-full border border-border/80 bg-card/80 px-2.5 py-1 text-left text-2xs text-foreground shadow-xs transition-colors hover:bg-accent/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
          (selection.kind === "archived" || selection.kind === "unavailable") &&
            "border-warning/50 bg-warning-surface",
        )}
      >
        <span
          aria-hidden="true"
          className={cn("size-1.5 shrink-0 rounded-full", triggerDotClass)}
        />
        <span data-slot="superbot-thread-picker-title" className="min-w-0 truncate font-medium">
          {triggerTitle}
        </span>
        {triggerProgress ? (
          <span
            data-slot="superbot-thread-picker-progress"
            className={cn(
              "shrink-0 rounded-full px-1.5 py-px text-3xs font-medium leading-tight",
              triggerToneClass,
            )}
          >
            {triggerProgress}
          </span>
        ) : null}
        <ChevronDown
          aria-hidden="true"
          className={cn(
            "size-3 shrink-0 text-muted-foreground transition-transform",
            open && "rotate-180",
          )}
        />
      </button>

      {open ? (
        <div
          id={listboxId}
          role="dialog"
          aria-label={gt`Task thread context`}
          data-slot="superbot-thread-picker-menu"
          className="absolute top-[calc(100%+6px)] right-0 z-40 w-[296px] max-w-[calc(100vw-2.5rem)] overflow-hidden rounded-2xl border border-border bg-popover text-popover-foreground shadow-lg"
        >
          <div className="border-b border-border/70 px-3 py-2">
            <p className="text-2xs font-semibold text-foreground">
              <T>Task thread context</T>
            </p>
            <p className="mt-0.5 text-3xs text-muted-foreground">
              <T>Read-only progress · Kilne chat stays separate</T>
            </p>
          </div>

          {selection.kind === "archived" || selection.kind === "unavailable" ? (
            <div
              role="status"
              data-slot="superbot-thread-picker-notice"
              className="flex items-start justify-between gap-2 border-b border-border/70 bg-warning-surface px-3 py-2 text-3xs text-warning-foreground"
            >
              <div className="flex min-w-0 items-start gap-1.5">
                <AlertCircle aria-hidden="true" className="mt-0.5 size-3 shrink-0" />
                <p className="leading-snug">
                  <span className="font-medium">{selection.title}</span>{" "}
                  {selection.kind === "archived" ? (
                    <T>is archived. No context will be sent.</T>
                  ) : selection.reason === "unauthorized" ? (
                    <T>is not authorized for this session. No context will be sent.</T>
                  ) : (
                    <T>is no longer available. No context will be sent.</T>
                  )}
                </p>
              </div>
              <button
                type="button"
                aria-label={gt`Clear unavailable thread selection`}
                onClick={() => handleChoose(null)}
                className="inline-flex shrink-0 items-center gap-0.5 rounded-md px-1.5 py-0.5 font-medium hover:bg-warning/20"
              >
                <X aria-hidden="true" className="size-3" />
                <span>
                  <T>Clear</T>
                </span>
              </button>
            </div>
          ) : null}

          {showFilterBar ? (
            <div
              data-slot="superbot-thread-picker-filters"
              className="flex flex-col gap-1.5 border-b border-border/70 bg-muted/25 px-2.5 py-2"
            >
              <div className="relative flex items-center">
                <Search
                  aria-hidden="true"
                  className="pointer-events-none absolute left-2 size-3 text-muted-foreground"
                />
                <input
                  type="search"
                  value={filter.query}
                  onChange={(event) => {
                    const nextQuery = event.target.value;
                    setFilter((prev) => ({ ...prev, query: nextQuery }));
                  }}
                  placeholder={gt`Search threads…`}
                  aria-label={gt`Search task threads`}
                  data-slot="superbot-thread-filter-search"
                  className="h-7 w-full rounded-lg border border-border/80 bg-background py-1 pr-6 pl-6.5 text-2xs text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                />
                {filtered.hasActiveQuery ? (
                  <button
                    type="button"
                    aria-label={gt`Clear search`}
                    data-slot="superbot-thread-filter-search-clear"
                    onClick={() => setFilter((prev) => ({ ...prev, query: "" }))}
                    className="absolute right-1.5 inline-flex size-4 items-center justify-center rounded-sm text-muted-foreground hover:bg-accent hover:text-foreground"
                  >
                    <X aria-hidden="true" className="size-3" />
                  </button>
                ) : null}
              </div>

              <div className="grid grid-cols-2 gap-1.5">
                <div className="flex min-w-0 items-center gap-1">
                  <select
                    aria-label={gt`Filter by status`}
                    data-slot="superbot-thread-filter-status"
                    value={filter.status ?? ""}
                    onChange={(event) => {
                      const raw = event.target.value;
                      setFilter((prev) => ({
                        ...prev,
                        status: raw === "" ? null : (raw as SuperbotTaskStatus),
                      }));
                    }}
                    className={cn(
                      "h-6.5 min-w-0 flex-1 truncate rounded-lg border border-border/80 bg-background px-1.5 text-3xs text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                      filtered.hasActiveStatus && "border-primary/60 bg-primary/5 font-medium",
                    )}
                  >
                    <option value="">
                      <T>Status: All</T>
                    </option>
                    {statusFilterOptions.map((option) => (
                      <option key={option.status} value={option.status}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                  {filtered.hasActiveStatus ? (
                    <button
                      type="button"
                      aria-label={gt`Clear status filter`}
                      data-slot="superbot-thread-filter-status-clear"
                      onClick={() => setFilter((prev) => ({ ...prev, status: null }))}
                      className="inline-flex size-5 shrink-0 items-center justify-center rounded-md border border-border/70 bg-background text-muted-foreground hover:bg-accent hover:text-foreground"
                    >
                      <X aria-hidden="true" className="size-3" />
                    </button>
                  ) : null}
                </div>

                <div className="flex min-w-0 items-center gap-1">
                  <select
                    aria-label={gt`Filter by project`}
                    data-slot="superbot-thread-filter-project"
                    value={filter.projectId ?? ""}
                    onChange={(event) => {
                      const raw = event.target.value;
                      setFilter((prev) => ({
                        ...prev,
                        projectId: raw === "" ? null : (raw as ProjectId),
                      }));
                    }}
                    className={cn(
                      "h-6.5 min-w-0 flex-1 truncate rounded-lg border border-border/80 bg-background px-1.5 text-3xs text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                      filtered.hasActiveProject && "border-primary/60 bg-primary/5 font-medium",
                    )}
                  >
                    <option value="">
                      <T>Project: All</T>
                    </option>
                    {state.projects.map((project) => (
                      <option key={project.id} value={project.id}>
                        {project.name}
                      </option>
                    ))}
                  </select>
                  {filtered.hasActiveProject ? (
                    <button
                      type="button"
                      aria-label={gt`Clear project filter`}
                      data-slot="superbot-thread-filter-project-clear"
                      onClick={() => setFilter((prev) => ({ ...prev, projectId: null }))}
                      className="inline-flex size-5 shrink-0 items-center justify-center rounded-md border border-border/70 bg-background text-muted-foreground hover:bg-accent hover:text-foreground"
                    >
                      <X aria-hidden="true" className="size-3" />
                    </button>
                  ) : null}
                </div>
              </div>

              {filtered.selectedHiddenByFilters && selection.kind === "selected" ? (
                <p
                  data-slot="superbot-thread-picker-selected-hidden"
                  className="text-3xs text-muted-foreground"
                >
                  <T>
                    Active context kept:{" "}
                    <Var>
                      <span className="font-medium text-foreground">{selection.option.title}</span>
                    </Var>
                  </T>
                </p>
              ) : null}
            </div>
          ) : null}

          <div
            role="listbox"
            aria-label={gt`Task threads`}
            className="max-h-56 overflow-y-auto p-1 [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden"
          >
            <button
              type="button"
              role="option"
              aria-selected={selection.kind === "none"}
              data-slot="superbot-thread-option-none"
              onClick={() => handleChoose(null)}
              className={cn(
                "flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-accent/70",
                selection.kind === "none" && "bg-accent/60 font-medium",
              )}
            >
              <span className="truncate text-muted-foreground">
                <T>No thread selected</T>
              </span>
              {selection.kind === "none" ? (
                <Check aria-hidden="true" className="size-3.5 shrink-0 text-primary" />
              ) : null}
            </button>

            {state.status === "loading" ? (
              <div
                data-slot="superbot-thread-picker-loading"
                className="flex items-center gap-2 px-2.5 py-3 text-xs text-muted-foreground"
              >
                <Loader2 aria-hidden="true" className="size-3.5 animate-spin" />
                <span>
                  <T>Loading threads…</T>
                </span>
              </div>
            ) : state.status === "unauthorized" ? (
              <div
                data-slot="superbot-thread-picker-unauthorized"
                className="px-2.5 py-3 text-xs text-muted-foreground"
              >
                <T>This session does not have permission to read threads.</T>
              </div>
            ) : state.status === "empty" ? (
              <div
                data-slot="superbot-thread-picker-empty"
                className="px-2.5 py-3 text-xs text-muted-foreground"
              >
                <T>No active task threads available.</T>
              </div>
            ) : filtered.options.length === 0 ? (
              <div
                data-slot="superbot-thread-picker-filtered-empty"
                className="flex flex-col items-start gap-1.5 px-2.5 py-3 text-xs text-muted-foreground"
              >
                <span>
                  <T>No task threads match the active filters.</T>
                </span>
                {filtered.hasActiveFilters ? (
                  <button
                    type="button"
                    data-slot="superbot-thread-filter-reset"
                    onClick={() => setFilter(DEFAULT_SUPERBOT_TASK_FILTER)}
                    className="rounded-md bg-muted px-2 py-0.5 text-3xs font-medium text-foreground hover:bg-accent"
                  >
                    <T>Clear filters</T>
                  </button>
                ) : null}
              </div>
            ) : (
              filtered.options.map((option) => {
                const isSelected =
                  selection.kind === "selected" && selection.option.threadId === option.threadId;
                return (
                  <button
                    key={option.threadId}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    data-slot="superbot-thread-option"
                    data-thread-id={option.threadId}
                    data-project-id={option.projectId ?? undefined}
                    data-status={option.progress.status}
                    onClick={() =>
                      handleChoose({
                        environmentId: option.environmentId,
                        threadId: option.threadId,
                        title: option.title,
                      })
                    }
                    className={cn(
                      "mt-0.5 flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-accent/70",
                      isSelected && "bg-accent/70 font-medium",
                    )}
                  >
                    <span className="flex min-w-0 flex-1 items-center gap-1.5">
                      <span
                        aria-hidden="true"
                        className={cn(
                          "size-1.5 shrink-0 rounded-full",
                          PROGRESS_DOT_CLASS[option.progress.tone],
                        )}
                      />
                      <span className="flex min-w-0 flex-col">
                        <span className="truncate">{option.title}</span>
                        {option.projectName ? (
                          <span
                            data-slot="superbot-thread-option-project"
                            className="truncate text-3xs text-muted-foreground"
                          >
                            {option.projectName}
                          </span>
                        ) : null}
                      </span>
                    </span>
                    <span className="flex shrink-0 items-center gap-1.5">
                      <span
                        data-slot="superbot-thread-option-progress"
                        className={cn(
                          "rounded-full px-1.5 py-px text-3xs font-medium leading-tight",
                          PROGRESS_PILL_CLASS[option.progress.tone],
                        )}
                      >
                        {option.progress.label}
                      </span>
                      {isSelected ? (
                        <Check aria-hidden="true" className="size-3.5 shrink-0 text-primary" />
                      ) : null}
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
