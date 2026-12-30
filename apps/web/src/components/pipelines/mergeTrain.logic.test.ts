import type { AnkraMergeTrainEntry } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";

import {
  canMoveToMergeTrainFront,
  mergeTrainEntryExplanation,
  parseAddToMergeTrainForm,
} from "./mergeTrain.logic";

function makeEntry(overrides: Partial<AnkraMergeTrainEntry> = {}): AnkraMergeTrainEntry {
  return {
    id: `entry-${overrides.pullRequestNumber ?? 1}`,
    pullRequestNumber: 1,
    title: "fix: cache",
    author: null,
    headSha: "",
    baseBranch: "main",
    parentPullRequestNumber: null,
    status: "queued",
    attempt: 0,
    testedByRunId: null,
    testedByPullRequestNumber: null,
    mergeCommitSha: null,
    reason: null,
    reasonText: null,
    detail: null,
    isInSideLane: false,
    enqueuedAt: "2026-12-27T10:00:00Z",
    finishedAt: null,
    ...overrides,
  };
}

it("offers move to front only when it would pass an unpassed car", () => {
  const entries = [
    makeEntry({ pullRequestNumber: 1, status: "passed" }),
    makeEntry({ pullRequestNumber: 2, status: "testing" }),
    makeEntry({ pullRequestNumber: 3 }),
    makeEntry({ pullRequestNumber: 4, parentPullRequestNumber: 3 }),
    makeEntry({ pullRequestNumber: 5, status: "merging" }),
  ];
  expect(entries.map((_, index) => canMoveToMergeTrainFront(entries, index))).toEqual([
    false,
    false,
    true,
    false,
    false,
  ]);
});

it("explains an entry with Ankra's sentence, then its code, without repeating the detail", () => {
  expect(mergeTrainEntryExplanation(makeEntry())).toBeNull();
  expect(mergeTrainEntryExplanation(makeEntry({ reason: "base_moved" }))).toBe("base moved");
  expect(
    mergeTrainEntryExplanation(
      makeEntry({ reason: "run_failed", reasonText: "Run failed", detail: "Run failed" }),
    ),
  ).toBe("Run failed");
});

it.each([
  [{ pullRequest: " #412 ", headSha: "", readdReason: "" }, { pullRequestNumber: 412 }],
  [
    { pullRequest: "412", headSha: "A".repeat(40), readdReason: "main was fixed" },
    { pullRequestNumber: 412, headSha: "a".repeat(40), readdReason: "main was fixed" },
  ],
  [{ pullRequest: "0", headSha: "", readdReason: "" }, null],
  [{ pullRequest: "4.5", headSha: "", readdReason: "" }, null],
  [{ pullRequest: "412", headSha: "9f2c1e7", readdReason: "" }, null],
  [{ pullRequest: "412", headSha: "", readdReason: "too short" }, null],
])("parses the add form %#", (form, expected) => {
  const parsed = parseAddToMergeTrainForm(form);
  expect(parsed.ok ? parsed.input : null).toEqual(expected);
});
