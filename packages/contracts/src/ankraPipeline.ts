import * as Schema from "effect/Schema";
import * as SchemaTransformation from "effect/SchemaTransformation";

import { NonNegativeInt, PositiveInt, TrimmedNonEmptyString } from "./baseSchemas.ts";

export const AnkraPipelineStatus = Schema.Literals([
  "queued",
  "running",
  "concluded",
  "blocked",
  "unknown",
]);
export type AnkraPipelineStatus = typeof AnkraPipelineStatus.Type;

export function normalizeAnkraPipelineStatus(
  status: string | null | undefined,
): AnkraPipelineStatus {
  switch (status?.trim().toLowerCase()) {
    case "queued":
    case "pending":
    case "waiting":
      return "queued";
    case "running":
    case "in_progress":
    case "in-progress":
    case "active":
      return "running";
    case "concluded":
    case "completed":
    case "done":
    case "finished":
      return "concluded";
    case "blocked":
    case "awaiting_approval":
    case "waiting_approval":
      return "blocked";
    default:
      return "unknown";
  }
}

export const TolerantAnkraPipelineStatus = Schema.String.pipe(
  Schema.decodeTo(
    AnkraPipelineStatus,
    SchemaTransformation.transform({
      decode: (raw) => normalizeAnkraPipelineStatus(raw),
      encode: (status) => status,
    }),
  ),
);

export const AnkraRepository = Schema.Struct({
  id: Schema.String,
  organisationId: Schema.String,
  provider: Schema.String,
  owner: Schema.String,
  name: Schema.String,
  credentialName: Schema.String,
  defaultBranch: Schema.String,
  applicationId: Schema.NullOr(Schema.String),
  clusterId: Schema.NullOr(Schema.String),
  mergeTrainEnabled: Schema.Boolean,
  workspacesOnly: Schema.Boolean,
  updatedAt: Schema.String,
  lastTrigger: Schema.optional(Schema.NullOr(Schema.String)),
});
export type AnkraRepository = typeof AnkraRepository.Type;

export const AnkraPipelineRunStep = Schema.Struct({
  id: Schema.String,
  runId: Schema.String,
  stage: Schema.String,
  stepKey: Schema.String,
  displayName: Schema.String,
  kind: Schema.String,
  dependsOn: Schema.Array(Schema.String),
  status: Schema.String,
  outcome: Schema.NullOr(Schema.String),
  exitCode: Schema.NullOr(Schema.Int),
  attempt: Schema.Int,
  timeoutSeconds: Schema.NullOr(Schema.Int),
  startedAt: Schema.NullOr(Schema.String),
  finishedAt: Schema.NullOr(Schema.String),
  cacheResult: Schema.NullOr(Schema.String),
  errorClass: Schema.NullOr(Schema.String),
  errorMessage: Schema.NullOr(Schema.String),
});
export type AnkraPipelineRunStep = typeof AnkraPipelineRunStep.Type;

export const AnkraPipelineRunSummary = Schema.Struct({
  id: Schema.String,
  runId: Schema.String,
  organisationId: Schema.String,
  repositoryId: Schema.String,
  applicationId: Schema.NullOr(Schema.String),
  definitionId: Schema.NullOr(Schema.String),
  runNumber: Schema.Int,
  trigger: Schema.String,
  triggerRef: Schema.String,
  headSha: Schema.String,
  baseSha: Schema.NullOr(Schema.String),
  pullRequestNumber: Schema.NullOr(Schema.Int),
  status: TolerantAnkraPipelineStatus,
  outcome: Schema.NullOr(Schema.String),
  errorClass: Schema.NullOr(Schema.String),
  errorMessage: Schema.NullOr(Schema.String),
  requestedBy: Schema.NullOr(Schema.String),
  authorityState: Schema.NullOr(Schema.String),
  authorityDefinitionId: Schema.NullOr(Schema.String),
  queuedAt: Schema.NullOr(Schema.String),
  startedAt: Schema.NullOr(Schema.String),
  finishedAt: Schema.NullOr(Schema.String),
  displayTitle: Schema.NullOr(Schema.String),
  headBranch: Schema.NullOr(Schema.String),
  portalUrl: Schema.String,
});
export type AnkraPipelineRunSummary = typeof AnkraPipelineRunSummary.Type;

export const AnkraPipelineRunDetail = Schema.Struct({
  ...AnkraPipelineRunSummary.fields,
  steps: Schema.Array(AnkraPipelineRunStep),
  fullRunMessage: Schema.NullOr(Schema.String),
});
export type AnkraPipelineRunDetail = typeof AnkraPipelineRunDetail.Type;

export const AnkraPipelineArtifact = Schema.Struct({
  id: Schema.String,
  runId: Schema.String,
  stepId: Schema.NullOr(Schema.String),
  kind: Schema.String,
  name: Schema.String,
  contentType: Schema.String,
  sizeBytes: Schema.Number,
  status: Schema.String,
  expiresAt: Schema.NullOr(Schema.String),
});
export type AnkraPipelineArtifact = typeof AnkraPipelineArtifact.Type;

export const AnkraPipelineTestCounts = Schema.Struct({
  total: Schema.Number,
  passed: Schema.Number,
  failed: Schema.Number,
  skipped: Schema.Number,
  flaky: Schema.Number,
});
export type AnkraPipelineTestCounts = typeof AnkraPipelineTestCounts.Type;

export const AnkraPipelineFailedTest = Schema.Struct({
  name: Schema.String,
  suite: Schema.optional(Schema.NullOr(Schema.String)),
  durationMs: Schema.optional(Schema.NullOr(Schema.Number)),
  message: Schema.optional(Schema.NullOr(Schema.String)),
});
export type AnkraPipelineFailedTest = typeof AnkraPipelineFailedTest.Type;

export const AnkraPipelineTestSummary = Schema.Struct({
  runId: Schema.String,
  hasReports: Schema.Boolean,
  counts: AnkraPipelineTestCounts,
  durationMs: Schema.NullOr(Schema.Number),
  failed: Schema.Array(AnkraPipelineFailedTest),
});
export type AnkraPipelineTestSummary = typeof AnkraPipelineTestSummary.Type;

export const AnkraPipelineFinding = Schema.Struct({
  id: Schema.String,
  stepId: Schema.NullOr(Schema.String),
  tool: Schema.String,
  severity: Schema.String,
  ruleId: Schema.NullOr(Schema.String),
  title: Schema.String,
  file: Schema.NullOr(Schema.String),
});
export type AnkraPipelineFinding = typeof AnkraPipelineFinding.Type;

export const AnkraPipelineAuthorityRequest = Schema.Struct({
  id: Schema.String,
  repositoryId: Schema.NullOr(Schema.String),
  applicationId: Schema.NullOr(Schema.String),
  definitionId: Schema.NullOr(Schema.String),
  status: Schema.String,
  headSha: Schema.NullOr(Schema.String),
  sections: Schema.Array(Schema.String),
  createdAt: Schema.String,
  portalUrl: Schema.String,
});
export type AnkraPipelineAuthorityRequest = typeof AnkraPipelineAuthorityRequest.Type;

export const AnkraPipelineStepLogLine = Schema.Struct({
  seq: Schema.optional(Schema.Number),
  line: Schema.String,
  stream: Schema.optional(Schema.String),
});
export type AnkraPipelineStepLogLine = typeof AnkraPipelineStepLogLine.Type;

export const AnkraPipelineStepLogsSource = Schema.Literals(["stream", "artifact", "unavailable"]);
export type AnkraPipelineStepLogsSource = typeof AnkraPipelineStepLogsSource.Type;

export const AnkraPipelineStepLogsResult = Schema.Struct({
  stepId: Schema.String,
  source: AnkraPipelineStepLogsSource,
  lines: Schema.Array(AnkraPipelineStepLogLine),
  nextSeq: Schema.optional(Schema.Number),
  retentionExpired: Schema.Boolean,
  note: Schema.NullOr(Schema.String),
});
export type AnkraPipelineStepLogsResult = typeof AnkraPipelineStepLogsResult.Type;

export const AnkraPipelineRunExtrasResult = Schema.Struct({
  artifacts: Schema.Array(AnkraPipelineArtifact),
  tests: Schema.NullOr(AnkraPipelineTestSummary),
  findings: Schema.Array(AnkraPipelineFinding),
});
export type AnkraPipelineRunExtrasResult = typeof AnkraPipelineRunExtrasResult.Type;

export const AnkraMergeTrainEntryStatus = Schema.Literals([
  "queued",
  "building",
  "testing",
  "passed",
  "merging",
  "merged",
  "evicted",
  "cancelled",
  "unknown",
]);
export type AnkraMergeTrainEntryStatus = typeof AnkraMergeTrainEntryStatus.Type;

export const AnkraMergeTrainEntry = Schema.Struct({
  id: Schema.String,
  pullRequestNumber: Schema.Int,
  title: Schema.String,
  author: Schema.NullOr(Schema.String),
  headSha: Schema.String,
  baseBranch: Schema.String,
  parentPullRequestNumber: Schema.NullOr(Schema.Int),
  status: AnkraMergeTrainEntryStatus,
  attempt: Schema.Int,
  /** The run testing this car, which belongs to another entry when the car rides in a batch. */
  testedByRunId: Schema.NullOr(Schema.String),
  testedByPullRequestNumber: Schema.NullOr(Schema.Int),
  mergeCommitSha: Schema.NullOr(Schema.String),
  reason: Schema.NullOr(Schema.String),
  reasonText: Schema.NullOr(Schema.String),
  detail: Schema.NullOr(Schema.String),
  isInSideLane: Schema.Boolean,
  enqueuedAt: Schema.String,
  finishedAt: Schema.NullOr(Schema.String),
});
export type AnkraMergeTrainEntry = typeof AnkraMergeTrainEntry.Type;

export const AnkraMergeTrain = Schema.Struct({
  repositoryId: Schema.String,
  enabled: Schema.Boolean,
  maxCars: Schema.Int,
  isMaxCarsAuto: Schema.Boolean,
  autoAdmit: Schema.String,
  isBaseRed: Schema.Boolean,
  baseRedSummary: Schema.NullOr(Schema.String),
  /** First car first. */
  entries: Schema.Array(AnkraMergeTrainEntry),
  /** Entries that already left the train, newest first. */
  recent: Schema.Array(AnkraMergeTrainEntry),
});
export type AnkraMergeTrain = typeof AnkraMergeTrain.Type;

export const AnkraGetMergeTrainInput = Schema.Struct({
  repositoryId: TrimmedNonEmptyString,
});
export type AnkraGetMergeTrainInput = typeof AnkraGetMergeTrainInput.Type;

export const AnkraAddToMergeTrainInput = Schema.Struct({
  repositoryId: TrimmedNonEmptyString,
  pullRequestNumber: PositiveInt,
  headSha: Schema.optional(
    Schema.String.check(Schema.isPattern(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/)),
  ),
  readdReason: Schema.optional(
    TrimmedNonEmptyString.check(Schema.isMinLength(10), Schema.isMaxLength(500)),
  ),
});
export type AnkraAddToMergeTrainInput = typeof AnkraAddToMergeTrainInput.Type;

export const AnkraMergeTrainEntryInput = Schema.Struct({
  repositoryId: TrimmedNonEmptyString,
  entryId: TrimmedNonEmptyString,
});
export type AnkraMergeTrainEntryInput = typeof AnkraMergeTrainEntryInput.Type;

export const AnkraAuthSource = Schema.Literals(["settings", "env", "cli-config", "none"]);
export type AnkraAuthSource = typeof AnkraAuthSource.Type;

export const AnkraListRepositoriesInput = Schema.Struct({
  provider: Schema.optional(TrimmedNonEmptyString),
  owner: Schema.optional(TrimmedNonEmptyString),
  name: Schema.optional(TrimmedNonEmptyString),
});
export type AnkraListRepositoriesInput = typeof AnkraListRepositoriesInput.Type;

export const AnkraListRepositoriesResult = Schema.Struct({
  configured: Schema.Boolean,
  baseUrl: Schema.String,
  authSource: AnkraAuthSource,
  repositories: Schema.Array(AnkraRepository),
});
export type AnkraListRepositoriesResult = typeof AnkraListRepositoriesResult.Type;

export const AnkraListRunsInput = Schema.Struct({
  repositoryId: TrimmedNonEmptyString,
  limit: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 200 }))),
  cursor: Schema.optional(TrimmedNonEmptyString),
  branch: Schema.optional(TrimmedNonEmptyString),
  trigger: Schema.optional(TrimmedNonEmptyString),
  status: Schema.optional(TrimmedNonEmptyString),
  headSha: Schema.optional(TrimmedNonEmptyString),
});
export type AnkraListRunsInput = typeof AnkraListRunsInput.Type;

export const AnkraListRunsResult = Schema.Struct({
  runs: Schema.Array(AnkraPipelineRunSummary),
  nextCursor: Schema.NullOr(Schema.String),
});
export type AnkraListRunsResult = typeof AnkraListRunsResult.Type;

export const AnkraGetRunInput = Schema.Struct({
  repositoryId: TrimmedNonEmptyString,
  runId: TrimmedNonEmptyString,
});
export type AnkraGetRunInput = typeof AnkraGetRunInput.Type;

export const AnkraGetStepLogsInput = Schema.Struct({
  repositoryId: TrimmedNonEmptyString,
  runId: TrimmedNonEmptyString,
  stepId: TrimmedNonEmptyString,
  fromSeq: Schema.optional(NonNegativeInt),
});
export type AnkraGetStepLogsInput = typeof AnkraGetStepLogsInput.Type;

export const AnkraGetRunExtrasInput = Schema.Struct({
  repositoryId: TrimmedNonEmptyString,
  runId: TrimmedNonEmptyString,
});
export type AnkraGetRunExtrasInput = typeof AnkraGetRunExtrasInput.Type;

export const AnkraListAuthorityRequestsInput = Schema.Struct({
  repositoryId: Schema.optional(TrimmedNonEmptyString),
  status: Schema.optional(TrimmedNonEmptyString),
});
export type AnkraListAuthorityRequestsInput = typeof AnkraListAuthorityRequestsInput.Type;

export const AnkraListAuthorityRequestsResult = Schema.Struct({
  requests: Schema.Array(AnkraPipelineAuthorityRequest),
});
export type AnkraListAuthorityRequestsResult = typeof AnkraListAuthorityRequestsResult.Type;

export const AnkraDispatchRunInput = Schema.Struct({
  repositoryId: TrimmedNonEmptyString,
  ref: Schema.optional(TrimmedNonEmptyString),
  headSha: Schema.optional(TrimmedNonEmptyString),
  fullRun: Schema.optional(Schema.Boolean),
  reason: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(1000))),
});
export type AnkraDispatchRunInput = typeof AnkraDispatchRunInput.Type;

export const AnkraRerunInput = Schema.Struct({
  repositoryId: TrimmedNonEmptyString,
  runId: TrimmedNonEmptyString,
  failedOnly: Schema.optional(Schema.Boolean),
  fullRun: Schema.optional(Schema.Boolean),
});
export type AnkraRerunInput = typeof AnkraRerunInput.Type;

export const AnkraCancelInput = Schema.Struct({
  repositoryId: TrimmedNonEmptyString,
  runId: TrimmedNonEmptyString,
  force: Schema.optional(Schema.Boolean),
});
export type AnkraCancelInput = typeof AnkraCancelInput.Type;

export const AnkraPipelineErrorReason = Schema.Literals([
  "not-configured",
  "unauthenticated",
  "forbidden",
  "not-found",
  "conflict",
  "rate-limited",
  "network",
  "invalid-response",
  "unknown",
]);
export type AnkraPipelineErrorReason = typeof AnkraPipelineErrorReason.Type;

export class AnkraPipelineError extends Schema.TaggedError<AnkraPipelineError>()(
  "AnkraPipelineError",
  {
    operation: Schema.String,
    detail: Schema.String,
    reason: Schema.optional(AnkraPipelineErrorReason),
    statusCode: Schema.optional(Schema.Int),
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return this.detail;
  }
}
