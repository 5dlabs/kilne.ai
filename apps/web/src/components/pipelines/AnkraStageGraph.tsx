import type { AnkraPipelineRunStep } from "@t3tools/contracts";
import { buildAnkraStageGraph, normalizeAnkraStepTone } from "@t3tools/shared/ankraPipeline";
import { T } from "gt-react";

import { cn } from "~/lib/utils";
import { Badge } from "../ui/badge";
import { Tooltip, TooltipPopup, TooltipProvider, TooltipTrigger } from "../ui/tooltip";
import { AnkraPipelineStatusIcon } from "./AnkraPipelineStatusIcon";
import { formatStepDuration } from "./pipelines.logic";

// Matches Tailwind w-56 (224px), h-20 (80px), gap-12 (48px), gap-3 (12px), p-3 (12px).
const CARD_WIDTH = 224;
const CARD_HEIGHT = 80;
const COLUMN_GAP = 48;
const ROW_GAP = 12;
const GRAPH_PADDING = 12;

export function AnkraStageGraph({
  steps,
  selectedStepId,
  onSelectStep,
  nowMs,
}: {
  readonly steps: ReadonlyArray<AnkraPipelineRunStep>;
  readonly selectedStepId: string | null;
  readonly onSelectStep: (stepId: string) => void;
  readonly nowMs: number;
}) {
  if (steps.length === 0) {
    return (
      <div className="flex items-center justify-center rounded-lg border border-border bg-card/40 px-6 py-12 text-sm text-muted-foreground">
        <T>No steps have been reported for this pipeline run yet.</T>
      </div>
    );
  }

  const graph = buildAnkraStageGraph(steps);
  const nodeByKey = new Map(graph.nodes.map((node) => [node.stepKey, node]));
  const selectedNode = graph.nodes.find((node) => node.step.id === selectedStepId) ?? null;

  const columnCount = Math.max(1, graph.columns.length);
  const maxRows = graph.columns.reduce((max, column) => Math.max(max, column.nodes.length), 1);
  const canvasWidth =
    GRAPH_PADDING * 2 + columnCount * CARD_WIDTH + Math.max(0, columnCount - 1) * COLUMN_GAP;
  const canvasHeight =
    GRAPH_PADDING * 2 + maxRows * CARD_HEIGHT + Math.max(0, maxRows - 1) * ROW_GAP;

  return (
    <div className="flex flex-col gap-3">
      {graph.hasCycle ? (
        <p className="text-xs text-warning-foreground">
          <T>Cycle detected in step dependencies; showing deterministic stage order.</T>
        </p>
      ) : null}
      <div className="overflow-x-auto rounded-xl border border-border bg-card/30 p-3">
        <div
          className="relative"
          style={{ width: `${canvasWidth}px`, minHeight: `${canvasHeight}px` }}
          data-ankra-stage-graph=""
        >
          <svg
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 overflow-visible"
            width={canvasWidth}
            height={canvasHeight}
            viewBox={`0 0 ${canvasWidth} ${canvasHeight}`}
          >
            {graph.edges.map((edge) => {
              const from = nodeByKey.get(edge.fromStepKey);
              const to = nodeByKey.get(edge.toStepKey);
              if (!from || !to) return null;

              const startX = GRAPH_PADDING + from.column * (CARD_WIDTH + COLUMN_GAP) + CARD_WIDTH;
              const startY = GRAPH_PADDING + from.row * (CARD_HEIGHT + ROW_GAP) + CARD_HEIGHT / 2;
              const endX = GRAPH_PADDING + to.column * (CARD_WIDTH + COLUMN_GAP);
              const endY = GRAPH_PADDING + to.row * (CARD_HEIGHT + ROW_GAP) + CARD_HEIGHT / 2;
              const controlOffset = Math.max(24, Math.abs(endX - startX) * 0.45);
              const pathData = `M ${startX} ${startY} C ${startX + controlOffset} ${startY}, ${endX - controlOffset} ${endY}, ${endX} ${endY}`;

              const isRelated =
                selectedNode !== null &&
                (selectedNode.stepKey === edge.fromStepKey ||
                  selectedNode.stepKey === edge.toStepKey);

              return (
                <path
                  key={`${edge.fromStepKey}->${edge.toStepKey}`}
                  d={pathData}
                  fill="none"
                  strokeWidth={isRelated ? 2 : 1.5}
                  className={cn(
                    "transition-colors",
                    isRelated ? "stroke-primary" : "stroke-border",
                  )}
                />
              );
            })}
          </svg>

          <TooltipProvider>
            <div className="relative z-10 flex items-start gap-12 p-3">
              {graph.columns.map((column) => (
                <div key={column.index} className="flex shrink-0 flex-col gap-3">
                  {column.nodes.map((node) => {
                    const step = node.step;
                    const isSelected = step.id === selectedStepId;
                    const toneInfo = normalizeAnkraStepTone(step.status, step.outcome);
                    const duration = formatStepDuration(step.startedAt, step.finishedAt, nowMs);
                    const cardButton = (
                      <button
                        type="button"
                        data-ankra-step-card={step.stepKey}
                        aria-pressed={isSelected}
                        onClick={() => onSelectStep(step.id)}
                        className={cn(
                          "group flex h-20 w-56 cursor-pointer flex-col justify-between rounded-lg border px-3 py-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                          isSelected
                            ? "border-primary bg-accent/60 shadow-xs"
                            : toneInfo.tone === "failure"
                              ? "border-error/40 bg-error-surface/40 hover:border-error/70 hover:bg-error-surface/70"
                              : "border-border bg-card hover:border-foreground/30 hover:bg-accent/35",
                        )}
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <AnkraPipelineStatusIcon status={step.status} outcome={step.outcome} />
                          <span className="min-w-0 flex-1 truncate font-medium text-xs text-foreground">
                            {step.displayName}
                          </span>
                          {step.cacheResult ? (
                            <Badge
                              variant={step.cacheResult === "hit" ? "success" : "outline"}
                              size="sm"
                            >
                              {step.cacheResult}
                            </Badge>
                          ) : null}
                        </div>

                        <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                          <span className="min-w-0 truncate">{step.stage}</span>
                          <div className="flex shrink-0 items-center gap-2 tabular-nums">
                            {step.exitCode !== null && step.exitCode !== 0 ? (
                              <span className="font-mono text-error-foreground">
                                exit {step.exitCode}
                              </span>
                            ) : null}
                            <span>{duration ?? toneInfo.label}</span>
                          </div>
                        </div>
                      </button>
                    );

                    if (!step.errorMessage) {
                      return <div key={step.id}>{cardButton}</div>;
                    }

                    return (
                      <Tooltip key={step.id}>
                        <TooltipTrigger render={cardButton} />
                        <TooltipPopup side="bottom">
                          {step.displayName}: {step.errorMessage}
                        </TooltipPopup>
                      </Tooltip>
                    );
                  })}
                </div>
              ))}
            </div>
          </TooltipProvider>
        </div>
      </div>
    </div>
  );
}
