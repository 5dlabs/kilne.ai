import { normalizeVoiceWords } from "@t3tools/shared/voiceEcho";
import {
  NOW_MAP_SECTION_NAMES,
  type NowMap,
  type NowMapSectionName,
  type T3TurnEffort,
} from "./t3ThreadClientTypes.ts";

const BACKCHANNEL_FILLERS = new Set([
  "mm",
  "mhm",
  "mm hmm",
  "mmhmm",
  "uh huh",
  "hmm",
  "hm",
  "uh",
  "um",
  "ah",
  "oh",
]);

const OVER_SPEECH_AFFIRMATIONS = new Set([
  "yeah",
  "yep",
  "yes",
  "ok",
  "okay",
  "right",
  "sure",
  "i see",
  "got it",
  "cool",
]);

const ACOUSTIC_STOP_COMMANDS = new Set([
  "stop",
  "stop talking",
  "stop it",
  "shut up",
  "enough",
  "quiet",
  "be quiet",
  "mute",
  "hold that thought",
]);

/** Phrases that cancel work. "pause", "resume" and "send it" have no service method, so they hand off. */
const CANCEL_COMMANDS = new Set([
  "cancel",
  "cancel it",
  "cancel that",
  "cancel the task",
  "kill it",
  "kill that",
  "abort",
  "abort it",
  "abort that",
  "stop the task",
]);

const WORK_VERB_PATTERN =
  /\b(?:fix|implement|run|search|open|send|create|delete|remove|change|check|look up|look into|update|add|write|deploy|refactor|install|debug|edit|rename|merge|push|commit|review|restart|investigate|find|draft|generate|migrate|rewrite|inspect|make|pause|resume|cancel|kill|abort)\b/;
/** Also nouns ("the build task"), so they mark work for narration but never block a status question. */
const NOUN_LIKE_WORK_VERB_PATTERN = /\b(?:build|test|start|ship|save|copy(?! that$))\b/;

const CORRECTION_LEAD_PATTERN =
  /^(?:(?:ok|okay|hey|please|superbot|oh|sorry|wait|hold on|actually|no|nope|scratch that|correction)\s+)+/;
const CONTRAST_PATTERN = /\b(?:sorry|wait|hold on|actually|no|nope|scratch that|correction)\b/;
/** Words that make a request additional or deferred, so it is a follow-up however it starts. */
const FOLLOW_UP_WORDING_PATTERN =
  /\b(?:also|too|as well|next|later|then|afterwards?|when you're|when you are|once you're|once you are|after that|after this)\b/;
const ADJUSTMENT_START_PATTERN =
  /^(?:use|call it|name it|save (?:it|as|to)|keep|leave|skip|don't|do not|go with|put it)\b/;
const CHANGE_CURRENT_PATTERN = /^(?:change|switch|rename|move|make) (?:it|that|this) to\b/;

const QUESTION_START_PATTERN =
  /^(?:what|what's|whats|which|who|who's|where|where's|when|how|how's|is|are|did|does|do|has|have|can|could|was|were|any)\b/;

const ANSWER_TOPIC_PATTERN =
  /\b(?:status|model|models|project|repo|repository|branch|worktree|task|tasks|thread|threads|progress|working on|running|doing|done|finished|stuck|waiting|busy|capabilit\w*|tools|problem|error|up to)\b/;

const RECALL_PATTERN =
  /^(?:what did we (?:decide|agree|say|settle|choose|pick)|did we (?:decide|agree)|remind me|what was the|what were the|do you remember)\b/;

/** Mirrors the server's section expiry: where, who and capabilities never expire. */
const SECTION_MAX_AGE_MS: Readonly<Record<NowMapSectionName, number>> = {
  where: Number.POSITIVE_INFINITY,
  who: Number.POSITIVE_INFINITY,
  capabilities: Number.POSITIVE_INFINITY,
  problem: 10 * 60_000,
  work: 10 * 60_000,
  conversation: 15 * 60_000,
};
export const ANSWER_MIN_CONFIDENCE = 0.7;
export const ANSWER_MAX_CHARS = 300;
export const ROUTER_MODEL_TIMEOUT_MS = 1_500;

/**
 * The fast model's whole instruction. Exported so the voice-router eval runs this exact text.
 */
export const VOICE_ROUTER_ANSWER_PROMPT = `You answer one spoken question for a voice assistant, using only the status map the user message gives. Reply with a single JSON object and nothing else.
If the map plainly states the answer, reply {"kind":"answer","answer":"<one or two short spoken sentences, first person>","cites":["<map sections you used>"],"confidence":<0 to 1>}. Section names are the words after "## " in the map: where, who, capabilities, problem, work, conversation.
If the map does not state the answer, or the user asks you to do, change or check anything, reply {"kind":"handoff"}. Never guess. Handing off is always safe.`;

export function normalizeSpokenText(text: string): string {
  return text
    .normalize("NFKC")
    .toLocaleLowerCase("en")
    .replace(/[^\p{L}\p{N}']+/gu, " ")
    .trim();
}

export type ClassifiedVoiceInput =
  | { readonly kind: "ignored" }
  | { readonly kind: "acoustic_stop"; readonly command: string }
  | { readonly kind: "utterance"; readonly text: string };

/**
 * Classifies finalized live speech before queueing or acknowledging:
 * - Short noise and backchannels are ignored so they never queue or trigger fake receipts.
 * - Explicit acoustic stop/quiet phrases silence speech playback ONLY without cancelling T3 work.
 * - Normal finalized utterances go on to the router.
 */
export function classifyCoordinatorVoiceInput(
  text: string,
  overSpeech: boolean,
): ClassifiedVoiceInput {
  const normalized = normalizeSpokenText(text);
  if (normalized.length < 2) {
    return { kind: "ignored" };
  }
  if (
    BACKCHANNEL_FILLERS.has(normalized) ||
    (overSpeech && OVER_SPEECH_AFFIRMATIONS.has(normalized))
  ) {
    return { kind: "ignored" };
  }
  const stripped = normalized.replace(/^(?:please|hey)\s+|\s+please$/g, "");
  if (ACOUSTIC_STOP_COMMANDS.has(stripped)) {
    return { kind: "acoustic_stop", command: stripped };
  }
  return { kind: "utterance", text: text.trim() };
}

export type VoiceRoute = "drop" | "command" | "answer" | "recall" | "handoff";

export type VoiceCommandTarget =
  | { readonly kind: "active_turn" }
  | {
      readonly kind: "task";
      readonly threadId: string;
      readonly runId: string;
      readonly title: string;
    };

interface DecisionBase {
  readonly confidence: number;
  /** A fixed code, never user words: it is logged. */
  readonly reason: string;
  readonly modelLatencyMs?: number | undefined;
}

export type VoiceRouteDecision =
  | (DecisionBase & { readonly route: "drop" })
  | (DecisionBase & { readonly route: "command"; readonly target: VoiceCommandTarget })
  | (DecisionBase & {
      readonly route: "answer";
      readonly answer: string;
      readonly cites: ReadonlyArray<NowMapSectionName>;
      readonly narrate: false;
    })
  | (DecisionBase & { readonly route: "recall"; readonly answer: string; readonly source: string })
  | (DecisionBase & {
      readonly route: "handoff";
      readonly effort: T3TurnEffort;
      readonly narrate: boolean;
    });

export type HandoffDecision = Extract<VoiceRouteDecision, { readonly route: "handoff" }>;

export type VoiceRuleOutcome =
  | VoiceRouteDecision
  | { readonly route: "answer_candidate"; readonly map: NowMap; readonly handoff: HandoffDecision }
  | { readonly route: "recall_candidate"; readonly handoff: HandoffDecision };

export interface VoiceRouteRuleInput {
  readonly text: string;
  readonly overSpeech?: boolean | undefined;
  readonly nowMs: number;
  readonly isEcho?: ((text: string) => boolean) | undefined;
  readonly hasActiveVoiceTurn: boolean;
  readonly nowMap: NowMap | null;
  /** False when no fast model answered the startup probe. */
  readonly answerEnabled: boolean;
}

export interface AnswerModel {
  complete(request: {
    readonly system: string;
    readonly user: string;
    readonly signal: AbortSignal;
  }): Promise<string>;
}

export interface MemoryRecall {
  recall(
    query: string,
    signal: AbortSignal,
  ): Promise<{ readonly answer: string; readonly source: string } | null>;
}

/** Wiring the local memory store is deferred, so recall questions always hand off for now. */
export const NULL_MEMORY_RECALL: MemoryRecall = { recall: async () => null };

const isQuestion = (normalized: string, raw: string) =>
  raw.trim().endsWith("?") || QUESTION_START_PATTERN.test(stripCourtesy(normalized));

/** Real work gets plan and progress narration; short or conversational turns get only the reply. */
export function handoffFor(text: string, reason = "default"): HandoffDecision {
  const normalized = normalizeSpokenText(text);
  const words = normalizeVoiceWords(text).length;
  const conversational =
    !WORK_VERB_PATTERN.test(normalized) &&
    !NOUN_LIKE_WORK_VERB_PATTERN.test(normalized) &&
    (words <= 6 || isQuestion(normalized, text));
  return {
    route: "handoff",
    confidence: 1,
    reason,
    effort: conversational ? "light" : "heavy",
    narrate: !conversational,
  };
}

function stripCourtesy(normalized: string): string {
  return normalized
    .replace(/^(?:(?:ok|okay|hey|please|superbot|actually|no)\s+)+/, "")
    .replace(/\s+(?:please|now|right now)$/, "");
}

/**
 * True only for wording that plainly changes the work already running. A bare new request, even
 * after "actually", stays a follow-up: queueing it is safe, steering it into the wrong task is not.
 */
function isCorrection(text: string): boolean {
  const normalized = normalizeSpokenText(text);
  const core = normalized.replace(CORRECTION_LEAD_PATTERN, "");
  const lead = normalized.slice(0, normalized.length - core.length);
  if (isQuestion(core, text) || FOLLOW_UP_WORDING_PATTERN.test(core)) return false;
  if (/^i meant\b/.test(core) || CHANGE_CURRENT_PATTERN.test(core)) return true;
  if (CONTRAST_PATTERN.test(lead) && ADJUSTMENT_START_PATTERN.test(core)) return true;
  if (/^instead\b/.test(core)) return true;
  const startsWithAction =
    ADJUSTMENT_START_PATTERN.test(core) ||
    core.search(WORK_VERB_PATTERN) === 0 ||
    core.search(NOUN_LIKE_WORK_VERB_PATTERN) === 0;
  return startsWithAction && /\binstead\b/.test(core);
}

export type IdentityKind = "project" | "thread" | "branch" | "model" | "tasks";

const IDENTITY_PATTERNS: ReadonlyArray<readonly [IdentityKind, RegExp]> = [
  [
    "tasks",
    /^(?:what|which|what's|whats|is|are|any)\b.*\b(?:tasks?|anything|what's|what is)\b.*\b(?:running|active|in progress)\b|^(?:what's|whats|what is) running\b/,
  ],
  ["branch", /^(?:what|which|what's|whats)\b.*\bbranch\b/],
  ["thread", /^(?:what|which|what's|whats)\b.*\bthread\b/],
  ["project", /^(?:what|which|what's|whats)\b.*\b(?:project|repo|repository)\b/],
  ["model", /^(?:what|which|what's|whats)\b.*\bmodel\b/],
];
/** A model question about another task or worker is not about Superbot itself. */
const OTHER_AGENT_PATTERN = /\b(?:task|tasks|worker|workers|agent|agents|reviewer|subagent)\b/;

export function matchIdentityQuestion(core: string): IdentityKind | null {
  for (const [kind, pattern] of IDENTITY_PATTERNS) {
    if (!pattern.test(core)) continue;
    if (kind === "model" && OTHER_AGENT_PATTERN.test(core)) return null;
    return kind;
  }
  return null;
}

const spokenValue = (value: string | null | undefined) => {
  const flat = value?.replace(/\s+/g, " ").trim().slice(0, 120);
  return flat ? flat : null;
};

const listTitles = (titles: ReadonlyArray<string>) =>
  titles.length <= 1 ? (titles[0] ?? "") : `${titles.slice(0, -1).join(", ")} and ${titles.at(-1)}`;

/**
 * Templates an identity answer from structured map fields. Null means the map predates them; a
 * missing value is said plainly rather than guessed.
 */
export function answerIdentity(kind: IdentityKind, map: NowMap): string | null {
  if (kind === "tasks") {
    const titles = map.tasks
      .filter((task) => task.status === "running")
      .map((task) => spokenValue(task.title) ?? "an untitled task");
    if (titles.length === 0) return "Nothing is running right now.";
    if (titles.length === 1) return `One task is running: ${titles[0]}.`;
    return `${titles.length} tasks are running: ${listTitles(titles)}.`;
  }
  if (kind === "model") {
    if (!map.who) return null;
    const model = spokenValue(map.who.superbot.model);
    const provider = spokenValue(map.who.superbot.provider);
    if (!model) return "I don't have the model for this thread.";
    return provider ? `I'm running ${model} on ${provider}.` : `I'm running ${model}.`;
  }
  if (!map.where) return null;
  const value = spokenValue(map.where[kind]);
  if (!value) return `I don't have the ${kind} for this thread.`;
  if (kind === "project") return `I'm in the ${value} project.`;
  if (kind === "thread") return `This is the ${value} thread.`;
  return `I'm on the ${value} branch.`;
}

const IDENTITY_CITES: Readonly<Record<IdentityKind, NowMapSectionName>> = {
  project: "where",
  thread: "where",
  branch: "where",
  model: "who",
  tasks: "work",
};

/** Every decision that needs no model. Candidates still need the fast model or memory. */
export function routeByRules(input: VoiceRouteRuleInput): VoiceRuleOutcome {
  const classified = classifyCoordinatorVoiceInput(input.text, input.overSpeech ?? false);
  if (classified.kind !== "utterance") {
    return { route: "drop", confidence: 1, reason: "noise" };
  }
  if (input.isEcho?.(classified.text)) {
    return { route: "drop", confidence: 0.9, reason: "echo" };
  }
  const normalized = normalizeSpokenText(classified.text);
  const core = stripCourtesy(normalized);

  if (CANCEL_COMMANDS.has(core)) {
    if (input.hasActiveVoiceTurn) {
      return {
        route: "command",
        confidence: 1,
        reason: "cancel_active_turn",
        target: { kind: "active_turn" },
      };
    }
    const running = (input.nowMap?.tasks ?? []).filter(
      (task) => task.runId !== null && task.status === "running",
    );
    const only = running.length === 1 ? running[0] : undefined;
    if (!only || only.runId === null) {
      return handoffFor(
        classified.text,
        running.length === 0 ? "command_no_target" : "command_ambiguous",
      );
    }
    return {
      route: "command",
      confidence: 0.9,
      reason: "cancel_single_task",
      target: { kind: "task", threadId: only.threadId, runId: only.runId, title: only.title },
    };
  }

  const handoff = handoffFor(classified.text);
  if (input.hasActiveVoiceTurn && isCorrection(classified.text)) {
    return { ...handoff, reason: "correction" };
  }
  if (!isQuestion(normalized, classified.text) || WORK_VERB_PATTERN.test(normalized)) {
    return handoff;
  }
  if (RECALL_PATTERN.test(core)) {
    return { route: "recall_candidate", handoff };
  }
  // Identity facts never expire and need no model, so they skip the freshness and model gates.
  const identity = matchIdentityQuestion(core);
  if (identity) {
    if (!input.nowMap) return { ...handoff, reason: "map_missing" };
    const answer = answerIdentity(identity, input.nowMap);
    if (answer) {
      return {
        route: "answer",
        confidence: 1,
        reason: `identity:${identity}`,
        answer,
        cites: [IDENTITY_CITES[identity]],
        narrate: false,
      };
    }
  }
  if (!ANSWER_TOPIC_PATTERN.test(normalized)) {
    return handoff;
  }
  if (!input.answerEnabled) return { ...handoff, reason: "answer_model_unavailable" };
  if (!input.nowMap) return { ...handoff, reason: "map_missing" };
  return { route: "answer_candidate", map: input.nowMap, handoff };
}

const SECTION_NAME_SET = new Set<string>(NOW_MAP_SECTION_NAMES);

/** Checks the model's reply against the map it was given. Anything doubtful hands off. */
export function verifyModelAnswer(
  raw: string,
  map: NowMap,
  nowMs: number,
  handoff: HandoffDecision,
): VoiceRouteDecision {
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  let parsed: unknown;
  try {
    parsed = start >= 0 && end > start ? JSON.parse(raw.slice(start, end + 1)) : undefined;
  } catch {
    parsed = undefined;
  }
  if (typeof parsed !== "object" || parsed === null) {
    return { ...handoff, reason: "model_invalid_json" };
  }
  const reply = parsed as Record<string, unknown>;
  if (reply.kind === "handoff") return { ...handoff, reason: "model_handoff" };
  if (reply.kind !== "answer") return { ...handoff, reason: "model_invalid_json" };
  const answer = typeof reply.answer === "string" ? reply.answer.replace(/\s+/g, " ").trim() : "";
  if (!answer || answer.length > ANSWER_MAX_CHARS) {
    return { ...handoff, reason: "answer_length" };
  }
  const confidence = typeof reply.confidence === "number" ? reply.confidence : Number.NaN;
  if (!(confidence >= ANSWER_MIN_CONFIDENCE && confidence <= 1)) {
    return { ...handoff, reason: "low_confidence" };
  }
  if (!Array.isArray(reply.cites) || reply.cites.length === 0) {
    return { ...handoff, reason: "cite_missing" };
  }
  const cites: NowMapSectionName[] = [];
  for (const cite of reply.cites) {
    const section =
      typeof cite === "string" && SECTION_NAME_SET.has(cite)
        ? map.sections.find((entry) => entry.name === cite)
        : undefined;
    if (!section) return { ...handoff, reason: "cite_missing" };
    if (nowMs - section.asOf > SECTION_MAX_AGE_MS[section.name]) {
      return { ...handoff, reason: "cite_stale" };
    }
    cites.push(section.name);
  }
  return { route: "answer", confidence, reason: "map_answer", answer, cites, narrate: false };
}

const untilAborted = (signal: AbortSignal) =>
  new Promise<never>((_, reject) => {
    if (signal.aborted) reject(signal.reason);
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
  });

export function renderAnswerRequest(text: string, map: NowMap): string {
  return `Status map:\n${map.text}\n\nQuestion: ${text}`;
}

export interface ResolveCandidateInput {
  readonly text: string;
  readonly outcome: Exclude<VoiceRuleOutcome, VoiceRouteDecision>;
  readonly model: AnswerModel | null;
  readonly memory: MemoryRecall;
  readonly signal: AbortSignal;
  readonly now: () => number;
  readonly monotonicNow?: (() => number) | undefined;
  readonly timeoutMs?: number | undefined;
}

/** Asks the fast model or memory. A timeout, error or doubtful reply hands off. */
export async function resolveCandidate(input: ResolveCandidateInput): Promise<VoiceRouteDecision> {
  const { outcome } = input;
  const monotonicNow = input.monotonicNow ?? (() => performance.now());
  const deadline = AbortSignal.any([
    input.signal,
    AbortSignal.timeout(input.timeoutMs ?? ROUTER_MODEL_TIMEOUT_MS),
  ]);
  const startedAt = monotonicNow();
  const elapsed = () => Math.max(0, Math.round(monotonicNow() - startedAt));
  if (outcome.route === "recall_candidate") {
    try {
      const found = await Promise.race([
        input.memory.recall(input.text, deadline),
        untilAborted(deadline),
      ]);
      if (!found || !found.answer.trim()) {
        return { ...outcome.handoff, reason: "recall_unavailable" };
      }
      return {
        route: "recall",
        confidence: 0.8,
        reason: "memory_recall",
        answer: found.answer.trim().slice(0, ANSWER_MAX_CHARS),
        source: found.source,
      };
    } catch {
      return { ...outcome.handoff, reason: "recall_error" };
    }
  }
  if (!input.model) return { ...outcome.handoff, reason: "answer_model_unavailable" };
  let raw: string;
  try {
    raw = await Promise.race([
      input.model.complete({
        system: VOICE_ROUTER_ANSWER_PROMPT,
        user: renderAnswerRequest(input.text, outcome.map),
        signal: deadline,
      }),
      untilAborted(deadline),
    ]);
  } catch {
    const reason = input.signal.aborted
      ? "cancelled"
      : deadline.aborted
        ? "model_timeout"
        : "model_error";
    return { ...outcome.handoff, reason, modelLatencyMs: elapsed() };
  }
  const modelLatencyMs = elapsed();
  return { ...verifyModelAnswer(raw, outcome.map, input.now(), outcome.handoff), modelLatencyMs };
}

/** The whole router in one call, for evals and tests. The coordinator runs the two stages itself. */
export async function routeUtterance(
  input: VoiceRouteRuleInput & {
    readonly model: AnswerModel | null;
    readonly memory?: MemoryRecall | undefined;
    readonly signal?: AbortSignal | undefined;
    readonly now?: (() => number) | undefined;
    readonly timeoutMs?: number | undefined;
  },
): Promise<VoiceRouteDecision> {
  const outcome = routeByRules(input);
  if (outcome.route !== "answer_candidate" && outcome.route !== "recall_candidate") {
    return outcome;
  }
  return resolveCandidate({
    text: input.text.trim(),
    outcome,
    model: input.model,
    memory: input.memory ?? NULL_MEMORY_RECALL,
    signal: input.signal ?? new AbortController().signal,
    now: input.now ?? (() => input.nowMs),
    timeoutMs: input.timeoutMs,
  });
}
