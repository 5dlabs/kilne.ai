/**
 * Semantic end-of-turn for finalized speech fragments. STT providers finalize on short pauses,
 * so a fragment like "so that's something that needs to be" is held and merged with what follows.
 */

export type EndOfTurnCompleteness = "complete" | "short_command" | "incomplete" | "uncertain";

export interface EndOfTurnPolicy {
  readonly completeHoldMs: number;
  readonly shortCommandHoldMs: number;
  readonly incompleteHoldMs: number;
  readonly uncertainHoldMs: number;
  readonly shortCommandMaxWords: number;
  /** Ceiling from the first buffered fragment to dispatch, so a dangling "and" still lands. */
  readonly maxTotalHoldMs: number;
}

export const DEFAULT_END_OF_TURN_POLICY: EndOfTurnPolicy = {
  completeHoldMs: 600,
  shortCommandHoldMs: 250,
  incompleteHoldMs: 2_500,
  uncertainHoldMs: 1_200,
  shortCommandMaxWords: 6,
  maxTotalHoldMs: 10_000,
};

const INCOMPLETE_TAIL_PHRASES = [
  "needs to be",
  "need to be",
  "has to be",
  "have to",
  "going to",
  "want to",
  "kind of",
  "sort of",
  "you know",
  "i mean",
  "such as",
  "as well as",
].map((phrase) => phrase.split(" "));

// Words that cannot end a finished thought, even when STT punctuates them.
const DANGLING_TAIL_WORDS = new Set([
  "and",
  "but",
  "or",
  "nor",
  "because",
  "cause",
  "although",
  "unless",
  "whereas",
  "if",
  "than",
  "like",
  "um",
  "uh",
  "uhm",
  "umm",
  "er",
  "erm",
  "the",
  "a",
  "an",
  "my",
  "your",
  "our",
  "their",
  "its",
  "every",
  "to",
  "of",
  "for",
  "with",
  "from",
  "into",
  "onto",
  "as",
  "between",
  "without",
  "it's",
  "i'm",
  "we're",
  "there's",
  "that's",
  "gonna",
  "wanna",
  "gotta",
]);

// Words that can close a short answer ("yes we can.", "I think so.") but signal more is coming
// when STT has not punctuated them.
const OPEN_TAIL_WORDS = new Set([
  "so",
  "then",
  "since",
  "though",
  "while",
  "basically",
  "actually",
  "ah",
  "hmm",
  "in",
  "on",
  "at",
  "about",
  "by",
  "over",
  "under",
  "through",
  "that",
  "which",
  "who",
  "whom",
  "whose",
  "where",
  "when",
  "what",
  "how",
  "why",
  "is",
  "are",
  "be",
  "was",
  "were",
  "been",
  "being",
  "am",
  "do",
  "does",
  "did",
  "have",
  "has",
  "had",
  "can",
  "could",
  "will",
  "would",
  "should",
  "shall",
  "may",
  "might",
  "must",
  "need",
  "needs",
  "want",
  "wants",
  "i",
  "we",
]);

const STOP_COMMANDS = new Set([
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

function spokenWords(text: string): string[] {
  return text
    .normalize("NFKC")
    .toLocaleLowerCase("en")
    .replace(/[’‘]/g, "'")
    .replace(/[^\p{L}\p{N}']+/gu, " ")
    .trim()
    .split(" ")
    .filter(Boolean);
}

function isVoiceStopCommand(text: string): boolean {
  const normalized = spokenWords(text)
    .join(" ")
    .replace(/^(?:please|hey)\s+|\s+please$/g, "");
  return STOP_COMMANDS.has(normalized);
}

function hasIncompleteTail(words: ReadonlyArray<string>, punctuated: boolean): boolean {
  const last = words.at(-1);
  if (last === undefined) return false;
  if (DANGLING_TAIL_WORDS.has(last) || (!punctuated && OPEN_TAIL_WORDS.has(last))) return true;
  return INCOMPLETE_TAIL_PHRASES.some(
    (phrase) =>
      phrase.length <= words.length &&
      phrase.every((word, index) => words[words.length - phrase.length + index] === word),
  );
}

export function endOfTurnHoldMs(
  text: string,
  policy: EndOfTurnPolicy = DEFAULT_END_OF_TURN_POLICY,
): { readonly completeness: EndOfTurnCompleteness; readonly holdMs: number } {
  const trimmed = text.trim();
  const words = spokenWords(trimmed);
  const incomplete = (): { completeness: "incomplete"; holdMs: number } => ({
    completeness: "incomplete",
    holdMs: policy.incompleteHoldMs,
  });
  if (/(?:,|\.\.\.|…|[-–—])$/.test(trimmed)) return incomplete();
  const terminal = /[.?!]$/.test(trimmed);
  // Questions legitimately end on prepositions ("what's it for?").
  if (!trimmed.endsWith("?") && hasIncompleteTail(words, terminal)) return incomplete();
  if (!terminal) return { completeness: "uncertain", holdMs: policy.uncertainHoldMs };
  if (words.length <= policy.shortCommandMaxWords) {
    return { completeness: "short_command", holdMs: policy.shortCommandHoldMs };
  }
  return { completeness: "complete", holdMs: policy.completeHoldMs };
}

export interface EndOfTurnScheduler {
  readonly setTimeout: (callback: () => void, ms: number) => unknown;
  readonly clearTimeout: (handle: unknown) => void;
}

export const realEndOfTurnScheduler: EndOfTurnScheduler = {
  // oxlint-disable-next-line effecttsgo/global-timers -- Plain-callback voice runtime; tests inject a scheduler.
  setTimeout: (callback, ms) => globalThis.setTimeout(callback, ms),
  clearTimeout: (handle) => globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>),
};

export interface AssembledUtterance {
  readonly turnId: string;
  readonly text: string;
  readonly overSpeech: boolean;
  readonly fragmentCount: number;
  readonly reason: string;
}

export interface UtteranceFragment {
  readonly turnId: string;
  readonly text: string;
  readonly overSpeech?: boolean;
}

export interface UtteranceAssemblerOptions {
  readonly dispatch: (utterance: AssembledUtterance) => void;
  readonly policy?: EndOfTurnPolicy;
  readonly scheduler?: EndOfTurnScheduler;
  readonly now?: () => number;
  /** True while a fragment is held waiting for the user to finish their thought. */
  readonly onPendingChange?: (pending: boolean) => void;
}

interface PendingUtterance {
  readonly turnId: string;
  readonly firstAt: number;
  readonly fragments: string[];
  overSpeech: boolean;
}

export class UtteranceAssembler {
  private readonly dispatch: (utterance: AssembledUtterance) => void;
  private readonly policy: EndOfTurnPolicy;
  private readonly scheduler: EndOfTurnScheduler;
  private readonly now: () => number;
  private readonly onPendingChange: ((pending: boolean) => void) | undefined;
  private pending: PendingUtterance | null = null;
  private timer: unknown = undefined;

  constructor(options: UtteranceAssemblerOptions) {
    this.dispatch = options.dispatch;
    this.policy = options.policy ?? DEFAULT_END_OF_TURN_POLICY;
    this.scheduler = options.scheduler ?? realEndOfTurnScheduler;
    this.now = options.now ?? Date.now;
    this.onPendingChange = options.onPendingChange;
  }

  get hasPending(): boolean {
    return this.pending !== null;
  }

  pushFinal(fragment: UtteranceFragment): void {
    const text = fragment.text.trim();
    if (!text) return;
    const overSpeech = fragment.overSpeech ?? false;
    if (isVoiceStopCommand(text)) {
      this.dispatch({
        turnId: fragment.turnId,
        text,
        overSpeech,
        fragmentCount: 1,
        reason: "stop_command",
      });
      return;
    }
    if (this.pending) {
      this.pending.fragments.push(text);
      this.pending.overSpeech ||= overSpeech;
    } else {
      this.pending = {
        turnId: fragment.turnId,
        firstAt: this.now(),
        fragments: [text],
        overSpeech,
      };
      this.onPendingChange?.(true);
    }
    const { holdMs } = endOfTurnHoldMs(this.pending.fragments.join(" "), this.policy);
    this.arm(Math.min(holdMs, this.remainingCapMs()), "hold_elapsed");
  }

  /** The user is speaking again: wait for their next final instead of committing the held text. */
  noteSpeechActivity(): void {
    if (!this.pending) return;
    this.arm(this.remainingCapMs(), "max_hold");
  }

  /** Speech stopped without a final yet (noise, or a final still in flight): wait a bounded while. */
  noteSpeechEnded(): void {
    if (!this.pending) return;
    this.arm(Math.min(this.policy.incompleteHoldMs, this.remainingCapMs()), "speech_ended");
  }

  flush(reason: string): void {
    this.clearTimer();
    const pending = this.pending;
    if (!pending) return;
    this.pending = null;
    this.onPendingChange?.(false);
    this.dispatch({
      turnId: pending.turnId,
      text: pending.fragments.join(" "),
      overSpeech: pending.overSpeech,
      fragmentCount: pending.fragments.length,
      reason,
    });
  }

  discard(): void {
    this.clearTimer();
    if (!this.pending) return;
    this.pending = null;
    this.onPendingChange?.(false);
  }

  private remainingCapMs(): number {
    return this.pending
      ? Math.max(0, this.pending.firstAt + this.policy.maxTotalHoldMs - this.now())
      : 0;
  }

  private arm(delayMs: number, reason: string): void {
    this.clearTimer();
    this.timer = this.scheduler.setTimeout(() => {
      this.timer = undefined;
      this.flush(reason);
    }, delayMs);
  }

  private clearTimer(): void {
    if (this.timer === undefined) return;
    this.scheduler.clearTimeout(this.timer);
    this.timer = undefined;
  }
}
