/**
 * The `now` map: a small, stamped picture of server truth that the Named Talk worker answers
 * quick questions from. Pure, so the feeder can rebuild it on any event and send only changes.
 */

export const NOW_MAP_TEXT_MAX_CHARS = 6000;
/** The worker's inbound line cap; the whole serialized frame stays under it. */
export const NOW_FRAME_MAX_BYTES = 16_384;
// Room for `type`, `version`, `builtAt` and the newline the sender adds around this payload.
const FRAME_ENVELOPE_BYTES = 96;
const NOW_MAP_MAX_TASKS = 8;
const NOW_MAP_MAX_WORKERS = 8;
const MAX_CONVERSATION_LINES = 6;
const MAX_CONVERSATION_LINE_CHARS = 200;
const MAX_LINE_CHARS = 240;
const MAX_TITLE_CHARS = 120;

/** Facts older than this are dropped. `where`, `who` and `capabilities` never expire. */
export const NOW_MAP_MAX_AGE_MS = {
  problem: 10 * 60_000,
  work: 10 * 60_000,
  conversation: 15 * 60_000,
} as const;

const SECTION_CAPS = {
  capabilities: 2400,
  problem: 600,
  work: 2400,
  conversation: 1800,
} as const;

export type NowMapSectionName = "where" | "who" | keyof typeof SECTION_CAPS;
type CappedSection = keyof typeof SECTION_CAPS;

export interface NowMapTask {
  readonly threadId: string;
  readonly title: string;
  readonly status: string;
  readonly progressLabel: string;
  readonly milestone?: string | null | undefined;
  readonly runId: string | null;
  readonly updatedAtMs: number;
  /** Still running or blocked; open tasks reflect the current read and never expire. */
  readonly open: boolean;
  readonly waitingOnYou?: boolean | undefined;
}

export interface NowMapConversationLine {
  readonly role: "user" | "assistant";
  readonly text: string;
  readonly atMs: number;
}

export interface NowMapModel {
  readonly provider: string;
  readonly model: string;
}

/** Always sent, so the worker can say where and who it is without a model. Never expires. */
export interface NowMapWhere {
  readonly environment: string;
  readonly project: string;
  readonly thread: string;
  readonly branch: string | null;
  readonly worktree: string | null;
}

export interface NowMapWho {
  readonly superbot: NowMapModel;
  readonly workers: ReadonlyArray<
    NowMapModel & { readonly threadId: string; readonly title: string }
  >;
}

export interface NowMapInputs {
  readonly where: NowMapWhere & { readonly workspaceRoot?: string | null | undefined };
  readonly who: NowMapWho;
  readonly capabilities?: {
    readonly items: ReadonlyArray<{ readonly name: string; readonly purpose: string }>;
    readonly asOfMs: number;
  } | null;
  readonly problem?: {
    readonly topic: string;
    readonly state: string;
    readonly error?: string | null | undefined;
    readonly asOfMs: number;
  } | null;
  readonly tasks?: ReadonlyArray<NowMapTask>;
  readonly conversation?: ReadonlyArray<NowMapConversationLine>;
}

export interface NowMapPayload {
  readonly text: string;
  readonly sections: ReadonlyArray<{ readonly name: NowMapSectionName; readonly asOf: number }>;
  readonly tasks: ReadonlyArray<{
    readonly threadId: string;
    readonly title: string;
    readonly status: string;
    readonly runId: string | null;
  }>;
  readonly where: NowMapWhere;
  readonly who: NowMapWho;
}

const pad = (value: number) => String(value).padStart(2, "0");

/** Local wall-clock time, the way the user would say it. */
export function formatAsOf(ms: number): string {
  // oxlint-disable-next-line effecttsgo/global-date -- Formats a given instant in the host's local zone.
  const date = new Date(ms);
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

const oneLine = (text: string, max: number) => {
  const flat = text.replace(/[\s\u0000-\u001f\u007f]+/g, " ").trim();
  return flat.length <= max ? flat : `${flat.slice(0, max - 1).trimEnd()}…`;
};

/** Drops the `[voice] ` marker and any `<..._instructions>` brief a turn carried. */
function cleanConversationText(text: string): string {
  return oneLine(
    text.replace(/<([a-z_]+_instructions)>[\s\S]*?<\/\1>/g, " ").replace(/^\s*\[voice\]\s*/i, ""),
    MAX_CONVERSATION_LINE_CHARS,
  );
}

interface Section {
  readonly name: NowMapSectionName;
  readonly asOf: number;
  readonly lines: ReadonlyArray<string>;
}

function capLines(name: CappedSection, lines: ReadonlyArray<string>): ReadonlyArray<string> {
  const kept: Array<string> = [];
  let used = 0;
  for (const raw of lines) {
    const line = oneLine(raw, MAX_LINE_CHARS);
    if (used + line.length + 1 > SECTION_CAPS[name]) break;
    kept.push(line);
    used += line.length + 1;
  }
  return kept;
}

function renderSection(section: Section): string {
  return [`## ${section.name} (as of ${formatAsOf(section.asOf)})`, ...section.lines].join("\n");
}

const taskLine = (task: NowMapTask) => {
  const state = task.waitingOnYou ? `waiting on you (${task.progressLabel})` : task.progressLabel;
  const milestone = task.milestone ? ` · ${task.milestone.replaceAll("_", " ")}` : "";
  return `- [${formatAsOf(task.updatedAtMs)}] ${oneLine(task.title, MAX_TITLE_CHARS)}: ${state}${milestone}`;
};

const rank = (task: NowMapTask) => (task.waitingOnYou ? 0 : task.open ? 1 : 2);

export function buildNowMap(inputs: NowMapInputs, nowMs: number): NowMapPayload {
  const fresh = (asOfMs: number, maxAgeMs: number) => nowMs - asOfMs <= maxAgeMs;
  let tasks = (inputs.tasks ?? [])
    .filter((task) => task.open || fresh(task.updatedAtMs, NOW_MAP_MAX_AGE_MS.work))
    .toSorted((a, b) => rank(a) - rank(b) || b.updatedAtMs - a.updatedAtMs)
    .slice(0, NOW_MAP_MAX_TASKS);
  let conversation = (inputs.conversation ?? [])
    .filter((line) => fresh(line.atMs, NOW_MAP_MAX_AGE_MS.conversation))
    .map((line) => ({ ...line, text: cleanConversationText(line.text) }))
    .filter((line) => line.text.length > 0)
    .toSorted((a, b) => a.atMs - b.atMs)
    .slice(-MAX_CONVERSATION_LINES);
  const problem =
    inputs.problem && fresh(inputs.problem.asOfMs, NOW_MAP_MAX_AGE_MS.problem)
      ? inputs.problem
      : null;

  const short = (value: string, max = MAX_TITLE_CHARS) => oneLine(value, max);
  const nullable = (value: string | null, max = MAX_TITLE_CHARS) =>
    value === null || value.trim() === "" ? null : short(value, max);
  const where: NowMapWhere = {
    environment: short(inputs.where.environment),
    project: short(inputs.where.project),
    thread: short(inputs.where.thread),
    branch: nullable(inputs.where.branch),
    worktree: nullable(inputs.where.worktree, MAX_LINE_CHARS),
  };
  const model = (entry: NowMapModel): NowMapModel => ({
    provider: short(entry.provider, 80),
    model: short(entry.model, 80),
  });
  const who: NowMapWho = {
    superbot: model(inputs.who.superbot),
    workers: inputs.who.workers.slice(0, NOW_MAP_MAX_WORKERS).map((worker) => ({
      threadId: short(worker.threadId, 128),
      title: short(worker.title),
      ...model(worker),
    })),
  };
  const workspaceRoot = inputs.where.workspaceRoot
    ? ` (${short(inputs.where.workspaceRoot, MAX_LINE_CHARS)})`
    : "";
  const whereLines = [
    `- environment: ${where.environment}`,
    `- project: ${where.project}${workspaceRoot}`,
    `- thread: ${where.thread}`,
    ...(where.branch === null ? [] : [`- branch: ${where.branch}`]),
    ...(where.worktree === null ? [] : [`- worktree: ${where.worktree}`]),
  ];
  const whoLines = [
    `- superbot: ${who.superbot.provider}/${who.superbot.model}`,
    ...who.workers.map(
      (worker) => `- worker "${worker.title}": ${worker.provider}/${worker.model}`,
    ),
  ];
  // where and who are stamped with this rebuild and survive every budget cut.
  const required: ReadonlyArray<Section> = [
    { name: "where", asOf: nowMs, lines: whereLines.map((line) => oneLine(line, MAX_LINE_CHARS)) },
    { name: "who", asOf: nowMs, lines: whoLines.map((line) => oneLine(line, MAX_LINE_CHARS)) },
  ];
  let extras: Array<Section> = [];
  if (inputs.capabilities && inputs.capabilities.items.length > 0) {
    const lines = inputs.capabilities.items.map((item) => `- ${item.name}: ${item.purpose}`);
    extras.push({
      name: "capabilities",
      asOf: inputs.capabilities.asOfMs,
      lines: capLines("capabilities", lines),
    });
  }
  if (problem) {
    const lines = [`- topic: ${problem.topic}`, `- state: ${problem.state}`];
    if (problem.error) lines.push(`- error: ${oneLine(problem.error, 160)}`);
    extras.push({ name: "problem", asOf: problem.asOfMs, lines: capLines("problem", lines) });
  }

  const assemble = () => {
    const sections = [...required, ...extras];
    if (tasks.length > 0) {
      sections.push({
        name: "work",
        asOf: Math.max(...tasks.map((task) => task.updatedAtMs)),
        lines: capLines("work", tasks.map(taskLine)),
      });
    }
    if (conversation.length > 0) {
      sections.push({
        name: "conversation",
        asOf: conversation.at(-1)!.atMs,
        lines: capLines(
          "conversation",
          conversation.map(
            (line) =>
              `- [${formatAsOf(line.atMs)}] ${line.role === "user" ? "user" : "superbot"}: ${line.text}`,
          ),
        ),
      });
    }
    // A task whose line the work cap cut is not offered for commands either.
    const workLines = sections.find((section) => section.name === "work")?.lines.length ?? 0;
    return {
      text: sections.map(renderSection).join("\n\n"),
      sections: sections.map(({ name, asOf }) => ({ name, asOf })),
      tasks: tasks.slice(0, workLines).map((task) => ({
        threadId: task.threadId,
        title: oneLine(task.title, MAX_TITLE_CHARS),
        status: task.status,
        runId: task.runId,
      })),
      where,
      who,
    } satisfies NowMapPayload;
  };
  const overBudget = (payload: NowMapPayload) =>
    payload.text.length > NOW_MAP_TEXT_MAX_CHARS ||
    new TextEncoder().encode(JSON.stringify(payload)).length + FRAME_ENVELOPE_BYTES >
      NOW_FRAME_MAX_BYTES;

  let payload = assemble();
  while (overBudget(payload)) {
    const finished = tasks.findLastIndex((task) => !task.open);
    if (conversation.length > 0) conversation = conversation.slice(1);
    else if (finished >= 0) tasks = tasks.toSpliced(finished, 1);
    else if (extras.length > 0) extras = extras.slice(0, -1);
    else if (tasks.length > 0) tasks = tasks.slice(0, -1);
    else break;
    payload = assemble();
  }
  // Only reachable when where and who alone overflow; cut the text so the frame still fits.
  let text = payload.text.slice(0, NOW_MAP_TEXT_MAX_CHARS);
  while (text.length > 0 && overBudget({ ...payload, text })) {
    text = text.slice(0, Math.floor(text.length * 0.9));
  }
  return text === payload.text ? payload : { ...payload, text };
}

/** What decides whether a rebuilt map is worth sending: everything but the where/who rebuild stamps. */
export function nowMapContentKey(map: NowMapPayload): string {
  return JSON.stringify({
    ...map,
    text: map.text.replace(/^## (where|who) \(as of [^)]*\)$/gm, "## $1"),
    sections: map.sections.filter((section) => section.name !== "where" && section.name !== "who"),
  });
}
