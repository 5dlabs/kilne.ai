/** How long after Superbot finishes saying something a matching transcript still counts as echo. */
const VOICE_ECHO_WINDOW_MS = 15_000;
const MIN_ECHO_WORDS = 3;
const BIGRAM_CONTAINMENT_THRESHOLD = 0.6;
const MAX_REMEMBERED_UTTERANCES = 16;

export function normalizeVoiceWords(text: string): ReadonlyArray<string> {
  return text
    .normalize("NFKC")
    .toLocaleLowerCase("en")
    .replace(/[’‘]/g, "'")
    .replace(/[^\p{L}\p{N}']+/gu, " ")
    .trim()
    .split(" ")
    .filter((word) => word.length > 0);
}

const bigrams = (words: ReadonlyArray<string>): ReadonlyArray<string> =>
  words.slice(1).map((word, index) => `${words[index]} ${word}`);

/**
 * True when `heard` is mostly made of word pairs Superbot itself said. Bigrams tolerate the
 * transcriber dropping or swapping a word while still rejecting a user who reuses a few words.
 */
export function isLikelyEchoOf(heard: string, spoken: string): boolean {
  const heardWords = normalizeVoiceWords(heard);
  if (heardWords.length < MIN_ECHO_WORDS) return false;
  const spokenPairs = new Set(bigrams(normalizeVoiceWords(spoken)));
  if (spokenPairs.size === 0) return false;
  const heardPairs = bigrams(heardWords);
  const contained = heardPairs.filter((pair) => spokenPairs.has(pair)).length;
  return contained / heardPairs.length >= BIGRAM_CONTAINMENT_THRESHOLD;
}

/** What Superbot said recently, so a finalized transcript of its own voice can be dropped. */
export class RecentSpeech {
  private readonly entries: Array<{ readonly text: string; readonly atMs: number }> = [];

  private readonly now: () => number;
  private readonly windowMs: number;

  // oxlint-disable-next-line effecttsgo/global-date -- Default wall-clock fallback for plain-Node callers; Effect callers can inject Clock.
  constructor(now: () => number = () => Date.now(), windowMs: number = VOICE_ECHO_WINDOW_MS) {
    this.now = now;
    this.windowMs = windowMs;
  }

  /** Call when text is spoken (or finishes playing): the window runs from this moment. */
  note(text: string): void {
    if (normalizeVoiceWords(text).length === 0) return;
    this.entries.push({ text, atMs: this.now() });
    if (this.entries.length > MAX_REMEMBERED_UTTERANCES) this.entries.shift();
  }

  isEcho(heard: string): boolean {
    const cutoff = this.now() - this.windowMs;
    while (this.entries.length > 0 && this.entries[0]!.atMs < cutoff) this.entries.shift();
    return this.entries.some((entry) => isLikelyEchoOf(heard, entry.text));
  }
}
