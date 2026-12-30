import type { AnkraPipelineRunExtrasResult, AnkraPipelineRunStep } from "@t3tools/contracts";
import { formatDuration } from "@t3tools/shared/orchestrationTiming";
import { T, Var } from "gt-react";

import { Alert, AlertDescription, AlertTitle } from "../ui/alert";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Skeleton } from "../ui/skeleton";

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(1)} MB`;
  return `${(mb / 1024).toFixed(2)} GB`;
}

function findingSeverityVariant(severity: string): "error" | "warning" | "info" | "outline" {
  switch (severity.trim().toLowerCase()) {
    case "critical":
    case "high":
    case "error":
      return "error";
    case "medium":
    case "warning":
    case "warn":
      return "warning";
    case "low":
    case "info":
      return "info";
    default:
      return "outline";
  }
}

export function AnkraRunExtrasTabs({
  activeTab,
  extras,
  steps,
  isPending,
  error,
  onRetry,
  onJumpToStep,
}: {
  readonly activeTab: "artifacts" | "tests" | "findings";
  readonly extras: AnkraPipelineRunExtrasResult | null;
  readonly steps: ReadonlyArray<AnkraPipelineRunStep>;
  readonly isPending: boolean;
  readonly error: string | null;
  readonly onRetry: () => void;
  readonly onJumpToStep: (stepId: string) => void;
}) {
  if (error) {
    return (
      <div className="space-y-3">
        <Alert variant="error">
          <AlertTitle>
            <T>Failed to load run details</T>
          </AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
        <Button type="button" size="xs" variant="outline" onClick={onRetry}>
          <T>Retry</T>
        </Button>
      </div>
    );
  }

  if (isPending && extras === null) {
    return (
      <div className="space-y-3">
        <Skeleton className="h-12 w-full" />
        <Skeleton className="h-12 w-full" />
        <Skeleton className="h-12 w-full" />
      </div>
    );
  }

  const stepById = new Map(steps.map((step) => [step.id, step]));

  if (activeTab === "artifacts") {
    const artifacts = extras?.artifacts ?? [];
    if (artifacts.length === 0) {
      return (
        <div className="rounded-xl border border-border bg-card/30 px-6 py-10 text-center text-sm text-muted-foreground">
          <T>No artifacts were uploaded by this run.</T>
        </div>
      );
    }

    return (
      <div className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card/30">
        {artifacts.map((artifact) => {
          const step = artifact.stepId ? stepById.get(artifact.stepId) : undefined;
          return (
            <div
              key={artifact.id}
              className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm"
            >
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="truncate font-medium text-foreground">{artifact.name}</span>
                  <Badge variant="outline" size="sm">
                    {artifact.kind}
                  </Badge>
                  <Badge variant="secondary" size="sm">
                    {artifact.status}
                  </Badge>
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  <span>{artifact.contentType}</span>
                  <span className="tabular-nums">{formatBytes(artifact.sizeBytes)}</span>
                  {step ? (
                    <span>
                      <T>
                        · Step: <Var>{step.displayName}</Var>
                      </T>
                    </span>
                  ) : null}
                  {artifact.expiresAt ? (
                    <span>
                      <T>
                        · Expires <Var>{artifact.expiresAt}</Var>
                      </T>
                    </span>
                  ) : null}
                </div>
              </div>
              {step ? (
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  onClick={() => onJumpToStep(step.id)}
                >
                  <T>Open step logs</T>
                </Button>
              ) : null}
            </div>
          );
        })}
      </div>
    );
  }

  if (activeTab === "tests") {
    const tests = extras?.tests ?? null;
    if (!tests || !tests.hasReports) {
      return (
        <div className="rounded-xl border border-border bg-card/30 px-6 py-10 text-center text-sm text-muted-foreground">
          <T>No test reports were published for this run.</T>
        </div>
      );
    }

    return (
      <div className="flex flex-col gap-4">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
          <div className="rounded-lg border border-border bg-card/40 p-3">
            <div className="text-xs text-muted-foreground">
              <T>Total</T>
            </div>
            <div className="mt-1 font-semibold text-lg text-foreground tabular-nums">
              {tests.counts.total}
            </div>
          </div>
          <div className="rounded-lg border border-border bg-card/40 p-3">
            <div className="text-xs text-muted-foreground">
              <T>Passed</T>
            </div>
            <div className="mt-1 font-semibold text-lg text-success-foreground tabular-nums">
              {tests.counts.passed}
            </div>
          </div>
          <div className="rounded-lg border border-border bg-card/40 p-3">
            <div className="text-xs text-muted-foreground">
              <T>Failed</T>
            </div>
            <div className="mt-1 font-semibold text-lg text-error-foreground tabular-nums">
              {tests.counts.failed}
            </div>
          </div>
          <div className="rounded-lg border border-border bg-card/40 p-3">
            <div className="text-xs text-muted-foreground">
              <T>Skipped</T>
            </div>
            <div className="mt-1 font-semibold text-lg text-muted-foreground tabular-nums">
              {tests.counts.skipped}
            </div>
          </div>
          <div className="rounded-lg border border-border bg-card/40 p-3">
            <div className="text-xs text-muted-foreground">
              <T>Flaky</T>
            </div>
            <div className="mt-1 font-semibold text-lg text-warning-foreground tabular-nums">
              {tests.counts.flaky}
            </div>
          </div>
        </div>

        {tests.durationMs !== null ? (
          <p className="text-xs text-muted-foreground">
            <T>
              Reported test suite duration: <Var>{formatDuration(tests.durationMs)}</Var>
            </T>
          </p>
        ) : null}

        {tests.failed.length === 0 ? (
          <div className="rounded-xl border border-border bg-card/30 px-4 py-6 text-center text-sm text-muted-foreground">
            <T>All reported test cases passed.</T>
          </div>
        ) : (
          <div className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card/30">
            {(() => {
              const seen = new Map<string, number>();
              return tests.failed.map((failedTest) => {
                const baseKey = `${failedTest.suite ?? "suite"}:${failedTest.name}`;
                const occurrence = (seen.get(baseKey) ?? 0) + 1;
                seen.set(baseKey, occurrence);
                return (
                  <div key={`${baseKey}#${occurrence}`} className="p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-medium text-sm text-foreground">{failedTest.name}</span>
                      <div className="flex items-center gap-2 text-xs text-muted-foreground">
                        {failedTest.suite ? <span>{failedTest.suite}</span> : null}
                        {failedTest.durationMs !== null && failedTest.durationMs !== undefined ? (
                          <span className="tabular-nums">
                            {formatDuration(failedTest.durationMs)}
                          </span>
                        ) : null}
                      </div>
                    </div>
                    {failedTest.message ? (
                      <pre className="mt-2 overflow-x-auto whitespace-pre-wrap rounded-md border border-border bg-background/80 p-2.5 font-mono text-xs text-error-foreground">
                        {failedTest.message}
                      </pre>
                    ) : null}
                  </div>
                );
              });
            })()}
          </div>
        )}
      </div>
    );
  }

  const findings = extras?.findings ?? [];
  if (findings.length === 0) {
    return (
      <div className="rounded-xl border border-border bg-card/30 px-6 py-10 text-center text-sm text-muted-foreground">
        <T>No findings were reported for this run.</T>
      </div>
    );
  }

  return (
    <div className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card/30">
      {findings.map((finding) => {
        const step = finding.stepId ? stepById.get(finding.stepId) : undefined;
        return (
          <div
            key={finding.id}
            className="flex flex-wrap items-start justify-between gap-3 px-4 py-3"
          >
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant={findingSeverityVariant(finding.severity)} size="sm">
                  {finding.severity}
                </Badge>
                <Badge variant="outline" size="sm">
                  {finding.tool}
                </Badge>
                {finding.ruleId ? (
                  <span className="font-mono text-xs text-muted-foreground">{finding.ruleId}</span>
                ) : null}
              </div>
              <p className="text-sm font-medium text-foreground">{finding.title}</p>
              {finding.file ? (
                <p className="truncate font-mono text-xs text-muted-foreground">{finding.file}</p>
              ) : null}
            </div>
            {step ? (
              <Button
                type="button"
                size="xs"
                variant="outline"
                onClick={() => onJumpToStep(step.id)}
              >
                {step.displayName}
              </Button>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
