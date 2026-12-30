import type { AnkraProjectMatchInput } from "@t3tools/client-runtime/state/ankra-pipelines";
import { matchAnkraRepositoryToProject } from "@t3tools/client-runtime/state/ankra-pipelines";
import {
  type AnkraPipelineAuthorityRequest,
  type AnkraPipelineRunDetail,
  type AnkraPipelineRunStep,
  type AnkraPipelineRunSummary,
  type AnkraPipelineStepLogLine,
  type AnkraRepository,
  EnvironmentId,
  normalizeAnkraPipelineStatus,
} from "@t3tools/contracts";
import {
  type AnsiLogSegment,
  type AnkraStepTone,
  normalizeAnkraStepTone,
  parseAnsiLogLine,
} from "@t3tools/shared/ankraPipeline";
import { formatDuration } from "@t3tools/shared/orchestrationTiming";

const ANKRA_PIPELINE_TABS = ["summary", "logs", "artifacts", "tests", "findings"] as const;
export type AnkraPipelineTab = (typeof ANKRA_PIPELINE_TABS)[number];

export interface AnkraPipelineSearch {
  environmentId?: EnvironmentId;
  repoId?: string;
  runId?: string;
  stepId?: string;
  branch?: string;
  status?: string;
  trigger?: string;
  tab?: AnkraPipelineTab;
  view?: "train";
}

export type AnkraPipelineSearchPatch = {
  readonly [Key in keyof AnkraPipelineSearch]?: AnkraPipelineSearch[Key] | undefined;
};

function readOptionalSearchString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function isPipelineTab(value: string | undefined): value is AnkraPipelineTab {
  return value !== undefined && (ANKRA_PIPELINE_TABS as ReadonlyArray<string>).includes(value);
}

export function validateAnkraPipelineSearch(search: Record<string, unknown>): AnkraPipelineSearch {
  const rawEnvironmentId = readOptionalSearchString(search.environmentId);
  const environmentId =
    rawEnvironmentId !== undefined ? EnvironmentId.make(rawEnvironmentId) : undefined;
  const repoId = readOptionalSearchString(search.repoId);
  const runId = readOptionalSearchString(search.runId);
  const stepId = readOptionalSearchString(search.stepId);
  const branch = readOptionalSearchString(search.branch);
  const status = readOptionalSearchString(search.status);
  const trigger = readOptionalSearchString(search.trigger);
  const rawTab = readOptionalSearchString(search.tab);
  const tab = isPipelineTab(rawTab) ? rawTab : undefined;

  return {
    ...(environmentId !== undefined ? { environmentId } : {}),
    ...(repoId !== undefined ? { repoId } : {}),
    ...(runId !== undefined ? { runId } : {}),
    ...(stepId !== undefined ? { stepId } : {}),
    ...(branch !== undefined ? { branch } : {}),
    ...(status !== undefined ? { status } : {}),
    ...(trigger !== undefined ? { trigger } : {}),
    ...(tab !== undefined ? { tab } : {}),
    ...(search.view === "train" ? { view: "train" as const } : {}),
  };
}

export function resolveInitialAnkraSelection({
  repositories,
  activeProject,
  requestedRepoId,
}: {
  readonly repositories: ReadonlyArray<AnkraRepository>;
  readonly activeProject?: AnkraProjectMatchInput | null | undefined;
  readonly requestedRepoId?: string | null | undefined;
}): AnkraRepository | null {
  if (repositories.length === 0) return null;

  const trimmedRequested = requestedRepoId?.trim();
  if (trimmedRequested) {
    const requested = repositories.find((repo) => repo.id === trimmedRequested);
    if (requested) return requested;
  }

  const matched = matchAnkraRepositoryToProject(repositories, activeProject);
  if (matched) return matched;

  return repositories[0] ?? null;
}

export function formatStepDuration(
  startedAt: string | null | undefined,
  finishedAt: string | null | undefined,
  nowMs = Date.now(),
): string | null {
  if (!startedAt) return null;
  const startMs = Date.parse(startedAt);
  if (!Number.isFinite(startMs)) return null;

  let endMs: number;
  if (finishedAt) {
    endMs = Date.parse(finishedAt);
    if (!Number.isFinite(endMs)) return null;
  } else {
    endMs = nowMs;
  }

  const durationMs = Math.max(0, endMs - startMs);
  if (durationMs === 0) return "0s";
  return formatDuration(durationMs);
}

function logLineRawText(entry: AnkraPipelineStepLogLine | string): string {
  return typeof entry === "string" ? entry : entry.line;
}

export function stripAnsiLine(rawLine: string): string {
  return parseAnsiLogLine(rawLine)
    .map((segment) => segment.text)
    .join("");
}

const ERROR_LINE_PATTERNS: ReadonlyArray<RegExp> = [
  /##\[error\]/i,
  /\b(?:error|fatal|panic)\s*(?::|\[[A-Z0-9]+\])/i,
  /^\s*(?:error|failed|failure|fatal)\b/i,
  /\b(?:FAIL|FAILED)\b/,
  /\b(?:exit code|exited with (?:code|status))\s+[1-9]\d*/i,
  /\b(?:AssertionError|TypeError|ReferenceError|SyntaxError|UnhandledPromiseRejection)\b/,
  /^\s*(?:\u2717|\u274c|\u00d7)\s+/,
];

export function findFirstErrorLineIndex(
  lines: ReadonlyArray<AnkraPipelineStepLogLine | string>,
): number {
  for (let index = 0; index < lines.length; index += 1) {
    const clean = stripAnsiLine(logLineRawText(lines[index]!));
    if (clean.trim().length === 0) continue;
    if (ERROR_LINE_PATTERNS.some((pattern) => pattern.test(clean))) {
      return index;
    }
  }
  return -1;
}

const MAX_PROMPT_LOG_LINES = 35;
const MAX_PROMPT_LOG_CHARS = 2400;

function selectLogExcerpt(lines: ReadonlyArray<AnkraPipelineStepLogLine | string>): string {
  if (lines.length === 0) return "(no step logs captured)";
  const cleanLines = lines.map((line) => stripAnsiLine(logLineRawText(line)));
  const firstErrorIndex = findFirstErrorLineIndex(lines);

  let slice: ReadonlyArray<string>;
  if (firstErrorIndex >= 0) {
    const start = Math.max(0, firstErrorIndex - 3);
    const end = Math.min(cleanLines.length, start + MAX_PROMPT_LOG_LINES);
    slice = cleanLines.slice(start, end);
  } else {
    slice = cleanLines.slice(-MAX_PROMPT_LOG_LINES);
  }

  const joined = slice.join("\n").trim();
  if (joined.length <= MAX_PROMPT_LOG_CHARS) {
    return joined || "(empty log output)";
  }
  return `...\n${joined.slice(-MAX_PROMPT_LOG_CHARS)}`;
}

export function buildFixPromptFromRun(
  repo: Pick<AnkraRepository, "id" | "owner" | "name" | "defaultBranch"> | null,
  run: Pick<
    AnkraPipelineRunSummary,
    | "id"
    | "runId"
    | "runNumber"
    | "headSha"
    | "headBranch"
    | "triggerRef"
    | "outcome"
    | "status"
    | "errorMessage"
    | "portalUrl"
    | "pullRequestNumber"
  >,
  step: Pick<
    AnkraPipelineRunStep,
    "id" | "stepKey" | "displayName" | "stage" | "status" | "outcome" | "exitCode" | "errorMessage"
  > | null,
  lines: ReadonlyArray<AnkraPipelineStepLogLine | string>,
): string {
  const repoLabel = repo ? `${repo.owner}/${repo.name}` : "repository";
  const branchLabel = run.headBranch ?? run.triggerRef;
  const prSuffix = run.pullRequestNumber !== null ? ` (PR #${run.pullRequestNumber})` : "";
  const shortSha = run.headSha.slice(0, 7);
  const runOutcome = run.outcome ?? run.status;

  const headerLines = [
    `Ankra pipeline run #${run.runNumber}${prSuffix} failed in ${repoLabel}.`,
    `- Branch/Ref: ${branchLabel}`,
    `- Commit: ${shortSha}`,
    `- Run status: ${runOutcome} (${run.id})`,
  ];

  if (step) {
    const stepOutcome = step.outcome ?? step.status;
    const exitPart = step.exitCode !== null ? `, exit code ${step.exitCode}` : "";
    headerLines.push(
      `- Failing step: ${step.displayName} [${step.stepKey}] in stage "${step.stage}" (${stepOutcome}${exitPart})`,
    );
  }

  const failureDetail = step?.errorMessage ?? run.errorMessage;
  if (failureDetail) {
    headerLines.push(`- Error summary: ${failureDetail}`);
  }
  if (run.portalUrl) {
    headerLines.push(`- Portal: ${run.portalUrl}`);
  }

  const excerpt = selectLogExcerpt(lines);
  return [
    ...headerLines,
    "",
    "Relevant step output:",
    "```text",
    excerpt,
    "```",
    "",
    "Investigate this pipeline failure, identify the root cause, and fix it.",
  ].join("\n");
}

function decodePathSegment(segment: string | undefined): string | null {
  if (!segment) return null;
  try {
    const decoded = decodeURIComponent(segment).trim();
    return decoded.length > 0 ? decoded : null;
  } catch {
    return null;
  }
}

export function extractAnkraRefFromUrl(
  url: string | null | undefined,
): { readonly repoId: string; readonly runId: string } | null {
  const trimmed = url?.trim();
  if (!trimmed) return null;

  let pathname: string;
  if (trimmed.startsWith("/")) {
    pathname = trimmed.split(/[?#]/u)[0] ?? "";
  } else {
    try {
      pathname = new URL(trimmed).pathname;
    } catch {
      return null;
    }
  }

  const segments = pathname.split("/").filter(Boolean);
  for (let index = 0; index <= segments.length - 4; index += 1) {
    if (segments[index] === "pipelines" && segments[index + 2] === "runs") {
      const repoId = decodePathSegment(segments[index + 1]);
      const runId = decodePathSegment(segments[index + 3]);
      if (repoId !== null && runId !== null) {
        return { repoId, runId };
      }
    }
  }
  return null;
}

export type AnkraBadgeVariant =
  | "default"
  | "destructive"
  | "error"
  | "info"
  | "outline"
  | "secondary"
  | "success"
  | "warning";

const TONE_TO_BADGE: Record<AnkraStepTone, AnkraBadgeVariant> = {
  success: "success",
  failure: "error",
  running: "info",
  queued: "outline",
  blocked: "warning",
  skipped: "secondary",
  cancelled: "secondary",
  warning: "warning",
};

export function ankraToneBadgeVariant(tone: AnkraStepTone): AnkraBadgeVariant {
  return TONE_TO_BADGE[tone];
}

const ANSI_FG_CLASSES: Readonly<Record<string, string>> = {
  black: "text-muted-foreground",
  red: "text-error-foreground",
  green: "text-success-foreground",
  yellow: "text-warning-foreground",
  blue: "text-info-foreground",
  magenta: "text-guest-foreground",
  cyan: "text-info",
  white: "text-foreground",
  "bright-black": "text-muted-foreground",
  "bright-red": "text-error",
  "bright-green": "text-success",
  "bright-yellow": "text-warning",
  "bright-blue": "text-info",
  "bright-magenta": "text-guest",
  "bright-cyan": "text-info-foreground",
  "bright-white": "text-foreground",
};

export function ansiSegmentClassName(segment: AnsiLogSegment): string | undefined {
  const classes: string[] = [];
  if (segment.fg && segment.fg in ANSI_FG_CLASSES) {
    classes.push(ANSI_FG_CLASSES[segment.fg]!);
  }
  if (segment.bold) {
    classes.push("font-semibold");
  }
  if (segment.dim) {
    classes.push("opacity-65");
  }
  return classes.length > 0 ? classes.join(" ") : undefined;
}

export interface AnkraAuthorityBannerInfo {
  readonly definitionId: string | null;
  readonly sections: ReadonlyArray<string>;
  readonly portalUrl: string | null;
  readonly approveCommand: string | null;
  readonly reasonLabel: string;
  readonly pendingCount: number;
}

export function isAnkraRunFailing(
  run: Pick<AnkraPipelineRunSummary, "status" | "outcome">,
): boolean {
  const tone = normalizeAnkraStepTone(run.status, run.outcome).tone;
  return tone === "failure" || tone === "blocked";
}

export function isAnkraRunRunning(status: string | null | undefined): boolean {
  const normalized = normalizeAnkraPipelineStatus(status);
  return normalized === "queued" || normalized === "running";
}

export function pickDefaultStepForRun(
  detail: Pick<AnkraPipelineRunDetail, "steps"> | null | undefined,
  preferredStepId?: string | null,
): AnkraPipelineRunStep | null {
  if (!detail || detail.steps.length === 0) return null;
  if (preferredStepId) {
    const byId = detail.steps.find(
      (step) => step.id === preferredStepId || step.stepKey === preferredStepId,
    );
    if (byId) return byId;
  }

  const failedStep = detail.steps.find(
    (step) => normalizeAnkraStepTone(step.status, step.outcome).tone === "failure",
  );
  if (failedStep) return failedStep;

  const runningStep = detail.steps.find(
    (step) => normalizeAnkraStepTone(step.status, step.outcome).tone === "running",
  );
  if (runningStep) return runningStep;

  const blockedStep = detail.steps.find(
    (step) => normalizeAnkraStepTone(step.status, step.outcome).tone === "blocked",
  );
  if (blockedStep) return blockedStep;

  return detail.steps[0] ?? null;
}

export function resolveAuthorityBannerInfo({
  run,
  authorityRequests,
  repositoryId,
}: {
  readonly run: Pick<
    AnkraPipelineRunSummary,
    | "repositoryId"
    | "status"
    | "authorityState"
    | "authorityDefinitionId"
    | "definitionId"
    | "portalUrl"
  > | null;
  readonly authorityRequests: ReadonlyArray<AnkraPipelineAuthorityRequest>;
  readonly repositoryId: string | null;
}): AnkraAuthorityBannerInfo | null {
  const pendingRequests = authorityRequests.filter((request) => {
    const statusLower = request.status.trim().toLowerCase();
    const isPending =
      statusLower === "pending" ||
      statusLower === "awaiting_approval" ||
      statusLower === "waiting_approval" ||
      statusLower === "unapproved";
    if (!isPending) return false;
    if (repositoryId && request.repositoryId && request.repositoryId !== repositoryId) {
      return false;
    }
    return true;
  });

  const runAuthorityState = run?.authorityState?.trim().toLowerCase() ?? null;
  const runNeedsApproval =
    runAuthorityState === "changed_on_head" ||
    runAuthorityState === "unapproved" ||
    normalizeAnkraPipelineStatus(run?.status) === "blocked";

  if (pendingRequests.length === 0 && !runNeedsApproval) {
    return null;
  }

  const primaryRequest =
    pendingRequests.find(
      (request) =>
        run?.authorityDefinitionId !== null &&
        run?.authorityDefinitionId !== undefined &&
        request.definitionId === run.authorityDefinitionId,
    ) ??
    pendingRequests[0] ??
    null;

  const definitionId =
    primaryRequest?.definitionId ?? run?.authorityDefinitionId ?? run?.definitionId ?? null;
  const sectionsSet = new Set<string>();
  for (const request of pendingRequests) {
    for (const section of request.sections) {
      if (section.trim().length > 0) sectionsSet.add(section.trim());
    }
  }

  const reasonLabel =
    runAuthorityState === "changed_on_head"
      ? "Pipeline definition changed on head commit and requires approval."
      : runAuthorityState === "unapproved"
        ? "Pipeline definition is unapproved and requires authority approval."
        : pendingRequests.length > 0
          ? `${pendingRequests.length} pipeline authority approval ${pendingRequests.length === 1 ? "request is" : "requests are"} pending.`
          : "Pipeline run is blocked awaiting authority approval.";

  return {
    definitionId,
    sections: [...sectionsSet],
    portalUrl: primaryRequest?.portalUrl ?? run?.portalUrl ?? null,
    approveCommand: definitionId ? `ankra pipeline definitions approve ${definitionId}` : null,
    reasonLabel,
    pendingCount: pendingRequests.length,
  };
}
