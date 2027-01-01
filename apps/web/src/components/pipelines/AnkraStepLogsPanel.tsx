import type { AnkraPipelineRunStep, AnkraPipelineStepLogsResult } from "@t3tools/contracts";
import { normalizeAnkraStepTone, parseAnsiLogLine } from "@t3tools/shared/ankraPipeline";
import { msg, T, useGT, useMessages, Var } from "gt-react";
import {
  ArrowDownToLineIcon,
  CheckIcon,
  CopyIcon,
  OctagonAlertIcon,
  SearchIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { namedClipboardTarget, useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import { cn } from "~/lib/utils";
import { Alert, AlertDescription, AlertTitle } from "../ui/alert";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { ScrollArea } from "../ui/scroll-area";
import { Skeleton } from "../ui/skeleton";
import { AnkraPipelineStatusIcon } from "./AnkraPipelineStatusIcon";
import {
  ankraToneBadgeVariant,
  ansiSegmentClassName,
  findFirstErrorLineIndex,
  formatStepDuration,
  stripAnsiLine,
} from "./pipelines.logic";

function logSourceLabel(source: AnkraPipelineStepLogsResult["source"]) {
  switch (source) {
    case "stream":
      return msg("Live stream");
    case "artifact":
      return msg("Archived artifact");
    case "unavailable":
      return msg("Unavailable");
  }
}

export function AnkraStepLogsPanel({
  steps,
  selectedStepId,
  onSelectStep,
  logs,
  isPending,
  error,
  onRetry,
  nowMs,
  isRunActive,
}: {
  readonly steps: ReadonlyArray<AnkraPipelineRunStep>;
  readonly selectedStepId: string | null;
  readonly onSelectStep: (stepId: string) => void;
  readonly logs: AnkraPipelineStepLogsResult | null;
  readonly isPending: boolean;
  readonly error: string | null;
  readonly onRetry: () => void;
  readonly nowMs: number;
  readonly isRunActive: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const [searchQuery, setSearchQuery] = useState("");
  const [followLogs, setFollowLogs] = useState(isRunActive);
  const [highlightedLineIndex, setHighlightedLineIndex] = useState<number | null>(null);
  const lineRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const scrollBottomRef = useRef<HTMLDivElement | null>(null);

  const { copyToClipboard, isCopied } = useCopyToClipboard({
    target: namedClipboardTarget("pipeline step log"),
  });

  const selectedStep = steps.find((step) => step.id === selectedStepId) ?? steps[0] ?? null;
  const lines = logs?.lines ?? [];
  const firstErrorIndex = findFirstErrorLineIndex(lines);

  const trimmedQuery = searchQuery.trim().toLowerCase();
  const visibleEntries = lines
    .map((entry, index) => ({
      entry,
      index,
      stripped: stripAnsiLine(entry.line),
    }))
    .filter((item) =>
      trimmedQuery.length === 0 ? true : item.stripped.toLowerCase().includes(trimmedQuery),
    );

  const activeStepId = selectedStep?.id ?? null;
  const lineCount = lines.length;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- auto-scrolls the log viewport to the tail while Follow mode is active
  useEffect(() => {
    if (!followLogs || activeStepId === null || lineCount === 0) return;
    scrollBottomRef.current?.scrollIntoView({ block: "end" });
  }, [activeStepId, followLogs, lineCount]);

  const handleJumpToFirstError = () => {
    if (firstErrorIndex < 0) return;
    setFollowLogs(false);
    if (trimmedQuery.length > 0) {
      setSearchQuery("");
    }
    setHighlightedLineIndex(firstErrorIndex);
    const targetNode = lineRefs.current.get(firstErrorIndex);
    if (targetNode) {
      targetNode.scrollIntoView({ block: "center" });
    }
  };

  const handleCopyRawLog = () => {
    const content = lines.map((entry) => stripAnsiLine(entry.line)).join("\n");
    copyToClipboard(content, undefined);
  };

  const stepTone = selectedStep
    ? normalizeAnkraStepTone(selectedStep.status, selectedStep.outcome)
    : null;

  return (
    <div className="flex min-h-96 flex-1 flex-col overflow-hidden rounded-xl border border-border bg-card/40 lg:flex-row">
      <div className="flex shrink-0 flex-col border-b border-border lg:w-64 lg:border-r lg:border-b-0">
        <div className="border-b border-border px-3 py-2 text-xs font-medium text-muted-foreground">
          <T>
            Steps (<Var>{steps.length}</Var>)
          </T>
        </div>
        <ScrollArea className="max-h-52 lg:max-h-none lg:flex-1">
          <div className="flex flex-col gap-1 p-2">
            {steps.map((step) => {
              const active = step.id === selectedStep?.id;
              const duration = formatStepDuration(step.startedAt, step.finishedAt, nowMs);
              return (
                <button
                  key={step.id}
                  type="button"
                  data-ankra-log-step={step.stepKey}
                  aria-current={active ? "true" : undefined}
                  onClick={() => {
                    setHighlightedLineIndex(null);
                    onSelectStep(step.id);
                  }}
                  className={cn(
                    "flex w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-2 text-left text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                    active
                      ? "bg-accent text-accent-foreground"
                      : "text-foreground hover:bg-accent/50",
                  )}
                >
                  <AnkraPipelineStatusIcon status={step.status} outcome={step.outcome} />
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium">{step.displayName}</div>
                    <div className="flex items-center gap-1.5 text-muted-foreground">
                      <span className="truncate">{step.stage}</span>
                      {duration ? <span>· {duration}</span> : null}
                    </div>
                  </div>
                  {step.exitCode !== null && step.exitCode !== 0 ? (
                    <span className="shrink-0 font-mono text-error-foreground">
                      {step.exitCode}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>
        </ScrollArea>
      </div>

      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2">
          {selectedStep ? (
            <div className="flex min-w-0 items-center gap-2">
              <span className="truncate font-medium text-sm text-foreground">
                {selectedStep.displayName}
              </span>
              {stepTone ? (
                <Badge variant={ankraToneBadgeVariant(stepTone.tone)} size="sm">
                  {stepTone.label}
                </Badge>
              ) : null}
              {logs ? (
                <Badge variant="outline" size="sm">
                  {m(logSourceLabel(logs.source))}
                </Badge>
              ) : null}
            </div>
          ) : null}

          <div className="ms-auto flex flex-wrap items-center gap-2">
            <div className="flex h-7 w-48 items-center gap-1.5 rounded-md border border-input bg-background px-2 text-foreground">
              <SearchIcon className="size-3.5 shrink-0 text-muted-foreground" />
              <Input
                unstyled
                type="search"
                size="compact"
                aria-label={gt`Filter step logs`}
                placeholder={gt`Filter logs...`}
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
              />
            </div>

            <Button
              type="button"
              size="xs"
              variant="outline"
              disabled={firstErrorIndex < 0}
              onClick={handleJumpToFirstError}
            >
              <OctagonAlertIcon />
              <T>Jump to first error</T>
            </Button>

            <Button
              type="button"
              size="xs"
              variant={followLogs ? "secondary" : "outline"}
              aria-pressed={followLogs}
              onClick={() => setFollowLogs((current) => !current)}
            >
              <ArrowDownToLineIcon />
              <T>Follow</T>
            </Button>

            <Button
              type="button"
              size="xs"
              variant="outline"
              disabled={lines.length === 0}
              onClick={handleCopyRawLog}
            >
              {isCopied ? <CheckIcon /> : <CopyIcon />}
              {isCopied ? <T>Copied</T> : <T>Copy raw log</T>}
            </Button>
          </div>
        </div>

        {logs?.retentionExpired ? (
          <div className="p-3 pb-0">
            <Alert variant="warning">
              <AlertTitle>
                <T>Log retention expired</T>
              </AlertTitle>
              <AlertDescription>
                {logs.note ?? <T>These step logs are no longer available from Ankra.</T>}
              </AlertDescription>
            </Alert>
          </div>
        ) : logs?.note ? (
          <div className="p-3 pb-0">
            <Alert variant="info">
              <AlertDescription>{logs.note}</AlertDescription>
            </Alert>
          </div>
        ) : null}

        {error ? (
          <div className="p-4">
            <Alert variant="error">
              <AlertTitle>
                <T>Failed to load step logs</T>
              </AlertTitle>
              <AlertDescription>{error}</AlertDescription>
            </Alert>
            <div className="mt-3">
              <Button type="button" size="xs" variant="outline" onClick={onRetry}>
                <T>Retry</T>
              </Button>
            </div>
          </div>
        ) : isPending && logs === null ? (
          <div className="space-y-2 p-4">
            <Skeleton className="h-4 w-3/4" />
            <Skeleton className="h-4 w-1/2" />
            <Skeleton className="h-4 w-5/6" />
          </div>
        ) : visibleEntries.length === 0 ? (
          <div className="flex flex-1 items-center justify-center p-8 text-xs text-muted-foreground">
            {lines.length === 0 ? (
              <T>No log lines have been emitted for this step yet.</T>
            ) : (
              <T>No log lines matched your filter.</T>
            )}
          </div>
        ) : (
          <ScrollArea className="min-h-0 flex-1">
            <div
              className="min-h-full bg-background/80 py-2 font-mono text-xs leading-5"
              data-ankra-log-lines=""
            >
              {visibleEntries.map(({ entry, index }) => {
                const segments = parseAnsiLogLine(entry.line);
                const isHighlighted = highlightedLineIndex === index;
                const isStderr = entry.stream?.toLowerCase() === "stderr";
                let segmentOffset = 0;
                return (
                  <div
                    key={`${entry.seq ?? index}-${index}`}
                    ref={(node) => {
                      if (node) {
                        lineRefs.current.set(index, node);
                      } else {
                        lineRefs.current.delete(index);
                      }
                    }}
                    data-line-index={index}
                    className={cn(
                      "flex min-w-0 items-baseline gap-3 px-3 py-0.5 hover:bg-accent/30",
                      isHighlighted && "bg-warning-surface/70 ring-1 ring-warning/40",
                    )}
                  >
                    <span className="w-10 shrink-0 select-none text-right text-muted-foreground tabular-nums">
                      {entry.seq ?? index + 1}
                    </span>
                    <span
                      className={cn(
                        "min-w-0 flex-1 whitespace-pre-wrap break-all",
                        isStderr ? "text-error-foreground" : "text-foreground",
                      )}
                    >
                      {segments.length === 0
                        ? " "
                        : segments.map((segment) => {
                            const key = `${segmentOffset}:${segment.fg ?? ""}:${segment.bold ? "b" : ""}`;
                            segmentOffset += segment.text.length;
                            return (
                              <span key={key} className={ansiSegmentClassName(segment)}>
                                {segment.text}
                              </span>
                            );
                          })}
                    </span>
                  </div>
                );
              })}
              <div ref={scrollBottomRef} aria-hidden="true" />
            </div>
          </ScrollArea>
        )}
      </div>
    </div>
  );
}
