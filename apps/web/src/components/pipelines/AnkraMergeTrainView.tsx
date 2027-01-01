import { T, useGT, useMessages, Var } from "gt-react";
import type {
  AnkraMergeTrain,
  AnkraMergeTrainEntry,
  AnkraRepository,
} from "@t3tools/contracts/ankraPipeline";
import { AlertTriangleIcon, ExternalLinkIcon, PlusIcon } from "lucide-react";
import { useState } from "react";

import { requestConfirmDialog } from "~/confirmDialog";
import { formatRelativeTimeLabel } from "@t3tools/client-runtime/relative-time";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "../ui/alert";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { ScrollArea } from "../ui/scroll-area";
import { Skeleton } from "../ui/skeleton";
import {
  type AddToMergeTrainInput,
  AnkraAddToMergeTrainDialog,
} from "./AnkraAddToMergeTrainDialog";
import {
  canMoveToMergeTrainFront,
  canRemoveFromMergeTrain,
  mergeTrainEntryExplanation,
  mergeTrainStatusPresentation,
} from "./mergeTrain.logic";

function EntryRow({
  entry,
  place,
  nowMs,
  onOpenRun,
  onOpenPullRequest,
  children,
}: {
  readonly entry: AnkraMergeTrainEntry;
  readonly place: number | null;
  readonly nowMs: number;
  readonly onOpenRun: (runId: string) => void;
  readonly onOpenPullRequest: (pullRequestNumber: number) => void;
  readonly children?: React.ReactNode;
}) {
  const resolve = useMessages();
  const gt = useGT();
  const { label, variant } = mergeTrainStatusPresentation(entry.status);
  const explanation = mergeTrainEntryExplanation(entry);
  const testRunId = entry.testedByRunId;
  const isBatched =
    entry.testedByPullRequestNumber !== null &&
    entry.testedByPullRequestNumber !== entry.pullRequestNumber;

  return (
    <li
      data-ankra-train-entry={entry.pullRequestNumber}
      className="flex flex-wrap items-start gap-3 px-4 py-3"
    >
      {place !== null ? (
        <span className="w-5 shrink-0 pt-0.5 text-right font-mono text-xs text-muted-foreground tabular-nums">
          {place}
        </span>
      ) : null}
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            className="min-w-0 cursor-pointer truncate text-left font-medium text-sm text-foreground hover:underline"
            onClick={() => onOpenPullRequest(entry.pullRequestNumber)}
          >
            #{entry.pullRequestNumber} {entry.title}
          </button>
          <Badge variant={variant} size="sm">
            {label}
          </Badge>
          {entry.isInSideLane ? (
            <Badge variant="warning" size="sm">
              <T>Side lane</T>
            </Badge>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          {entry.author ? <span>{entry.author}</span> : null}
          {entry.headSha ? <span className="font-mono">{entry.headSha.slice(0, 7)}</span> : null}
          {entry.parentPullRequestNumber !== null ? (
            <span>
              <T>
                Stacked on #<Var>{entry.parentPullRequestNumber}</Var>
              </T>
            </span>
          ) : null}
          {entry.attempt > 1 ? (
            <span>
              <T>
                Attempt <Var>{entry.attempt}</Var>
              </T>
            </span>
          ) : null}
          {isBatched ? (
            <span>
              <T>
                Tested with #<Var>{entry.testedByPullRequestNumber}</Var>
              </T>
            </span>
          ) : null}
          <span>
            {place !== null
              ? gt`Added ${{ time: formatRelativeTimeLabel(entry.enqueuedAt, resolve, nowMs) }}`
              : entry.finishedAt
                ? formatRelativeTimeLabel(entry.finishedAt, resolve, nowMs)
                : null}
          </span>
        </div>
        {explanation ? <p className="text-xs text-muted-foreground">{explanation}</p> : null}
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        {testRunId !== null ? (
          <Button type="button" size="xs" variant="outline" onClick={() => onOpenRun(testRunId)}>
            <T>View test run</T>
          </Button>
        ) : null}
        {children}
      </div>
    </li>
  );
}

export function AnkraMergeTrainView({
  repository,
  train,
  isPending,
  error,
  nowMs,
  canChange,
  onRetry,
  onAdd,
  onRemove,
  onMoveToFront,
  onOpenRun,
  onOpenPullRequest,
  onOpenPortal,
}: {
  readonly repository: AnkraRepository;
  readonly train: AnkraMergeTrain | null;
  readonly isPending: boolean;
  readonly error: string | null;
  readonly nowMs: number;
  readonly canChange: boolean;
  readonly onRetry: () => void;
  readonly onAdd: (input: AddToMergeTrainInput) => Promise<string | null>;
  readonly onRemove: (entry: AnkraMergeTrainEntry) => Promise<void>;
  readonly onMoveToFront: (entry: AnkraMergeTrainEntry) => Promise<void>;
  readonly onOpenRun: (runId: string) => void;
  readonly onOpenPullRequest: (pullRequestNumber: number) => void;
  readonly onOpenPortal: () => void;
}) {
  const gt = useGT();
  const [addOpen, setAddOpen] = useState(false);
  const [busyEntryId, setBusyEntryId] = useState<string | null>(null);

  const confirmThen = async (
    entry: AnkraMergeTrainEntry,
    message: string,
    act: (entry: AnkraMergeTrainEntry) => Promise<void>,
  ) => {
    if (busyEntryId !== null) return;
    setBusyEntryId(entry.id);
    const confirmed = await requestConfirmDialog(message, { variant: "destructive" });
    if (confirmed === true) await act(entry);
    setBusyEntryId(null);
  };

  const errorAlert = error ? (
    <Alert variant="error">
      <AlertTitle>
        <T>Failed to load the merge train</T>
      </AlertTitle>
      <AlertDescription>{error}</AlertDescription>
      <AlertAction>
        <Button type="button" size="xs" variant="outline" onClick={onRetry}>
          <T>Retry</T>
        </Button>
      </AlertAction>
    </Alert>
  ) : null;

  if (train === null) {
    return (
      <div className="space-y-2 p-4">
        {errorAlert ?? (isPending ? <Skeleton className="h-40 w-full" /> : null)}
      </div>
    );
  }

  const rowProps = { nowMs, onOpenRun, onOpenPullRequest };

  return (
    <ScrollArea className="min-h-0 flex-1">
      <div className="mx-auto flex max-w-5xl flex-col gap-4 p-4" data-ankra-merge-train="">
        {errorAlert}
        {train.isBaseRed ? (
          <Alert variant="warning">
            <AlertTriangleIcon />
            <AlertTitle>
              <T>
                <Var>{repository.defaultBranch}</Var> is failing
              </T>
            </AlertTitle>
            {train.baseRedSummary ? (
              <AlertDescription>{train.baseRedSummary}</AlertDescription>
            ) : null}
          </Alert>
        ) : null}

        <div className="flex flex-wrap items-center gap-3">
          <div className="min-w-0 flex-1">
            <h2 className="font-semibold text-base text-foreground">
              <T>Merge train</T>
            </h2>
            <p className="text-xs text-muted-foreground">
              {train.enabled
                ? [
                    `Tests ${train.maxCars} pull request${train.maxCars === 1 ? "" : "s"} at once${train.isMaxCarsAuto ? " (automatic)" : ""}`,
                    ...(train.autoAdmit === "on" ? ["Ankra adds green pull requests itself"] : []),
                  ].join(" · ")
                : gt`The merge train is off for this repository. Turn it on in Ankra to queue pull requests.`}
            </p>
          </div>
          {train.enabled ? (
            <Button
              type="button"
              size="xs"
              variant="outline"
              disabled={!canChange}
              onClick={() => setAddOpen(true)}
            >
              <PlusIcon />
              <T>Add pull request</T>
            </Button>
          ) : (
            <Button type="button" size="xs" variant="outline" onClick={onOpenPortal}>
              <T>Set up in Ankra</T>
              <ExternalLinkIcon />
            </Button>
          )}
        </div>

        {train.enabled || train.entries.length > 0 ? (
          <section aria-label={gt`Merge train queue`} className="rounded-lg border border-border">
            {train.entries.length === 0 ? (
              <p className="p-6 text-center text-xs text-muted-foreground">
                <T>No pull requests are on the train.</T>
              </p>
            ) : (
              <ol className="divide-y divide-border">
                {train.entries.map((entry, index) => (
                  <EntryRow key={entry.id} entry={entry} place={index + 1} {...rowProps}>
                    {canMoveToMergeTrainFront(train.entries, index) ? (
                      <Button
                        type="button"
                        size="xs"
                        variant="outline"
                        disabled={!canChange || busyEntryId !== null}
                        onClick={() =>
                          void confirmThen(
                            entry,
                            `Move #${entry.pullRequestNumber} to the front?\nPull requests it passes are rebuilt and their running tests stop. Ankra allows this only for organisation administrators.`,
                            onMoveToFront,
                          )
                        }
                      >
                        <T>Move to front</T>
                      </Button>
                    ) : null}
                    <Button
                      type="button"
                      size="xs"
                      variant="destructive-outline"
                      disabled={
                        !canChange || busyEntryId !== null || !canRemoveFromMergeTrain(entry)
                      }
                      onClick={() =>
                        void confirmThen(
                          entry,
                          `Remove #${entry.pullRequestNumber} from the merge train?\nIts test run stops and Ankra won't merge it. The pull request stays open.`,
                          onRemove,
                        )
                      }
                    >
                      <T>Remove</T>
                    </Button>
                  </EntryRow>
                ))}
              </ol>
            )}
          </section>
        ) : null}

        {train.recent.length > 0 ? (
          <section aria-label={gt`Recently left the merge train`} className="space-y-2">
            <h3 className="font-medium text-sm text-foreground">
              <T>Recently left</T>
            </h3>
            <ul className="divide-y divide-border rounded-lg border border-border">
              {train.recent.map((entry) => (
                <EntryRow key={entry.id} entry={entry} place={null} {...rowProps} />
              ))}
            </ul>
          </section>
        ) : null}
      </div>

      {addOpen ? (
        <AnkraAddToMergeTrainDialog
          repository={repository}
          onClose={() => setAddOpen(false)}
          onAdd={onAdd}
        />
      ) : null}
    </ScrollArea>
  );
}
