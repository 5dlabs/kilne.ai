import type { AnkraMergeTrain, AnkraMergeTrainEntry } from "@t3tools/contracts";

import type { AnkraBadgeVariant } from "./pipelines.logic";

type EntryStatus = AnkraMergeTrainEntry["status"];

const STATUS_PRESENTATION: Record<
  EntryStatus,
  { readonly label: string; readonly variant: AnkraBadgeVariant }
> = {
  queued: { label: "Queued", variant: "outline" },
  building: { label: "Building", variant: "info" },
  testing: { label: "Testing", variant: "info" },
  passed: { label: "Passed, waiting to merge", variant: "success" },
  merging: { label: "Merging", variant: "info" },
  merged: { label: "Merged", variant: "success" },
  evicted: { label: "Removed by Ankra", variant: "error" },
  cancelled: { label: "Cancelled", variant: "secondary" },
  unknown: { label: "Unknown", variant: "warning" },
};

export function mergeTrainStatusPresentation(status: EntryStatus) {
  return STATUS_PRESENTATION[status];
}

/** Ankra's own explanation, preferring its sentence over the machine code. */
export function mergeTrainEntryExplanation(entry: AnkraMergeTrainEntry): string | null {
  const parts = [entry.reasonText ?? entry.reason?.replaceAll("_", " ") ?? null, entry.detail];
  const distinct = [...new Set(parts.filter((part): part is string => part !== null))];
  return distinct.length > 0 ? distinct.join(" · ") : null;
}

export function canRemoveFromMergeTrain(entry: AnkraMergeTrainEntry): boolean {
  return entry.status !== "merging";
}

/** Ankra moves only unpassed cars, never past a passed one, and moves a stack by its bottom. */
export function canMoveToMergeTrainFront(
  entries: ReadonlyArray<AnkraMergeTrainEntry>,
  index: number,
): boolean {
  const isMovable = (entry: AnkraMergeTrainEntry | undefined) =>
    entry?.status === "queued" || entry?.status === "building" || entry?.status === "testing";
  const entry = entries[index];
  if (entry === undefined || !isMovable(entry)) return false;
  const isStackedOnActiveEntry = entries.some(
    (other) => other.pullRequestNumber === entry.parentPullRequestNumber,
  );
  return !isStackedOnActiveEntry && entries.slice(0, index).some(isMovable);
}

export function isMergeTrainActive(train: AnkraMergeTrain | null): boolean {
  return train !== null && train.entries.length > 0;
}

export type AddToMergeTrainForm =
  | {
      readonly ok: true;
      readonly input: {
        readonly pullRequestNumber: number;
        readonly headSha?: string;
        readonly readdReason?: string;
      };
    }
  | { readonly ok: false; readonly error: string };

export function parseAddToMergeTrainForm(form: {
  readonly pullRequest: string;
  readonly headSha: string;
  readonly readdReason: string;
}): AddToMergeTrainForm {
  const number = /^#?(\d{1,9})$/u.exec(form.pullRequest.trim())?.[1];
  const pullRequestNumber = Number(number);
  if (number === undefined || pullRequestNumber < 1) {
    return { ok: false, error: "Enter a pull request number, such as 412." };
  }
  const headSha = form.headSha.trim().toLowerCase();
  if (headSha !== "" && !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(headSha)) {
    return { ok: false, error: "Enter the full commit SHA, or leave it blank." };
  }
  const readdReason = form.readdReason.trim();
  if (readdReason !== "" && (readdReason.length < 10 || readdReason.length > 500)) {
    return { ok: false, error: "The reason must be 10 to 500 characters." };
  }
  return {
    ok: true,
    input: {
      pullRequestNumber,
      ...(headSha !== "" ? { headSha } : {}),
      ...(readdReason !== "" ? { readdReason } : {}),
    },
  };
}
