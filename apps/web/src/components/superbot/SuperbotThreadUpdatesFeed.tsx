import type { SuperbotTaskOption } from "@t3tools/shared/superbotTaskPicker";
import { T, useGT, Var } from "gt-react";
import { ChevronDownIcon, ChevronRightIcon } from "lucide-react";
import { useState } from "react";
import type { SuperbotThreadUpdateTile } from "./superbotApprovedFlowProjection";

export interface SuperbotThreadUpdatesFeedProps {
  readonly selectedTask: SuperbotTaskOption | null;
  readonly isLoading: boolean;
  readonly tiles: ReadonlyArray<SuperbotThreadUpdateTile>;
  readonly defaultExpanded?: boolean;
}

function tileSignature(tiles: ReadonlyArray<SuperbotThreadUpdateTile>): string {
  return tiles.map((tile) => `${tile.id}:${tile.headline}:${tile.detailLines.length}`).join("|");
}

function countNewTilesSinceFreeze(
  liveTiles: ReadonlyArray<SuperbotThreadUpdateTile>,
  frozenTiles: ReadonlyArray<SuperbotThreadUpdateTile>,
): number {
  const frozenById = new Map<string, string>(
    frozenTiles.map((tile) => [tile.id, `${tile.headline}:${tile.detailLines.length}`]),
  );
  let delta = 0;
  for (const tile of liveTiles) {
    const prev = frozenById.get(tile.id);
    const curr = `${tile.headline}:${tile.detailLines.length}`;
    if (prev !== curr) {
      delta += 1;
    }
  }
  return delta;
}

/**
 * Collapsible, strictly read-only work-thread update feed scoped to the selected work thread.
 * - Collapsed tiles show plain-language summary + thread source/age only.
 * - Actual tool/step detail lines render only when a tile is explicitly expanded.
 * - Pause/Resume freezes tile list updates only; Talk audio and conversation stay live.
 */
export function SuperbotThreadUpdatesFeed({
  selectedTask,
  isLoading,
  tiles,
  defaultExpanded = false,
}: SuperbotThreadUpdatesFeedProps) {
  const gt = useGT();
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [expandedTileIds, setExpandedTileIds] = useState<ReadonlySet<string>>(() => new Set());
  const [pausedState, setPausedState] = useState<{
    readonly threadId: string | null;
    readonly frozenTiles: ReadonlyArray<SuperbotThreadUpdateTile>;
    readonly frozenSignature: string;
  } | null>(null);

  const activeThreadId = selectedTask?.threadId ?? null;
  const isPausedForCurrentThread = pausedState !== null && pausedState.threadId === activeThreadId;
  const displayedTiles = isPausedForCurrentThread ? pausedState.frozenTiles : tiles;
  const pendingNewCount = isPausedForCurrentThread
    ? countNewTilesSinceFreeze(tiles, pausedState.frozenTiles)
    : 0;

  const handleTogglePause = () => {
    if (isPausedForCurrentThread) {
      setPausedState(null);
      return;
    }
    setPausedState({
      threadId: activeThreadId,
      frozenTiles: tiles,
      frozenSignature: tileSignature(tiles),
    });
  };

  const handleToggleTile = (tileId: string) => {
    setExpandedTileIds((prev) => {
      const next = new Set(prev);
      if (next.has(tileId)) {
        next.delete(tileId);
      } else {
        next.add(tileId);
      }
      return next;
    });
  };

  const pausedLabel =
    pendingNewCount > 0 ? gt`Paused · ${{ count: pendingNewCount }} new` : gt`Paused`;

  return (
    <section
      data-slot="superbot-thread-updates"
      data-selected-task-thread-id={activeThreadId ?? ""}
      data-expanded={expanded ? "true" : "false"}
      data-paused={isPausedForCurrentThread ? "true" : "false"}
      aria-label={
        selectedTask ? gt`Thread updates for ${{ title: selectedTask.title }}` : gt`Thread updates`
      }
      aria-readonly="true"
      className="shrink-0 overflow-hidden rounded-2xl"
    >
      <div
        data-slot="superbot-thread-updates-header"
        className="flex items-center justify-between gap-2 px-3 py-2 text-xs"
      >
        <button
          type="button"
          data-slot="superbot-thread-updates-toggle"
          aria-expanded={expanded}
          onClick={() => setExpanded((prev) => !prev)}
          className="flex min-w-0 flex-1 items-center gap-1.5 text-left font-medium"
        >
          {expanded ? (
            <ChevronDownIcon className="size-3.5 shrink-0" aria-hidden="true" />
          ) : (
            <ChevronRightIcon className="size-3.5 shrink-0" aria-hidden="true" />
          )}
          <span className="truncate">
            <T>Thread updates</T>
          </span>
          {!expanded && selectedTask && tiles.length > 0 ? (
            <span data-slot="superbot-update-meta" className="truncate text-2xs font-normal">
              · {selectedTask.title} ({tiles.length})
            </span>
          ) : null}
        </button>

        {expanded && selectedTask ? (
          <div className="flex shrink-0 items-center gap-2">
            {isPausedForCurrentThread ? (
              <span
                data-slot="superbot-paused-badge"
                className="rounded-full px-2 py-0.5 text-2xs font-medium"
              >
                {pausedLabel}
              </span>
            ) : null}
            <button
              type="button"
              data-slot="superbot-pause-toggle"
              aria-pressed={isPausedForCurrentThread}
              onClick={handleTogglePause}
              className="text-2xs font-medium"
            >
              {isPausedForCurrentThread ? gt`Resume` : gt`Pause`}
            </button>
          </div>
        ) : null}
      </div>

      {expanded ? (
        <div
          data-slot="superbot-thread-updates-body"
          className="max-h-48 space-y-2 overflow-y-auto px-3 pb-3"
        >
          {selectedTask === null ? (
            <p data-slot="superbot-update-meta" className="py-1 text-xs">
              <T>Select a work thread above to follow its updates.</T>
            </p>
          ) : isLoading ? (
            <p data-slot="superbot-update-meta" className="py-1 text-xs">
              <T>
                Loading updates for <Var>{selectedTask.title}</Var>…
              </T>
            </p>
          ) : displayedTiles.length === 0 ? (
            <p data-slot="superbot-update-meta" className="py-1 text-xs">
              <T>
                No updates in <Var>{selectedTask.title}</Var> yet.
              </T>
            </p>
          ) : (
            displayedTiles.map((tile) => {
              const isTileExpanded = expandedTileIds.has(tile.id);
              const metaText = tile.ageLabel
                ? `${tile.threadTitle} · ${tile.ageLabel}`
                : tile.threadTitle;
              return (
                <div
                  key={tile.id}
                  data-slot="superbot-update-tile"
                  data-tile-expanded={isTileExpanded ? "true" : "false"}
                  className="overflow-hidden rounded-xl"
                >
                  <button
                    type="button"
                    data-slot="superbot-update-tile-trigger"
                    aria-expanded={isTileExpanded}
                    onClick={() => handleToggleTile(tile.id)}
                    className="flex w-full items-start justify-between gap-2 px-3 py-2 text-left"
                  >
                    <div className="min-w-0 flex-1">
                      <p
                        data-slot="superbot-update-headline"
                        className="text-xs font-medium leading-snug"
                      >
                        {tile.headline}
                      </p>
                      <p data-slot="superbot-update-meta" className="mt-0.5 text-2xs">
                        {metaText}
                      </p>
                    </div>
                    {isTileExpanded ? (
                      <ChevronDownIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                    ) : (
                      <ChevronRightIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                    )}
                  </button>

                  {isTileExpanded && tile.detailLines.length > 0 ? (
                    <div
                      data-slot="superbot-update-detail"
                      className="space-y-1 px-3 py-2 text-2xs leading-relaxed"
                    >
                      {tile.detailLines.map((line) => (
                        <div key={line.id} className="flex min-w-0 items-baseline gap-1.5">
                          <span
                            data-slot="superbot-update-detail-kind"
                            data-kind={line.kind}
                            className="shrink-0 font-mono text-3xs font-medium"
                          >
                            {line.label}
                          </span>
                          {line.detail ? (
                            <span className="min-w-0 break-words font-mono text-3xs">
                              · {line.detail}
                            </span>
                          ) : null}
                        </div>
                      ))}
                    </div>
                  ) : null}
                </div>
              );
            })
          )}
        </div>
      ) : null}
    </section>
  );
}
