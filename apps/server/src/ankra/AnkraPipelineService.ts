import {
  AnkraPipelineError,
  DEFAULT_ANKRA_BASE_URL,
  normalizeAnkraPipelineStatus,
  requireSettingsSecretLiteral,
  isSecretReference,
  SettingsSecretUnresolvedError,
  type AnkraAddToMergeTrainInput,
  type AnkraAuthSource,
  type AnkraCancelInput,
  type AnkraDispatchRunInput,
  type AnkraGetMergeTrainInput,
  type AnkraGetRunExtrasInput,
  type AnkraGetRunInput,
  type AnkraGetStepLogsInput,
  type AnkraListAuthorityRequestsInput,
  type AnkraListAuthorityRequestsResult,
  type AnkraListRepositoriesInput,
  type AnkraListRepositoriesResult,
  type AnkraListRunsInput,
  type AnkraListRunsResult,
  type AnkraMergeTrain,
  type AnkraMergeTrainEntry,
  type AnkraMergeTrainEntryInput,
  AnkraMergeTrainEntryStatus,
  type AnkraPipelineArtifact,
  type AnkraPipelineAuthorityRequest,
  type AnkraPipelineErrorReason,
  type AnkraPipelineFailedTest,
  type AnkraPipelineFinding,
  type AnkraPipelineRunDetail,
  type AnkraPipelineRunExtrasResult,
  type AnkraPipelineRunStep,
  type AnkraPipelineRunSummary,
  type AnkraPipelineStepLogLine,
  type AnkraPipelineStepLogsResult,
  type AnkraPipelineTestSummary,
  type AnkraRepository,
  type AnkraRerunInput,
  type PullRequestBuild,
  type PullRequestBuildJob,
  type PullRequestCheckStatus,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { ankraPortalRepoUrl, ankraPortalRunUrl } from "@t3tools/shared/ankraPipeline";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import {
  FetchHttpClient,
  HttpClient,
  HttpClientRequest,
  type HttpClientResponse,
} from "effect/http";

import * as SecretResolver from "@t3tools/secret-provider-core/server/SecretResolver";
import { requireSettingsSecret } from "../secrets/settingsSecretValue.ts";
import * as ServerSettings from "../serverSettings.ts";

const REPOSITORY_CACHE_TTL_MS = 5 * 60_000;
const REPOSITORY_CACHE_MAX_ENTRIES = 64;
const PULL_REQUEST_BUILD_TIMEOUT = Duration.seconds(4);
const API_REQUEST_TIMEOUT = Duration.seconds(15);
const MANUAL_REDIRECT: RequestInit = { redirect: "manual" };
const MAX_DOWNLOAD_REDIRECTS = 4;
const MAX_REFUSAL_DETAIL_LENGTH = 500;

interface ResolvedAnkraConfig {
  readonly enabled: boolean;
  readonly baseUrl: string;
  readonly token: string | null;
  readonly authSource: AnkraAuthSource;
}

interface AnkraYamlConfig {
  readonly token: string | null;
  readonly baseUrl: string | null;
}

interface RawRecord {
  readonly [key: string]: unknown;
}

const decodeUnknownJson = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Unknown));

function isRecord(value: unknown): value is RawRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function nullableString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? value : null;
}

function asBoolean(value: unknown, fallback = false): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function nullableInt(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return Math.trunc(value);
}

function intOrDefault(value: unknown, fallback: number): number {
  return nullableInt(value) ?? fallback;
}

function numberOrZero(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function nullableNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function stringArray(value: unknown): Array<string> {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string");
}

function normalizeBaseUrl(raw: string): string {
  return raw.trim().replace(/\/+$/u, "");
}

function validateHttpBaseUrl(
  operation: string,
  baseUrl: string,
): Effect.Effect<URL, AnkraPipelineError> {
  const parsed = URL.parse(baseUrl);
  if (
    parsed === null ||
    (parsed.protocol !== "https:" && parsed.protocol !== "http:") ||
    parsed.username !== "" ||
    parsed.password !== ""
  ) {
    return Effect.fail(
      new AnkraPipelineError({
        operation,
        reason: "not-configured",
        detail: "Ankra base URL must be a valid HTTP or HTTPS URL.",
      }),
    );
  }
  return Effect.succeed(parsed);
}

function stripYamlScalarQuotes(rawValue: string): string | null {
  const trimmed = rawValue.trim();
  if (
    trimmed.length === 0 ||
    trimmed === "~" ||
    trimmed === "null" ||
    trimmed === "|" ||
    trimmed === ">"
  ) {
    return null;
  }

  const firstChar = trimmed[0];
  if (firstChar === '"' || firstChar === "'") {
    let endIndex = -1;
    for (let index = 1; index < trimmed.length; index += 1) {
      const char = trimmed[index];
      if (firstChar === '"' && char === "\\") {
        index += 1;
        continue;
      }
      if (char === firstChar) {
        endIndex = index;
        break;
      }
    }
    if (endIndex === -1) return null;
    const remainder = trimmed.slice(endIndex + 1).trim();
    if (remainder.length > 0 && !remainder.startsWith("#")) {
      return null;
    }
    const inner = trimmed.slice(1, endIndex);
    const unescaped =
      firstChar === '"'
        ? inner.replace(/\\(.)/gu, (_, escaped: string) =>
            escaped === "n" ? "\n" : escaped === "t" ? "\t" : escaped,
          )
        : inner.replace(/''/gu, "'");
    const result = unescaped.trim();
    return result.length > 0 ? result : null;
  }

  const commentIndex = trimmed.search(/\s#/u);
  const unquoted = (commentIndex === -1 ? trimmed : trimmed.slice(0, commentIndex)).trim();
  if (unquoted.length === 0 || unquoted === "~" || unquoted === "null") {
    return null;
  }
  return unquoted;
}

/** Parses top-level `token:` and `base-url:` scalars from `~/.ankra.yaml`, ignoring nested keys. */
export function parseAnkraYamlConfig(content: string): AnkraYamlConfig {
  let token: string | null = null;
  let baseUrl: string | null = null;

  for (const rawLine of content.split(/\r?\n/u)) {
    if (rawLine.length === 0 || /^\s/u.test(rawLine)) continue;
    const trimmed = rawLine.trim();
    if (trimmed.length === 0 || trimmed.startsWith("#") || trimmed === "---" || trimmed === "...") {
      continue;
    }
    const match = /^([a-zA-Z0-9_-]+)\s*:\s*(.*)$/u.exec(rawLine);
    if (match === null) continue;
    const [, key, rawValue = ""] = match;
    if (key === "token") {
      token = stripYamlScalarQuotes(rawValue);
    } else if (key === "base-url") {
      const parsed = stripYamlScalarQuotes(rawValue);
      baseUrl = parsed === null ? null : normalizeBaseUrl(parsed);
    }
  }

  return { token, baseUrl };
}

function statusToReason(status: number): AnkraPipelineErrorReason {
  if (status === 401) return "unauthenticated";
  if (status === 403) return "forbidden";
  if (status === 404) return "not-found";
  if (status === 409 || status === 422) return "conflict";
  if (status === 429) return "rate-limited";
  return "unknown";
}

function statusToDetail(status: number): string {
  switch (status) {
    case 401:
      return "Ankra rejected the API token.";
    case 403:
      return "Ankra denied access to this resource.";
    case 404:
      return "The requested Ankra resource was not found.";
    case 409:
    case 422:
      return "Ankra rejected the request due to the resource's current state.";
    case 429:
      return "Ankra API rate limit exceeded. Try again shortly.";
    default:
      return `Ankra API request failed with HTTP ${status}.`;
  }
}

function statusToError(
  operation: string,
  status: number,
  refusal: string | null = null,
): AnkraPipelineError {
  return new AnkraPipelineError({
    operation,
    reason: statusToReason(status),
    statusCode: status,
    detail: refusal ?? statusToDetail(status),
  });
}

function formatLastTrigger(value: unknown): string | null {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  if (!isRecord(value)) return null;
  const kind = nullableString(value.kind ?? value.trigger);
  return kind;
}

function decodeRepository(raw: unknown): AnkraRepository | null {
  if (!isRecord(raw)) return null;
  const id = nullableString(raw.id);
  if (id === null) return null;
  const lastTrigger = formatLastTrigger(raw.last_trigger ?? raw.lastTrigger);
  return {
    id,
    organisationId: asString(
      raw.organisation_id ?? raw.organisationId ?? raw.organization_id ?? raw.organizationId,
    ),
    provider: asString(raw.provider, "github"),
    owner: asString(raw.owner),
    name: asString(raw.name),
    credentialName: asString(raw.credential_name ?? raw.credentialName),
    defaultBranch: asString(raw.default_branch ?? raw.defaultBranch, "main"),
    applicationId: nullableString(raw.application_id ?? raw.applicationId),
    clusterId: nullableString(raw.cluster_id ?? raw.clusterId),
    mergeTrainEnabled: asBoolean(raw.merge_train_enabled ?? raw.mergeTrainEnabled),
    workspacesOnly: asBoolean(raw.workspaces_only ?? raw.workspacesOnly),
    updatedAt: asString(raw.updated_at ?? raw.updatedAt),
    ...(lastTrigger !== null ? { lastTrigger } : {}),
  };
}

function decodeRunStep(raw: unknown, fallbackRunId: string): AnkraPipelineRunStep | null {
  if (!isRecord(raw)) return null;
  const id = nullableString(raw.id);
  if (id === null) return null;
  const stepKey = asString(raw.step_key ?? raw.stepKey ?? raw.key, id);
  return {
    id,
    runId: asString(raw.run_id ?? raw.runId, fallbackRunId),
    stage: asString(raw.stage, "default"),
    stepKey,
    displayName: asString(raw.display_name ?? raw.displayName ?? raw.name, stepKey),
    kind: asString(raw.kind, "command"),
    dependsOn: stringArray(raw.depends_on ?? raw.dependsOn),
    status: asString(raw.status, "unknown"),
    outcome: nullableString(raw.outcome),
    exitCode: nullableInt(raw.exit_code ?? raw.exitCode),
    attempt: intOrDefault(raw.attempt, 1),
    timeoutSeconds: nullableInt(raw.timeout_seconds ?? raw.timeoutSeconds),
    startedAt: nullableString(raw.started_at ?? raw.startedAt),
    finishedAt: nullableString(raw.finished_at ?? raw.finishedAt),
    cacheResult: nullableString(raw.cache_result ?? raw.cacheResult),
    errorClass: nullableString(raw.error_class ?? raw.errorClass),
    errorMessage: nullableString(raw.error_message ?? raw.errorMessage),
  };
}

function decodeRunSummary(
  raw: unknown,
  baseUrl: string,
  fallbackRepositoryId?: string,
): AnkraPipelineRunSummary | null {
  if (!isRecord(raw)) return null;
  // Ankra addresses pipeline runs by `id`; `run_id` is the umbrella execution run ID.
  const id = nullableString(raw.id ?? raw.run_id ?? raw.runId);
  const runId = nullableString(raw.run_id ?? raw.runId) ?? id;
  if (id === null || runId === null) return null;
  const organisationId = asString(
    raw.organisation_id ?? raw.organisationId ?? raw.organization_id ?? raw.organizationId,
  );
  const repositoryId = asString(raw.repository_id ?? raw.repositoryId, fallbackRepositoryId ?? "");
  const portalUrl =
    nullableString(raw.portal_url ?? raw.portalUrl) ??
    ankraPortalRunUrl(baseUrl, repositoryId, id, organisationId);

  return {
    id,
    runId,
    organisationId,
    repositoryId,
    applicationId: nullableString(raw.application_id ?? raw.applicationId),
    definitionId: nullableString(raw.definition_id ?? raw.definitionId),
    runNumber: intOrDefault(raw.run_number ?? raw.runNumber ?? raw.number, 0),
    trigger: asString(raw.trigger),
    triggerRef: asString(raw.trigger_ref ?? raw.triggerRef),
    headSha: asString(raw.head_sha ?? raw.headSha),
    baseSha: nullableString(raw.base_sha ?? raw.baseSha),
    pullRequestNumber: nullableInt(raw.pull_request_number ?? raw.pullRequestNumber),
    status: normalizeAnkraPipelineStatus(nullableString(raw.status)),
    outcome: nullableString(raw.outcome),
    errorClass: nullableString(raw.error_class ?? raw.errorClass),
    errorMessage: nullableString(raw.error_message ?? raw.errorMessage),
    requestedBy: nullableString(raw.requested_by ?? raw.requestedBy),
    authorityState: nullableString(raw.authority_state ?? raw.authorityState),
    authorityDefinitionId: nullableString(raw.authority_definition_id ?? raw.authorityDefinitionId),
    queuedAt: nullableString(raw.queued_at ?? raw.queuedAt ?? raw.created_at),
    startedAt: nullableString(raw.started_at ?? raw.startedAt),
    finishedAt: nullableString(raw.finished_at ?? raw.finishedAt),
    displayTitle: nullableString(raw.display_title ?? raw.displayTitle ?? raw.title),
    headBranch: nullableString(raw.head_branch ?? raw.headBranch ?? raw.branch),
    portalUrl,
  };
}

function decodeArtifact(raw: unknown, fallbackRunId: string): AnkraPipelineArtifact | null {
  if (!isRecord(raw)) return null;
  const id = nullableString(raw.id);
  if (id === null) return null;
  return {
    id,
    runId: asString(raw.run_id ?? raw.runId, fallbackRunId),
    stepId: nullableString(raw.step_id ?? raw.stepId),
    kind: asString(raw.kind),
    name: asString(raw.name),
    contentType: asString(raw.content_type ?? raw.contentType, "application/octet-stream"),
    sizeBytes: numberOrZero(raw.size_bytes ?? raw.sizeBytes),
    status: asString(raw.status),
    expiresAt: nullableString(raw.expires_at ?? raw.expiresAt),
  };
}

function decodeFailedTest(raw: unknown): AnkraPipelineFailedTest | null {
  if (!isRecord(raw)) return null;
  const name = nullableString(raw.name);
  if (name === null) return null;
  const suite = nullableString(raw.suite);
  const durationMs = nullableNumber(raw.duration_ms ?? raw.durationMs);
  const message = nullableString(raw.message);
  return {
    name,
    ...(suite !== null ? { suite } : {}),
    ...(durationMs !== null ? { durationMs } : {}),
    ...(message !== null ? { message } : {}),
  };
}

function decodeTestSummary(raw: unknown, fallbackRunId: string): AnkraPipelineTestSummary | null {
  if (!isRecord(raw)) return null;
  const countsRaw = isRecord(raw.counts) ? raw.counts : raw;
  const failedRaw = Array.isArray(raw.failed) ? raw.failed : [];
  return {
    runId: asString(raw.run_id ?? raw.runId, fallbackRunId),
    hasReports: asBoolean(raw.has_reports ?? raw.hasReports, true),
    counts: {
      total: numberOrZero(countsRaw.total),
      passed: numberOrZero(countsRaw.passed),
      failed: numberOrZero(countsRaw.failed),
      skipped: numberOrZero(countsRaw.skipped),
      flaky: numberOrZero(countsRaw.flaky),
    },
    durationMs: nullableNumber(raw.duration_ms ?? raw.durationMs),
    failed: failedRaw
      .map(decodeFailedTest)
      .filter((item): item is AnkraPipelineFailedTest => item !== null),
  };
}

function decodeFinding(raw: unknown): AnkraPipelineFinding | null {
  if (!isRecord(raw)) return null;
  const id = nullableString(raw.id);
  const title = nullableString(raw.title);
  if (id === null || title === null) return null;
  return {
    id,
    stepId: nullableString(raw.step_id ?? raw.stepId),
    tool: asString(raw.tool),
    severity: asString(raw.severity, "info"),
    ruleId: nullableString(raw.rule_id ?? raw.ruleId),
    title,
    file: nullableString(raw.file),
  };
}

function decodeAuthorityRequest(
  raw: unknown,
  baseUrl: string,
): AnkraPipelineAuthorityRequest | null {
  if (!isRecord(raw)) return null;
  const id = nullableString(raw.id);
  if (id === null) return null;
  const repositoryId = nullableString(raw.repository_id ?? raw.repositoryId);
  const portalUrl =
    nullableString(raw.portal_url ?? raw.portalUrl) ??
    (repositoryId !== null ? ankraPortalRepoUrl(baseUrl, repositoryId) : baseUrl);
  return {
    id,
    repositoryId,
    applicationId: nullableString(raw.application_id ?? raw.applicationId),
    definitionId: nullableString(raw.definition_id ?? raw.definitionId),
    status: asString(raw.status, "pending"),
    headSha: nullableString(raw.head_sha ?? raw.headSha),
    sections: stringArray(raw.sections),
    createdAt: asString(raw.created_at ?? raw.createdAt),
    portalUrl,
  };
}

const isMergeTrainEntryStatus = Schema.is(AnkraMergeTrainEntryStatus);

function decodeMergeTrainEntry(raw: unknown): AnkraMergeTrainEntry | null {
  if (!isRecord(raw)) return null;
  const id = nullableString(raw.id);
  const pullRequestNumber = nullableInt(raw.pull_request_number);
  if (id === null || pullRequestNumber === null) return null;
  return {
    id,
    pullRequestNumber,
    title: asString(raw.pull_request_title),
    author: nullableString(raw.pull_request_author_login),
    headSha: asString(raw.pull_request_head_sha),
    baseBranch: asString(raw.base_branch),
    parentPullRequestNumber: nullableInt(raw.parent_pull_request_number),
    status: isMergeTrainEntryStatus(raw.status) ? raw.status : "unknown",
    attempt: intOrDefault(raw.attempt, 0),
    testedByRunId: nullableString(raw.tested_by_run_id) ?? nullableString(raw.pipeline_run_id),
    testedByPullRequestNumber: nullableInt(raw.tested_by_pull_request_number),
    mergeCommitSha: nullableString(raw.merge_commit_sha),
    reason: nullableString(raw.reason),
    reasonText: nullableString(raw.reason_text),
    detail: nullableString(raw.detail),
    isInSideLane: nullableString(raw.side_lane_since) !== null,
    enqueuedAt: asString(raw.enqueued_at),
    finishedAt: nullableString(raw.finished_at),
  };
}

function decodeMergeTrain(raw: unknown, repositoryId: string): AnkraMergeTrain | null {
  if (
    !isRecord(raw) ||
    !isRecord(raw.settings) ||
    typeof raw.settings.enabled !== "boolean" ||
    !Array.isArray(raw.entries)
  ) {
    return null;
  }
  const entries = raw.entries.map(decodeMergeTrainEntry);
  // A silently shortened queue would show the wrong merge order.
  if (entries.includes(null)) return null;
  const main = isRecord(raw.main) ? raw.main : {};
  const isEntry = (entry: AnkraMergeTrainEntry | null): entry is AnkraMergeTrainEntry =>
    entry !== null;
  return {
    repositoryId,
    enabled: raw.settings.enabled,
    maxCars: intOrDefault(raw.settings.max_cars, 1),
    isMaxCarsAuto: asBoolean(raw.settings.max_cars_auto),
    autoAdmit: asString(raw.settings.auto_admit, "off"),
    isBaseRed: asBoolean(main.is_red),
    baseRedSummary: nullableString(main.summary),
    entries: entries.filter(isEntry),
    recent: (Array.isArray(raw.recent) ? raw.recent : [])
      .map(decodeMergeTrainEntry)
      .filter(isEntry),
  };
}

function extractArray(body: unknown, keys: ReadonlyArray<string>): ReadonlyArray<unknown> | null {
  if (Array.isArray(body)) return body;
  if (!isRecord(body)) return null;
  for (const key of keys) {
    const candidate = body[key];
    if (Array.isArray(candidate)) return candidate;
  }
  return null;
}

function parseSseLogLinePayload(payload: string): AnkraPipelineStepLogLine | null {
  const trimmed = payload.trim();
  if (trimmed === "[DONE]") return null;
  if (trimmed.startsWith("{")) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (isRecord(parsed)) {
        if (typeof parsed.line !== "string") {
          return null;
        }
        const seq = nullableNumber(parsed.seq);
        const stream = nullableString(parsed.stream);
        return {
          line: parsed.line,
          ...(seq !== null ? { seq } : {}),
          ...(stream !== null ? { stream } : {}),
        };
      }
    } catch {
      // Fall back to treating malformed JSON payloads as plain log lines.
    }
  }
  return { line: payload };
}

function parseSseStepLogs(body: string): {
  readonly lines: ReadonlyArray<AnkraPipelineStepLogLine>;
  readonly nextSeq?: number;
} {
  const lines: Array<AnkraPipelineStepLogLine> = [];
  let lastSeq: number | undefined;

  const blocks = body.split(/\r?\n\r?\n/u);
  for (const block of blocks) {
    if (block.trim().length === 0) continue;

    let eventType: string | null = null;
    const dataPayloads: Array<string> = [];
    for (const rawLine of block.split(/\r?\n/u)) {
      if (rawLine.startsWith(":")) continue;
      if (rawLine.startsWith("event:")) {
        eventType = rawLine.slice("event:".length).trim().toLowerCase();
        continue;
      }
      if (rawLine.startsWith("data:")) {
        dataPayloads.push(rawLine.slice("data:".length).replace(/^ /u, ""));
      }
    }

    if (
      dataPayloads.length === 0 ||
      eventType === "heartbeat" ||
      eventType === "ping" ||
      eventType === "done" ||
      eventType === "end"
    ) {
      continue;
    }

    const joined = dataPayloads.join("\n");
    const parsedBlock =
      dataPayloads.length === 1 || joined.trim().startsWith("{")
        ? parseSseLogLinePayload(joined)
        : null;

    if (dataPayloads.length === 1) {
      if (parsedBlock !== null) {
        lines.push(parsedBlock);
        if (parsedBlock.seq !== undefined) lastSeq = parsedBlock.seq;
      }
      continue;
    }

    // If multiple `data:` lines joined cleanly into a JSON log event, keep it whole.
    if (joined.trim().startsWith("{") && parsedBlock !== null && parsedBlock.line !== joined) {
      lines.push(parsedBlock);
      if (parsedBlock.seq !== undefined) lastSeq = parsedBlock.seq;
      continue;
    }

    for (const entry of dataPayloads) {
      const parsedEntry = parseSseLogLinePayload(entry);
      if (parsedEntry !== null) {
        lines.push(parsedEntry);
        if (parsedEntry.seq !== undefined) lastSeq = parsedEntry.seq;
      }
    }
  }

  return {
    lines,
    ...(lastSeq !== undefined ? { nextSeq: lastSeq + 1 } : {}),
  };
}

function splitPlainLogLines(rawText: string): ReadonlyArray<AnkraPipelineStepLogLine> {
  if (rawText.length === 0) return [];
  return rawText
    .replace(/\r?\n$/u, "")
    .split(/\r?\n/u)
    .map((line) => ({ line }));
}

function elapsedMs(
  start: string | null | undefined,
  end: string | null | undefined,
): number | null {
  if (!start || !end) return null;
  const elapsed = Date.parse(end) - Date.parse(start);
  return Number.isFinite(elapsed) && elapsed >= 0 ? Math.round(elapsed) : null;
}

function outcomeToCheckStatus(outcome: string | null): PullRequestCheckStatus | null {
  switch (outcome?.trim().toLowerCase()) {
    case "success":
    case "passed":
      return "success";
    case "failure":
    case "failed":
    case "timed_out":
    case "error":
      return "failure";
    case "cancelled":
    case "canceled":
      return "cancelled";
    case "skipped":
      return "skipped";
    case "neutral":
      return "neutral";
    default:
      return null;
  }
}

function ankraRunCheckStatus(run: AnkraPipelineRunSummary): PullRequestCheckStatus {
  if (run.status === "blocked") return "action-required";
  if (run.status === "queued" || run.status === "running") return "pending";
  if (run.status === "concluded") {
    return outcomeToCheckStatus(run.outcome) ?? "neutral";
  }
  return outcomeToCheckStatus(run.outcome) ?? "pending";
}

function ankraStepCheckStatus(step: AnkraPipelineRunStep): PullRequestCheckStatus {
  const fromOutcome = outcomeToCheckStatus(step.outcome);
  if (fromOutcome !== null) return fromOutcome;
  const normalized = normalizeAnkraPipelineStatus(step.status);
  if (normalized === "blocked") return "action-required";
  if (normalized === "queued" || normalized === "running") return "pending";
  const raw = step.status.trim().toLowerCase();
  if (raw === "skipped") return "skipped";
  if (raw === "cancelled" || raw === "canceled") return "cancelled";
  if (raw === "success" || raw === "passed") return "success";
  if (raw === "failure" || raw === "failed") return "failure";
  return "pending";
}

function runDisplayName(run: AnkraPipelineRunSummary): string {
  const title = run.displayTitle?.trim();
  if (title && title.length > 0) return title;
  return run.runNumber > 0 ? `Ankra Pipeline #${run.runNumber}` : "Ankra Pipeline";
}

function buildQueryUrl(
  baseUrl: string,
  pathSuffix: string,
  query?: Readonly<Record<string, string | undefined>>,
): string {
  const url = new URL(`${baseUrl}${pathSuffix}`);
  if (query !== undefined) {
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && value.length > 0) {
        url.searchParams.set(key, value);
      }
    }
  }
  return url.toString();
}

export interface AnkraPipelineServiceShape {
  readonly listRepositories: (
    input: AnkraListRepositoriesInput,
  ) => Effect.Effect<AnkraListRepositoriesResult, AnkraPipelineError>;
  readonly listRuns: (
    input: AnkraListRunsInput,
  ) => Effect.Effect<AnkraListRunsResult, AnkraPipelineError>;
  readonly getRun: (
    input: AnkraGetRunInput,
  ) => Effect.Effect<AnkraPipelineRunDetail, AnkraPipelineError>;
  readonly getStepLogs: (
    input: AnkraGetStepLogsInput,
  ) => Effect.Effect<AnkraPipelineStepLogsResult, AnkraPipelineError>;
  readonly getRunExtras: (
    input: AnkraGetRunExtrasInput,
  ) => Effect.Effect<AnkraPipelineRunExtrasResult, AnkraPipelineError>;
  readonly listAuthorityRequests: (
    input: AnkraListAuthorityRequestsInput,
  ) => Effect.Effect<AnkraListAuthorityRequestsResult, AnkraPipelineError>;
  readonly dispatchRun: (
    input: AnkraDispatchRunInput,
  ) => Effect.Effect<AnkraPipelineRunSummary, AnkraPipelineError>;
  readonly rerun: (
    input: AnkraRerunInput,
  ) => Effect.Effect<AnkraPipelineRunSummary, AnkraPipelineError>;
  readonly cancel: (
    input: AnkraCancelInput,
  ) => Effect.Effect<AnkraPipelineRunSummary, AnkraPipelineError>;
  readonly getMergeTrain: (
    input: AnkraGetMergeTrainInput,
  ) => Effect.Effect<AnkraMergeTrain, AnkraPipelineError>;
  readonly addToMergeTrain: (
    input: AnkraAddToMergeTrainInput,
  ) => Effect.Effect<AnkraMergeTrainEntry, AnkraPipelineError>;
  readonly removeFromMergeTrain: (
    input: AnkraMergeTrainEntryInput,
  ) => Effect.Effect<AnkraMergeTrainEntry, AnkraPipelineError>;
  readonly moveToMergeTrainFront: (
    input: AnkraMergeTrainEntryInput,
  ) => Effect.Effect<AnkraMergeTrainEntry, AnkraPipelineError>;
  readonly findPullRequestBuild: (input: {
    readonly repository: string;
    readonly headSha: string | null;
    readonly pullRequestNumber?: number;
  }) => Effect.Effect<PullRequestBuild | null>;
}

export class AnkraPipelineService extends Context.Service<
  AnkraPipelineService,
  AnkraPipelineServiceShape
>()("t3/ankra/AnkraPipelineService") {}

const make = Effect.gen(function* () {
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  const httpClient = yield* HttpClient.HttpClient;
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const clock = yield* Clock.Clock;
  const secretResolverOption = yield* Effect.serviceOption(SecretResolver.SecretResolver);

  const repositorySlugCache = new Map<
    string,
    { readonly at: number; readonly repo: AnkraRepository | null }
  >();

  const readYamlConfig = Effect.fn("AnkraPipelineService.readYamlConfig")(function* () {
    const homeDir = yield* HostProcess.HomeDirectory;
    const yamlPath = pathService.join(homeDir, ".ankra.yaml");
    const content = yield* fs.readFileString(yamlPath).pipe(Effect.option);
    return Option.match(content, {
      onNone: () => ({ token: null, baseUrl: null }),
      onSome: parseAnkraYamlConfig,
    });
  });

  const resolveConfig = Effect.fn("AnkraPipelineService.resolveConfig")(function* (
    operation: string,
  ): Effect.fn.Return<ResolvedAnkraConfig, AnkraPipelineError> {
    const settings = yield* serverSettings.getSettings.pipe(
      Effect.mapError(
        () =>
          new AnkraPipelineError({
            operation,
            reason: "unknown",
            detail: "Could not read server settings.",
          }),
      ),
    );
    const ankra = settings.ankra;
    const rawSettingsBaseUrl = normalizeBaseUrl(ankra.baseUrl);

    if (ankra.enabled === false) {
      return {
        enabled: false,
        baseUrl: rawSettingsBaseUrl || DEFAULT_ANKRA_BASE_URL,
        token: null,
        authSource: "none",
      };
    }

    let token: string | null = null;
    let authSource: AnkraAuthSource = "none";

    if (isSecretReference(ankra.apiToken)) {
      const apiTokenRef = ankra.apiToken;
      const isUnresolvedError = Schema.is(SettingsSecretUnresolvedError);
      const literal: string = yield* (
        Option.isSome(secretResolverOption)
          ? requireSettingsSecret(secretResolverOption.value, apiTokenRef)
          : requireSettingsSecretLiteral(apiTokenRef, settings.secretProviders)
      ).pipe(
        Effect.mapError(
          (error) =>
            new AnkraPipelineError({
              operation,
              reason: "unauthenticated",
              detail: isUnresolvedError(error)
                ? error.message
                : "Could not resolve Ankra API token from the configured secret provider.",
            }),
        ),
      );
      const trimmed = literal.trim();
      if (trimmed.length === 0) {
        return yield* new AnkraPipelineError({
          operation,
          reason: "unauthenticated",
          detail: "Resolved Ankra API token from the configured secret provider was empty.",
        });
      }
      token = trimmed;
      authSource = "settings";
    } else {
      const settingsToken = ankra.apiToken.trim();
      if (settingsToken.length > 0) {
        token = settingsToken;
        authSource = "settings";
      }
    }

    const env = yield* HostProcess.Environment;
    if (token === null) {
      const envToken = env.ANKRA_API_TOKEN?.trim() ?? "";
      if (envToken.length > 0) {
        token = envToken;
        authSource = "env";
      }
    }

    let yamlConfig: AnkraYamlConfig | null = null;
    const shouldReadYaml =
      token === null ||
      rawSettingsBaseUrl.length === 0 ||
      rawSettingsBaseUrl === DEFAULT_ANKRA_BASE_URL;
    if (shouldReadYaml) {
      yamlConfig = yield* readYamlConfig();
      if (token === null && yamlConfig.token !== null) {
        token = yamlConfig.token;
        authSource = "cli-config";
      }
    }

    const baseUrl =
      rawSettingsBaseUrl.length > 0 && rawSettingsBaseUrl !== DEFAULT_ANKRA_BASE_URL
        ? rawSettingsBaseUrl
        : authSource === "cli-config" && yamlConfig?.baseUrl
          ? yamlConfig.baseUrl
          : rawSettingsBaseUrl.length === 0 && yamlConfig?.baseUrl
            ? yamlConfig.baseUrl
            : rawSettingsBaseUrl || DEFAULT_ANKRA_BASE_URL;

    return { enabled: true, baseUrl, token, authSource };
  });

  const requireConfigured = Effect.fn("AnkraPipelineService.requireConfigured")(function* (
    operation: string,
  ) {
    const config = yield* resolveConfig(operation);
    if (!config.enabled) {
      return yield* new AnkraPipelineError({
        operation,
        reason: "not-configured",
        detail: "Ankra Pipelines integration is disabled in settings.",
      });
    }
    if (config.token === null) {
      return yield* new AnkraPipelineError({
        operation,
        reason: "not-configured",
        detail: "Ankra API token is not configured.",
      });
    }
    yield* validateHttpBaseUrl(operation, config.baseUrl);
    return { baseUrl: config.baseUrl, token: config.token, authSource: config.authSource };
  });

  const executeRaw = Effect.fn("AnkraPipelineService.executeRaw")(function* (
    operation: string,
    request: HttpClientRequest.HttpClientRequest,
  ): Effect.fn.Return<HttpClientResponse.HttpClientResponse, AnkraPipelineError> {
    return yield* httpClient.execute(request).pipe(
      Effect.timeout(API_REQUEST_TIMEOUT),
      Effect.mapError(
        (cause) =>
          new AnkraPipelineError({
            operation,
            reason: "network",
            detail: "Failed to reach the Ankra API.",
            cause,
          }),
      ),
    );
  });

  const readJsonResponse = Effect.fn("AnkraPipelineService.readJsonResponse")(function* (
    operation: string,
    response: HttpClientResponse.HttpClientResponse,
  ): Effect.fn.Return<unknown, AnkraPipelineError> {
    const text = yield* response.text.pipe(
      Effect.mapError(
        (cause) =>
          new AnkraPipelineError({
            operation,
            reason: "invalid-response",
            detail: "Could not read response body from Ankra.",
            cause,
          }),
      ),
    );
    return yield* decodeUnknownJson(text).pipe(
      Effect.mapError(
        (cause) =>
          new AnkraPipelineError({
            operation,
            reason: "invalid-response",
            detail: "Ankra returned malformed JSON.",
            cause,
          }),
      ),
    );
  });

  const requestJson = Effect.fn("AnkraPipelineService.requestJson")(function* (
    operation: string,
    config: { readonly baseUrl: string; readonly token: string },
    method: "GET" | "POST" | "DELETE",
    pathSuffix: string,
    options?: {
      readonly query?: Readonly<Record<string, string | undefined>>;
      readonly body?: unknown;
      readonly allow404?: boolean;
    },
  ): Effect.fn.Return<unknown | null, AnkraPipelineError> {
    const url = buildQueryUrl(config.baseUrl, pathSuffix, options?.query);
    let request = HttpClientRequest.make(method)(url).pipe(
      HttpClientRequest.bearerToken(config.token),
      HttpClientRequest.acceptJson,
    );
    if (options?.body !== undefined) {
      request = request.pipe(HttpClientRequest.bodyJsonUnsafe(options.body));
    }

    const response = yield* executeRaw(operation, request);
    if (response.status === 404 && options?.allow404 === true) {
      return null;
    }
    if (response.status < 200 || response.status >= 300) {
      // Ankra explains a refused action in `detail`, such as the hold label or missing role.
      const refusal =
        method === "GET" || response.status === 401
          ? null
          : yield* readJsonResponse(operation, response).pipe(
              Effect.map((body) =>
                isRecord(body)
                  ? (nullableString(body.detail)?.slice(0, MAX_REFUSAL_DETAIL_LENGTH) ?? null)
                  : null,
              ),
              Effect.orElseSucceed(() => null),
            );
      return yield* statusToError(operation, response.status, refusal);
    }
    return yield* readJsonResponse(operation, response);
  });

  const listRepositories: AnkraPipelineServiceShape["listRepositories"] = Effect.fn(
    "AnkraPipelineService.listRepositories",
  )(function* (input) {
    const resolved = yield* resolveConfig("listRepositories");
    if (resolved.token === null) {
      return {
        configured: false,
        baseUrl: resolved.baseUrl,
        authSource: resolved.authSource,
        repositories: [],
      };
    }

    yield* validateHttpBaseUrl("listRepositories", resolved.baseUrl);
    const body = yield* requestJson(
      "listRepositories",
      { baseUrl: resolved.baseUrl, token: resolved.token },
      "GET",
      "/api/v1/org/pipelines/repositories",
      {
        query: {
          limit: "100",
          provider: input.provider,
          owner: input.owner,
          name: input.name,
        },
      },
    );
    const rawItems = extractArray(body, ["repositories", "items", "data"]);
    if (rawItems === null) {
      return yield* new AnkraPipelineError({
        operation: "listRepositories",
        reason: "invalid-response",
        detail: "Ankra returned an unexpected repositories response.",
      });
    }
    return {
      configured: true,
      baseUrl: resolved.baseUrl,
      authSource: resolved.authSource,
      repositories: rawItems
        .map(decodeRepository)
        .filter((item): item is AnkraRepository => item !== null),
    };
  });

  const listRuns: AnkraPipelineServiceShape["listRuns"] = Effect.fn(
    "AnkraPipelineService.listRuns",
  )(function* (input) {
    const config = yield* requireConfigured("listRuns");
    const body = yield* requestJson(
      "listRuns",
      config,
      "GET",
      `/api/v1/org/pipeline-repositories/${encodeURIComponent(input.repositoryId)}/pipeline-runs`,
      {
        query: {
          limit: input.limit !== undefined ? String(input.limit) : undefined,
          cursor: input.cursor,
          branch: input.branch,
          trigger: input.trigger,
          status: input.status,
          head_sha: input.headSha,
        },
      },
    );
    const rawRuns = extractArray(body, ["runs", "items", "data"]);
    if (rawRuns === null) {
      return yield* new AnkraPipelineError({
        operation: "listRuns",
        reason: "invalid-response",
        detail: "Ankra returned an unexpected pipeline runs response.",
      });
    }
    const nextCursor = isRecord(body) ? nullableString(body.next_cursor ?? body.nextCursor) : null;
    return {
      runs: rawRuns
        .map((item) => decodeRunSummary(item, config.baseUrl, input.repositoryId))
        .filter((item): item is AnkraPipelineRunSummary => item !== null),
      nextCursor,
    };
  });

  const getRun: AnkraPipelineServiceShape["getRun"] = Effect.fn("AnkraPipelineService.getRun")(
    function* (input) {
      const config = yield* requireConfigured("getRun");
      const body = yield* requestJson(
        "getRun",
        config,
        "GET",
        `/api/v1/org/pipeline-repositories/${encodeURIComponent(input.repositoryId)}/pipeline-runs/${encodeURIComponent(input.runId)}`,
      );
      if (!isRecord(body)) {
        return yield* new AnkraPipelineError({
          operation: "getRun",
          reason: "invalid-response",
          detail: "Ankra returned an unexpected pipeline run detail response.",
        });
      }
      const runSource = isRecord(body.run) ? body.run : body;
      const summary = decodeRunSummary(runSource, config.baseUrl, input.repositoryId);
      if (summary === null) {
        return yield* new AnkraPipelineError({
          operation: "getRun",
          reason: "invalid-response",
          detail: "Ankra returned a pipeline run missing an identifier.",
        });
      }
      const rawSteps = Array.isArray(body.steps)
        ? body.steps
        : Array.isArray(runSource.steps)
          ? runSource.steps
          : [];
      const steps = rawSteps
        .map((step) => decodeRunStep(step, summary.id))
        .filter((step): step is AnkraPipelineRunStep => step !== null);
      const fullRunMessage = nullableString(
        body.full_run_message ??
          body.fullRunMessage ??
          runSource.full_run_message ??
          runSource.fullRunMessage,
      );
      return {
        ...summary,
        steps,
        fullRunMessage,
      };
    },
  );

  const fetchRunArtifacts = Effect.fn("AnkraPipelineService.fetchRunArtifacts")(function* (
    operation: string,
    config: { readonly baseUrl: string; readonly token: string },
    repositoryId: string,
    runId: string,
  ): Effect.fn.Return<ReadonlyArray<AnkraPipelineArtifact>, AnkraPipelineError> {
    const body = yield* requestJson(
      operation,
      config,
      "GET",
      `/api/v1/org/pipeline-repositories/${encodeURIComponent(repositoryId)}/pipeline-runs/${encodeURIComponent(runId)}/artifacts`,
      { allow404: true },
    );
    if (body === null) return [];
    const items = extractArray(body, ["artifacts", "items", "data"]);
    if (items === null) return [];
    return items
      .map((item) => decodeArtifact(item, runId))
      .filter((item): item is AnkraPipelineArtifact => item !== null);
  });

  const getRunExtras: AnkraPipelineServiceShape["getRunExtras"] = Effect.fn(
    "AnkraPipelineService.getRunExtras",
  )(function* (input) {
    const config = yield* requireConfigured("getRunExtras");
    const repoSeg = encodeURIComponent(input.repositoryId);
    const runSeg = encodeURIComponent(input.runId);

    const [artifacts, testsBody, findingsBody] = yield* Effect.all(
      [
        fetchRunArtifacts("getRunExtras", config, input.repositoryId, input.runId),
        requestJson(
          "getRunExtras",
          config,
          "GET",
          `/api/v1/org/pipeline-repositories/${repoSeg}/pipeline-runs/${runSeg}/tests`,
          { allow404: true },
        ),
        requestJson(
          "getRunExtras",
          config,
          "GET",
          `/api/v1/org/pipeline-repositories/${repoSeg}/pipeline-runs/${runSeg}/findings`,
          { allow404: true },
        ),
      ],
      { concurrency: 3 },
    );

    const tests = testsBody === null ? null : decodeTestSummary(testsBody, input.runId);
    const findingsItems =
      findingsBody === null
        ? []
        : (extractArray(findingsBody, ["findings", "items", "data"]) ?? []);
    const findings = findingsItems
      .map(decodeFinding)
      .filter((item): item is AnkraPipelineFinding => item !== null);

    return { artifacts, tests, findings };
  });

  const listAuthorityRequests: AnkraPipelineServiceShape["listAuthorityRequests"] = Effect.fn(
    "AnkraPipelineService.listAuthorityRequests",
  )(function* (input) {
    const config = yield* requireConfigured("listAuthorityRequests");
    const body = yield* requestJson(
      "listAuthorityRequests",
      config,
      "GET",
      "/api/v1/org/pipelines/authority-requests",
      {
        query: {
          repository_id: input.repositoryId,
          status: input.status,
        },
      },
    );
    const rawItems = extractArray(body, ["authority_requests", "requests", "items", "data"]);
    if (rawItems === null) {
      return yield* new AnkraPipelineError({
        operation: "listAuthorityRequests",
        reason: "invalid-response",
        detail: "Ankra returned an unexpected authority requests response.",
      });
    }
    return {
      requests: rawItems
        .map((item) => decodeAuthorityRequest(item, config.baseUrl))
        .filter((item): item is AnkraPipelineAuthorityRequest => item !== null),
    };
  });

  const downloadStepLogArtifact = Effect.fn("AnkraPipelineService.downloadStepLogArtifact")(
    function* (
      config: { readonly baseUrl: string; readonly token: string },
      repositoryId: string,
      artifactId: string,
    ): Effect.fn.Return<HttpClientResponse.HttpClientResponse, AnkraPipelineError> {
      const initialUrl = `${config.baseUrl}/api/v1/org/pipeline-repositories/${encodeURIComponent(repositoryId)}/artifacts/${encodeURIComponent(artifactId)}/download`;
      let targetUrl = initialUrl;

      for (let hop = 0; ; hop += 1) {
        // Send bearer auth only on the initial Ankra API call; presigned storage URLs reject forwarded Authorization headers.
        const baseRequest = HttpClientRequest.get(targetUrl);
        const request =
          hop === 0 ? HttpClientRequest.bearerToken(baseRequest, config.token) : baseRequest;
        const response = yield* executeRaw("getStepLogs", request).pipe(
          Effect.provideService(FetchHttpClient.RequestInit, MANUAL_REDIRECT),
          Effect.provideService(HttpClient.TracerDisabledWhen, () => hop > 0),
        );

        if (response.status < 300 || response.status >= 400) {
          return response;
        }

        const location = response.headers.location;
        if (!location || hop >= MAX_DOWNLOAD_REDIRECTS) {
          return yield* new AnkraPipelineError({
            operation: "getStepLogs",
            reason: "invalid-response",
            detail: "Ankra artifact download redirect could not be followed.",
          });
        }

        const nextUrl = URL.parse(location, targetUrl);
        if (
          nextUrl === null ||
          (nextUrl.protocol !== "https:" && nextUrl.protocol !== "http:") ||
          nextUrl.username !== "" ||
          nextUrl.password !== ""
        ) {
          return yield* new AnkraPipelineError({
            operation: "getStepLogs",
            reason: "invalid-response",
            detail: "Ankra returned an invalid artifact download redirect URL.",
          });
        }
        targetUrl = nextUrl.toString();
      }
    },
  );

  const getStepLogs: AnkraPipelineServiceShape["getStepLogs"] = Effect.fn(
    "AnkraPipelineService.getStepLogs",
  )(function* (input) {
    const config = yield* requireConfigured("getStepLogs");
    const repoSeg = encodeURIComponent(input.repositoryId);
    const runSeg = encodeURIComponent(input.runId);
    const stepSeg = encodeURIComponent(input.stepId);
    const streamUrl = buildQueryUrl(
      config.baseUrl,
      `/api/v1/org/pipeline-repositories/${repoSeg}/pipeline-runs/${runSeg}/steps/${stepSeg}/logs`,
      {
        replay: "true",
        follow: "false",
        from_seq: input.fromSeq !== undefined ? String(input.fromSeq) : undefined,
      },
    );

    const streamResponse = yield* executeRaw(
      "getStepLogs",
      HttpClientRequest.get(streamUrl).pipe(
        HttpClientRequest.bearerToken(config.token),
        HttpClientRequest.accept("text/event-stream"),
      ),
    );

    if (streamResponse.status >= 200 && streamResponse.status < 300) {
      const bodyText = yield* streamResponse.text.pipe(
        Effect.mapError(
          (cause) =>
            new AnkraPipelineError({
              operation: "getStepLogs",
              reason: "invalid-response",
              detail: "Could not read step log stream from Ankra.",
              cause,
            }),
        ),
      );
      const parsed = parseSseStepLogs(bodyText);
      return {
        stepId: input.stepId,
        source: "stream",
        lines: parsed.lines,
        ...(parsed.nextSeq !== undefined ? { nextSeq: parsed.nextSeq } : {}),
        retentionExpired: false,
        note: null,
      };
    }

    if (streamResponse.status !== 404 && streamResponse.status !== 410) {
      return yield* statusToError("getStepLogs", streamResponse.status);
    }

    const artifacts = yield* fetchRunArtifacts(
      "getStepLogs",
      config,
      input.repositoryId,
      input.runId,
    );
    const stepLogArtifact = artifacts.find(
      (artifact) =>
        artifact.kind === "step_log" &&
        artifact.stepId === input.stepId &&
        artifact.status === "uploaded",
    );

    if (stepLogArtifact !== undefined) {
      const downloadResponse = yield* downloadStepLogArtifact(
        config,
        input.repositoryId,
        stepLogArtifact.id,
      );
      if (downloadResponse.status >= 200 && downloadResponse.status < 300) {
        const rawText = yield* downloadResponse.text.pipe(
          Effect.mapError(
            (cause) =>
              new AnkraPipelineError({
                operation: "getStepLogs",
                reason: "invalid-response",
                detail: "Could not read archived step log artifact.",
                cause,
              }),
          ),
        );
        return {
          stepId: input.stepId,
          source: "artifact",
          lines: splitPlainLogLines(rawText),
          retentionExpired: false,
          note: null,
        };
      }
      if (downloadResponse.status === 410) {
        return {
          stepId: input.stepId,
          source: "unavailable",
          lines: [],
          retentionExpired: true,
          note: "Step logs aged out of Ankra retention.",
        };
      }
      if (downloadResponse.status !== 404) {
        return yield* statusToError("getStepLogs", downloadResponse.status);
      }
    }

    if (streamResponse.status === 410) {
      return {
        stepId: input.stepId,
        source: "unavailable",
        lines: [],
        retentionExpired: true,
        note: "Step logs aged out of Ankra retention.",
      };
    }

    return {
      stepId: input.stepId,
      source: "unavailable",
      lines: [],
      retentionExpired: false,
      note: "Logs not available yet for this step.",
    };
  });

  const postRunMutation = Effect.fn("AnkraPipelineService.postRunMutation")(function* (
    operation: "dispatchRun" | "rerun" | "cancel",
    repositoryId: string,
    pathSuffix: string,
    options?: {
      readonly query?: Readonly<Record<string, string | undefined>>;
      readonly body?: unknown;
    },
  ): Effect.fn.Return<AnkraPipelineRunSummary, AnkraPipelineError> {
    const config = yield* requireConfigured(operation);
    const body = yield* requestJson(operation, config, "POST", pathSuffix, options);
    const runSource = isRecord(body) && isRecord(body.run) ? body.run : body;
    const summary = decodeRunSummary(runSource, config.baseUrl, repositoryId);
    if (summary === null) {
      return yield* new AnkraPipelineError({
        operation,
        reason: "invalid-response",
        detail: "Ankra returned an unexpected pipeline run response.",
      });
    }
    return summary;
  });

  const dispatchRun: AnkraPipelineServiceShape["dispatchRun"] = Effect.fn(
    "AnkraPipelineService.dispatchRun",
  )(function* (input) {
    return yield* postRunMutation(
      "dispatchRun",
      input.repositoryId,
      `/api/v1/org/pipeline-repositories/${encodeURIComponent(input.repositoryId)}/pipeline-runs`,
      {
        body: {
          ...(input.ref !== undefined ? { ref: input.ref } : {}),
          ...(input.headSha !== undefined ? { head_sha: input.headSha } : {}),
          ...(input.fullRun !== undefined ? { full_run: input.fullRun } : {}),
          ...(input.reason !== undefined ? { reason: input.reason } : {}),
        },
      },
    );
  });

  const rerun: AnkraPipelineServiceShape["rerun"] = Effect.fn("AnkraPipelineService.rerun")(
    function* (input) {
      return yield* postRunMutation(
        "rerun",
        input.repositoryId,
        `/api/v1/org/pipeline-repositories/${encodeURIComponent(input.repositoryId)}/pipeline-runs/${encodeURIComponent(input.runId)}/rerun`,
        {
          query: {
            failed_only: input.failedOnly !== undefined ? String(input.failedOnly) : undefined,
            full_run: input.fullRun !== undefined ? String(input.fullRun) : undefined,
          },
        },
      );
    },
  );

  const cancel: AnkraPipelineServiceShape["cancel"] = Effect.fn("AnkraPipelineService.cancel")(
    function* (input) {
      return yield* postRunMutation(
        "cancel",
        input.repositoryId,
        `/api/v1/org/pipeline-repositories/${encodeURIComponent(input.repositoryId)}/pipeline-runs/${encodeURIComponent(input.runId)}/cancel`,
        {
          query: {
            force: input.force !== undefined ? String(input.force) : undefined,
          },
        },
      );
    },
  );

  const mergeTrainPath = (repositoryId: string) =>
    `/api/v1/org/pipeline-repositories/${encodeURIComponent(repositoryId)}/merge-train`;

  const getMergeTrain: AnkraPipelineServiceShape["getMergeTrain"] = Effect.fn(
    "AnkraPipelineService.getMergeTrain",
  )(function* (input) {
    const config = yield* requireConfigured("getMergeTrain");
    const body = yield* requestJson(
      "getMergeTrain",
      config,
      "GET",
      mergeTrainPath(input.repositoryId),
    );
    const train = decodeMergeTrain(body, input.repositoryId);
    if (train === null) {
      return yield* new AnkraPipelineError({
        operation: "getMergeTrain",
        reason: "invalid-response",
        detail: "Ankra returned an unexpected merge train response.",
      });
    }
    return train;
  });

  const mutateMergeTrain = Effect.fn("AnkraPipelineService.mutateMergeTrain")(function* (
    operation: "addToMergeTrain" | "removeFromMergeTrain" | "moveToMergeTrainFront",
    method: "POST" | "DELETE",
    pathSuffix: string,
    body?: unknown,
  ): Effect.fn.Return<AnkraMergeTrainEntry, AnkraPipelineError> {
    const config = yield* requireConfigured(operation);
    const response = yield* requestJson(operation, config, method, pathSuffix, { body });
    const entry = decodeMergeTrainEntry(response);
    if (entry === null) {
      return yield* new AnkraPipelineError({
        operation,
        reason: "invalid-response",
        detail: "Ankra accepted the request but returned an unexpected merge train entry.",
      });
    }
    return entry;
  });

  const addToMergeTrain: AnkraPipelineServiceShape["addToMergeTrain"] = (input) =>
    mutateMergeTrain("addToMergeTrain", "POST", `${mergeTrainPath(input.repositoryId)}/entries`, {
      pull_request_number: input.pullRequestNumber,
      ...(input.headSha !== undefined ? { head_sha: input.headSha } : {}),
      ...(input.readdReason !== undefined ? { readd_reason: input.readdReason } : {}),
    });

  const removeFromMergeTrain: AnkraPipelineServiceShape["removeFromMergeTrain"] = (input) =>
    mutateMergeTrain(
      "removeFromMergeTrain",
      "DELETE",
      `${mergeTrainPath(input.repositoryId)}/entries/${encodeURIComponent(input.entryId)}`,
    );

  const moveToMergeTrainFront: AnkraPipelineServiceShape["moveToMergeTrainFront"] = (input) =>
    mutateMergeTrain(
      "moveToMergeTrainFront",
      "POST",
      `${mergeTrainPath(input.repositoryId)}/entries/${encodeURIComponent(input.entryId)}/front`,
    );

  const resolveRepositoryBySlug = Effect.fn("AnkraPipelineService.resolveRepositoryBySlug")(
    function* (baseUrl: string, owner: string, name: string) {
      const normalizedOwner = owner.trim();
      const normalizedName = name.trim();
      const cacheKey = `${baseUrl}\0${normalizedOwner.toLowerCase()}/${normalizedName.toLowerCase()}`;
      const now = yield* clock.currentTimeMillis;
      const cached = repositorySlugCache.get(cacheKey);
      if (cached !== undefined && now - cached.at < REPOSITORY_CACHE_TTL_MS) {
        return cached.repo;
      }

      const listed = yield* listRepositories({ owner: normalizedOwner, name: normalizedName });
      if (!listed.configured) return null;

      const matched =
        listed.repositories.find(
          (repo) =>
            repo.owner.toLowerCase() === normalizedOwner.toLowerCase() &&
            repo.name.toLowerCase() === normalizedName.toLowerCase(),
        ) ?? null;

      if (repositorySlugCache.size >= REPOSITORY_CACHE_MAX_ENTRIES) {
        const oldestKey = repositorySlugCache.keys().next().value;
        if (oldestKey !== undefined) repositorySlugCache.delete(oldestKey);
      }
      repositorySlugCache.set(cacheKey, { at: now, repo: matched });
      return matched;
    },
  );

  const findPullRequestBuildUncached = Effect.fn("AnkraPipelineService.findPullRequestBuild")(
    function* (input: {
      readonly repository: string;
      readonly headSha: string | null;
      readonly pullRequestNumber?: number;
    }): Effect.fn.Return<PullRequestBuild | null, AnkraPipelineError> {
      const resolved = yield* resolveConfig("findPullRequestBuild");
      if (resolved.token === null || !resolved.enabled) {
        return null;
      }

      const slugParts = input.repository.split("/").filter((part) => part.length > 0);
      if (slugParts.length !== 2) return null;
      const [owner, name] = slugParts as [string, string];

      const repository = yield* resolveRepositoryBySlug(resolved.baseUrl, owner, name);
      if (repository === null) return null;

      const normalizedHead = input.headSha?.trim().toLowerCase() ?? null;
      const initialList = yield* listRuns({
        repositoryId: repository.id,
        ...(normalizedHead ? { headSha: normalizedHead } : {}),
        limit: 20,
      });

      const pickCandidate = (runs: ReadonlyArray<AnkraPipelineRunSummary>) => {
        if (input.pullRequestNumber !== undefined && normalizedHead !== null) {
          const exact = runs.find(
            (run) =>
              run.pullRequestNumber === input.pullRequestNumber &&
              run.headSha.trim().toLowerCase() === normalizedHead,
          );
          if (exact !== undefined) return exact;
        }
        if (normalizedHead !== null) {
          const byHead = runs.find((run) => run.headSha.trim().toLowerCase() === normalizedHead);
          if (byHead !== undefined) return byHead;
        }
        if (input.pullRequestNumber !== undefined) {
          const byPr = runs.find((run) => run.pullRequestNumber === input.pullRequestNumber);
          if (byPr !== undefined) return byPr;
        }
        return runs[0] ?? null;
      };

      let candidate = pickCandidate(initialList.runs);
      if (candidate === null && normalizedHead !== null && input.pullRequestNumber !== undefined) {
        const recentRuns = yield* listRuns({ repositoryId: repository.id, limit: 20 });
        candidate =
          recentRuns.runs.find((run) => run.pullRequestNumber === input.pullRequestNumber) ?? null;
      }

      if (candidate === null) return null;

      const baseBuild = {
        system: "Ankra",
        name: runDisplayName(candidate),
        status: ankraRunCheckStatus(candidate),
        url: candidate.portalUrl,
        ...(candidate.runNumber > 0 ? { number: candidate.runNumber } : {}),
        durationMs: elapsedMs(candidate.startedAt ?? candidate.queuedAt, candidate.finishedAt),
      } as const;

      if (normalizedHead === null) {
        return {
          ...baseBuild,
          commit: "unverified",
          jobs: [],
          jobsSource: "none",
          jobsDetail: null,
        };
      }

      const candidateHead = candidate.headSha.trim().toLowerCase();
      if (candidateHead !== normalizedHead) {
        return {
          ...baseBuild,
          commit: "mismatched",
          jobs: [],
          jobsSource: "none",
          jobsDetail: `Ankra ran this pipeline on ${candidateHead.slice(0, 7) || "unknown"}, not this change's head ${normalizedHead.slice(0, 7)}.`,
        };
      }

      const detail = yield* getRun({
        repositoryId: repository.id,
        runId: candidate.id,
      }).pipe(Effect.option);

      const jobs: ReadonlyArray<PullRequestBuildJob> = Option.match(detail, {
        onNone: () => [],
        onSome: (runDetail) =>
          runDetail.steps.map((step, index) => ({
            id: step.id.trim() || `${step.stepKey.trim() || "step"}-${index}`,
            name: step.displayName.trim() || step.stepKey.trim() || step.id,
            status: ankraStepCheckStatus(step),
            durationMs: elapsedMs(step.startedAt, step.finishedAt),
            url: runDetail.portalUrl,
          })),
      });

      const resolvedRun = Option.getOrElse(detail, () => candidate);
      return {
        system: "Ankra",
        name: runDisplayName(resolvedRun),
        status: ankraRunCheckStatus(resolvedRun),
        url: resolvedRun.portalUrl,
        ...(resolvedRun.runNumber > 0 ? { number: resolvedRun.runNumber } : {}),
        durationMs: elapsedMs(
          resolvedRun.startedAt ?? resolvedRun.queuedAt,
          resolvedRun.finishedAt,
        ),
        commit: "verified",
        jobs,
        jobsSource: jobs.length > 0 ? "ci" : "none",
        jobsDetail: null,
      };
    },
  );

  const findPullRequestBuild: AnkraPipelineServiceShape["findPullRequestBuild"] = (input) =>
    findPullRequestBuildUncached(input).pipe(
      Effect.timeoutOption(PULL_REQUEST_BUILD_TIMEOUT),
      Effect.map(Option.getOrNull),
      Effect.catchCause((cause) =>
        Effect.logDebug("ankra PR build lookup failed", {
          repository: input.repository,
          cause,
        }).pipe(Effect.as(null)),
      ),
    );

  return {
    listRepositories,
    listRuns,
    getRun,
    getStepLogs,
    getRunExtras,
    listAuthorityRequests,
    dispatchRun,
    rerun,
    cancel,
    getMergeTrain,
    addToMergeTrain,
    removeFromMergeTrain,
    moveToMergeTrainFront,
    findPullRequestBuild,
  } satisfies AnkraPipelineServiceShape;
});

export const layer: Layer.Layer<
  AnkraPipelineService,
  never,
  ServerSettings.ServerSettingsService | HttpClient.HttpClient | FileSystem.FileSystem | Path.Path
> = Layer.effect(AnkraPipelineService, make);
