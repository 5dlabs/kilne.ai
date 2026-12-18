import {
  type AnkraPipelineRunStep,
  DEFAULT_ANKRA_BASE_URL,
  normalizeAnkraPipelineStatus,
} from "@t3tools/contracts";

export interface AnsiLogSegment {
  readonly text: string;
  readonly fg?: string;
  readonly bold?: boolean;
  readonly dim?: boolean;
}

const ANSI_STANDARD_COLORS = [
  "black",
  "red",
  "green",
  "yellow",
  "blue",
  "magenta",
  "cyan",
  "white",
] as const;

const ANSI_BRIGHT_COLORS = [
  "bright-black",
  "bright-red",
  "bright-green",
  "bright-yellow",
  "bright-blue",
  "bright-magenta",
  "bright-cyan",
  "bright-white",
] as const;

interface AnsiPenState {
  fg: string | undefined;
  bold: boolean;
  dim: boolean;
}

function applyAnsiSgr(state: AnsiPenState, params: string): void {
  if (params === "") {
    state.fg = undefined;
    state.bold = false;
    state.dim = false;
    return;
  }

  const parts = params.split(";");
  for (let index = 0; index < parts.length; index += 1) {
    const raw = parts[index]!;
    const colonParts = raw.split(":");
    const code = colonParts[0] === "" ? 0 : Number(colonParts[0]);
    if (Number.isNaN(code)) continue;

    if (code === 0) {
      state.fg = undefined;
      state.bold = false;
      state.dim = false;
    } else if (code === 1) {
      state.bold = true;
    } else if (code === 2) {
      state.dim = true;
    } else if (code === 22) {
      state.bold = false;
      state.dim = false;
    } else if (code >= 30 && code <= 37) {
      state.fg = ANSI_STANDARD_COLORS[code - 30];
    } else if (code === 39) {
      state.fg = undefined;
    } else if (code >= 90 && code <= 97) {
      state.fg = ANSI_BRIGHT_COLORS[code - 90];
    } else if ((code === 38 || code === 48 || code === 58) && colonParts.length === 1) {
      // Skip semicolon-delimited extended color parameters so mode 2/5 cannot toggle bold/dim.
      const mode = Number(parts[index + 1]);
      if (mode === 5) {
        index += 2;
      } else if (mode === 2) {
        index += 4;
      } else {
        index += 1;
      }
    }
  }
}

function findCsiEnd(input: string, start: number): number {
  for (let index = start; index < input.length; index += 1) {
    const code = input.charCodeAt(index);
    if (code >= 0x40 && code <= 0x7e) return index;
  }
  return -1;
}

function findStringTerminatorEnd(input: string, start: number): number {
  for (let index = start; index < input.length; index += 1) {
    if (input[index] === "\u0007") return index;
    if (input[index] === "\u001b" && input[index + 1] === "\\") return index + 1;
  }
  return -1;
}

function findTwoByteEscapeEnd(input: string, escIndex: number): number {
  let cursor = escIndex + 1;
  while (cursor < input.length) {
    const code = input.charCodeAt(cursor);
    if (code < 0x20 || code > 0x2f) break;
    cursor += 1;
  }
  if (cursor >= input.length) return -1;
  const finalCode = input.charCodeAt(cursor);
  if (cursor > escIndex + 1 && (finalCode < 0x30 || finalCode > 0x7e)) {
    return cursor - 1;
  }
  return cursor;
}

const STRING_SEQUENCE_INTRODUCERS = new Set(["]", "P", "X", "_", "^"]);

function pushAnsiSegment(segments: Array<AnsiLogSegment>, text: string, state: AnsiPenState): void {
  if (text.length === 0) return;
  const previous = segments[segments.length - 1];
  const nextBold = state.bold ? true : undefined;
  const nextDim = state.dim ? true : undefined;
  if (
    previous !== undefined &&
    previous.fg === state.fg &&
    previous.bold === nextBold &&
    previous.dim === nextDim
  ) {
    segments[segments.length - 1] = {
      text: previous.text + text,
      ...(state.fg !== undefined ? { fg: state.fg } : {}),
      ...(nextBold !== undefined ? { bold: true } : {}),
      ...(nextDim !== undefined ? { dim: true } : {}),
    };
    return;
  }
  segments.push({
    text,
    ...(state.fg !== undefined ? { fg: state.fg } : {}),
    ...(nextBold !== undefined ? { bold: true } : {}),
    ...(nextDim !== undefined ? { dim: true } : {}),
  });
}

export function parseAnsiLogLine(rawLine: string): ReadonlyArray<AnsiLogSegment> {
  if (rawLine.length === 0) return [];

  const segments: Array<AnsiLogSegment> = [];
  const state: AnsiPenState = { fg: undefined, bold: false, dim: false };
  let bufferStart = 0;

  const flush = (end: number) => {
    if (end > bufferStart) {
      pushAnsiSegment(segments, rawLine.slice(bufferStart, end), state);
    }
  };

  for (let index = 0; index < rawLine.length; index += 1) {
    const code = rawLine.charCodeAt(index);

    if (code === 0x1b) {
      flush(index);
      const next = rawLine[index + 1];
      if (next === undefined) {
        bufferStart = rawLine.length;
        break;
      }
      if (next === "[") {
        const end = findCsiEnd(rawLine, index + 2);
        if (end === -1) {
          bufferStart = rawLine.length;
          break;
        }
        const params = rawLine.slice(index + 2, end);
        if (rawLine[end] === "m" && /^[0-9;:]*$/u.test(params)) {
          applyAnsiSgr(state, params);
        }
        index = end;
        bufferStart = end + 1;
        continue;
      }
      if (STRING_SEQUENCE_INTRODUCERS.has(next)) {
        const end = findStringTerminatorEnd(rawLine, index + 2);
        if (end === -1) {
          bufferStart = rawLine.length;
          break;
        }
        index = end;
        bufferStart = end + 1;
        continue;
      }
      const end = findTwoByteEscapeEnd(rawLine, index);
      if (end === -1) {
        bufferStart = rawLine.length;
        break;
      }
      index = end;
      bufferStart = end + 1;
      continue;
    }

    if (code === 0x9b) {
      flush(index);
      const end = findCsiEnd(rawLine, index + 1);
      if (end === -1) {
        bufferStart = rawLine.length;
        break;
      }
      const params = rawLine.slice(index + 1, end);
      if (rawLine[end] === "m" && /^[0-9;:]*$/u.test(params)) {
        applyAnsiSgr(state, params);
      }
      index = end;
      bufferStart = end + 1;
      continue;
    }

    const isPrintable =
      code === 0x09 || (code >= 0x20 && code !== 0x7f && (code < 0x80 || code > 0x9f));
    if (!isPrintable) {
      flush(index);
      bufferStart = index + 1;
    }
  }

  flush(rawLine.length);
  return segments;
}

export type AnkraStageGraphStepInput = Pick<AnkraPipelineRunStep, "stepKey" | "dependsOn"> & {
  readonly attempt?: number;
};

export interface AnkraStageGraphNode<
  TStep extends AnkraStageGraphStepInput = AnkraPipelineRunStep,
> {
  readonly step: TStep;
  readonly stepKey: string;
  readonly column: number;
  readonly row: number;
  readonly dependsOn: ReadonlyArray<string>;
}

export interface AnkraStageGraphColumn<
  TStep extends AnkraStageGraphStepInput = AnkraPipelineRunStep,
> {
  readonly index: number;
  readonly nodes: ReadonlyArray<AnkraStageGraphNode<TStep>>;
}

export interface AnkraStageGraphEdge {
  readonly fromStepKey: string;
  readonly toStepKey: string;
}

export interface AnkraStageGraph<TStep extends AnkraStageGraphStepInput = AnkraPipelineRunStep> {
  readonly columns: ReadonlyArray<AnkraStageGraphColumn<TStep>>;
  readonly nodes: ReadonlyArray<AnkraStageGraphNode<TStep>>;
  readonly edges: ReadonlyArray<AnkraStageGraphEdge>;
  readonly hasCycle: boolean;
}

export function buildAnkraStageGraph<TStep extends AnkraStageGraphStepInput>(
  steps: ReadonlyArray<TStep>,
): AnkraStageGraph<TStep> {
  if (steps.length === 0) {
    return { columns: [], nodes: [], edges: [], hasCycle: false };
  }

  const dedupedByKey = new Map<string, { readonly step: TStep; readonly order: number }>();
  for (const [order, step] of steps.entries()) {
    const existing = dedupedByKey.get(step.stepKey);
    if (existing === undefined || (step.attempt ?? 0) >= (existing.step.attempt ?? 0)) {
      dedupedByKey.set(step.stepKey, {
        step,
        order: existing?.order ?? order,
      });
    }
  }

  const ordered = [...dedupedByKey.entries()]
    .sort((a, b) => a[1].order - b[1].order)
    .map(([stepKey, entry]) => ({ stepKey, step: entry.step, order: entry.order }));

  const validKeys = new Set(ordered.map((entry) => entry.stepKey));
  const orderByKey = new Map(ordered.map((entry) => [entry.stepKey, entry.order]));
  const dependencies = new Map<string, Array<string>>();
  const dependents = new Map<string, Array<string>>();
  const inDegree = new Map<string, number>();
  const columnByKey = new Map<string, number>();
  const edges: Array<AnkraStageGraphEdge> = [];
  let hasCycle = false;

  for (const entry of ordered) {
    dependencies.set(entry.stepKey, []);
    dependents.set(entry.stepKey, []);
    inDegree.set(entry.stepKey, 0);
    columnByKey.set(entry.stepKey, 0);
  }

  for (const entry of ordered) {
    const seenDeps = new Set<string>();
    const nodeDeps = dependencies.get(entry.stepKey)!;
    for (const depKey of entry.step.dependsOn) {
      if (depKey === entry.stepKey) {
        hasCycle = true;
        continue;
      }
      if (!validKeys.has(depKey) || seenDeps.has(depKey)) continue;
      seenDeps.add(depKey);
      nodeDeps.push(depKey);
      dependents.get(depKey)!.push(entry.stepKey);
      inDegree.set(entry.stepKey, (inDegree.get(entry.stepKey) ?? 0) + 1);
      edges.push({ fromStepKey: depKey, toStepKey: entry.stepKey });
    }
  }

  const placed = new Set<string>();
  const queue: Array<string> = [];
  for (const entry of ordered) {
    if ((inDegree.get(entry.stepKey) ?? 0) === 0) {
      queue.push(entry.stepKey);
    }
  }

  const drainReadyQueue = () => {
    while (queue.length > 0) {
      const current = queue.shift()!;
      if (placed.has(current)) continue;
      placed.add(current);
      const currentColumn = columnByKey.get(current) ?? 0;
      for (const next of dependents.get(current) ?? []) {
        if (placed.has(next)) continue;
        columnByKey.set(next, Math.max(columnByKey.get(next) ?? 0, currentColumn + 1));
        const nextDegree = (inDegree.get(next) ?? 0) - 1;
        inDegree.set(next, nextDegree);
        if (nextDegree <= 0) {
          queue.push(next);
        }
      }
    }
  };

  drainReadyQueue();

  // Break cycles deterministically while preserving upstream column depth.
  while (placed.size < ordered.length) {
    hasCycle = true;
    let candidate: string | undefined;
    let bestDegree = Number.POSITIVE_INFINITY;
    let bestOrder = Number.POSITIVE_INFINITY;
    for (const entry of ordered) {
      if (placed.has(entry.stepKey)) continue;
      const degree = inDegree.get(entry.stepKey) ?? 0;
      if (degree < bestDegree || (degree === bestDegree && entry.order < bestOrder)) {
        candidate = entry.stepKey;
        bestDegree = degree;
        bestOrder = entry.order;
      }
    }
    if (candidate === undefined) break;
    queue.push(candidate);
    drainReadyQueue();
  }

  const grouped = new Map<number, Array<AnkraStageGraphNode<TStep>>>();
  const nodes: Array<AnkraStageGraphNode<TStep>> = [];
  for (const entry of ordered) {
    const column = columnByKey.get(entry.stepKey) ?? 0;
    let bucket = grouped.get(column);
    if (bucket === undefined) {
      bucket = [];
      grouped.set(column, bucket);
    }
    const node: AnkraStageGraphNode<TStep> = {
      step: entry.step,
      stepKey: entry.stepKey,
      column,
      row: bucket.length,
      dependsOn: dependencies.get(entry.stepKey) ?? [],
    };
    bucket.push(node);
    nodes.push(node);
  }

  const columns: Array<AnkraStageGraphColumn<TStep>> = [...grouped.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([index, colNodes]) => ({ index, nodes: colNodes }));

  nodes.sort((a, b) => {
    if (a.column !== b.column) return a.column - b.column;
    if (a.row !== b.row) return a.row - b.row;
    return (orderByKey.get(a.stepKey) ?? 0) - (orderByKey.get(b.stepKey) ?? 0);
  });

  return { columns, nodes, edges, hasCycle };
}

export type AnkraStepTone =
  | "success"
  | "failure"
  | "running"
  | "queued"
  | "blocked"
  | "skipped"
  | "cancelled"
  | "warning";

export interface AnkraNormalizedStatus {
  readonly label: string;
  readonly tone: AnkraStepTone;
}

function formatFallbackStatusLabel(raw: string): string {
  const spaced = raw.trim().replace(/[_-]+/gu, " ");
  if (spaced.length === 0) return "Unknown";
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

export function normalizeAnkraStepTone(
  status: string | null | undefined,
  outcome?: string | null,
): AnkraNormalizedStatus {
  const normalizedOutcome = outcome?.trim().toLowerCase() ?? "";
  if (normalizedOutcome.length > 0) {
    switch (normalizedOutcome) {
      case "success":
      case "passed":
      case "succeeded":
        return { label: "Passed", tone: "success" };
      case "failure":
      case "failed":
      case "error":
      case "errored":
        return { label: "Failed", tone: "failure" };
      case "timed_out":
      case "timed-out":
      case "timeout":
        return { label: "Timed out", tone: "failure" };
      case "infra_error":
      case "infra-error":
        return { label: "Infra error", tone: "failure" };
      case "cancelled":
      case "canceled":
        return { label: "Cancelled", tone: "cancelled" };
      case "superseded":
        return { label: "Superseded", tone: "cancelled" };
      case "skipped":
        return { label: "Skipped", tone: "skipped" };
      case "action_required":
      case "action-required":
        return { label: "Action required", tone: "warning" };
      case "neutral":
        return { label: "Neutral", tone: "warning" };
      case "warning":
      case "unstable":
      case "flaky":
        return { label: "Warning", tone: "warning" };
      default:
        return { label: formatFallbackStatusLabel(outcome ?? ""), tone: "warning" };
    }
  }

  const normalizedStatus = status?.trim().toLowerCase() ?? "";
  if (normalizedStatus === "pending") {
    return { label: "Pending", tone: "queued" };
  }
  if (normalizedStatus === "skipped") {
    return { label: "Skipped", tone: "skipped" };
  }
  if (normalizedStatus === "cancelled" || normalizedStatus === "canceled") {
    return { label: "Cancelled", tone: "cancelled" };
  }
  switch (normalizeAnkraPipelineStatus(normalizedStatus)) {
    case "running":
      return { label: "Running", tone: "running" };
    case "queued":
      return { label: "Queued", tone: "queued" };
    case "blocked":
      return { label: "Blocked", tone: "blocked" };
    case "concluded":
      return { label: "Concluded", tone: "warning" };
    case "unknown":
      return normalizedStatus === "" || normalizedStatus === "unknown"
        ? { label: "Unknown", tone: "warning" }
        : { label: formatFallbackStatusLabel(status ?? ""), tone: "warning" };
  }
}

export interface GitHubRepositorySlug {
  readonly owner: string;
  readonly name: string;
}

const GITHUB_HOSTS = new Set(["github.com", "ssh.github.com"]);
const PROTOCOL_REMOTE_PATTERN =
  /^(?:git\+)?(?:https?|ssh|git):\/\/(?:[^/\s]*@)?([^:/\s]+)(?::\d+)?\/(.+)$/iu;
const SCP_REMOTE_PATTERN = /^(?:[^@/\s]+@)?([^:/\s[\]]+):\/?(.+)$/u;

export function parseGitHubSlugFromRemoteUrl(url: string): GitHubRepositorySlug | null {
  const trimmed = url.trim();
  if (trimmed.length === 0) return null;

  let host: string | undefined;
  let path: string | undefined;
  const protocolMatch = PROTOCOL_REMOTE_PATTERN.exec(trimmed);
  if (protocolMatch) {
    host = protocolMatch[1];
    path = protocolMatch[2];
  } else {
    const scpMatch = SCP_REMOTE_PATTERN.exec(trimmed);
    if (scpMatch) {
      host = scpMatch[1];
      path = scpMatch[2];
    }
  }

  if (host === undefined || path === undefined) return null;
  if (!GITHUB_HOSTS.has(host.toLowerCase())) return null;

  const cleanedPath = path.split(/[?#]/u)[0]!.replace(/\/+$/u, "");
  const segments = cleanedPath.split("/").filter(Boolean);
  if (segments.length !== 2) return null;

  const owner = segments[0]!;
  let name = segments[1]!;
  if (name.endsWith(".git")) {
    name = name.slice(0, -".git".length);
  }
  if (
    owner.length === 0 ||
    name.length === 0 ||
    owner === "." ||
    owner === ".." ||
    name === "." ||
    name === ".." ||
    /\s/u.test(owner) ||
    /\s/u.test(name)
  ) {
    return null;
  }

  return { owner, name };
}

function normalizePortalBaseUrl(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/u, "");
  return trimmed.length > 0 ? trimmed : DEFAULT_ANKRA_BASE_URL;
}

export function ankraPortalRepoUrl(
  baseUrl: string,
  repositoryId: string,
  organisationId?: string | null,
): string {
  const base = normalizePortalBaseUrl(baseUrl);
  const repo = encodeURIComponent(repositoryId.trim());
  const org = organisationId?.trim() ?? "";
  return org.length > 0
    ? `${base}/next/pipelines/${repo}?org=${encodeURIComponent(org)}`
    : `${base}/next/pipelines/${repo}`;
}

export function ankraPortalRunUrl(
  baseUrl: string,
  repositoryId: string,
  runId: string,
  organisationId?: string | null,
): string {
  const base = normalizePortalBaseUrl(baseUrl);
  const repo = encodeURIComponent(repositoryId.trim());
  const run = encodeURIComponent(runId.trim());
  const org = organisationId?.trim() ?? "";
  return org.length > 0
    ? `${base}/next/pipelines/${repo}/runs/${run}?org=${encodeURIComponent(org)}`
    : `${base}/next/pipelines/${repo}/runs/${run}`;
}
