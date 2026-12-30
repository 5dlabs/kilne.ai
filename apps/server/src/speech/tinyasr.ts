// @effect-diagnostics nodeBuiltinImport:off - model files are read and gunzipped at the engine boundary, outside the Effect runtime.
/**
 * Drives the TinyASR (Telegram, Apache-2.0) wasm engine's C ABI with the same loaded-model shape
 * as `loadNativeSpeechModel`. Inputs are copied in via `tinyasr_alloc`; session calls return
 * NUL-terminated JSON owned by the engine until its next call; one language per session.
 */
import * as NodeFSP from "node:fs/promises";
import * as NodeZlib from "node:zlib";
import type { SpeechStreamText } from "@t3tools/contracts";

/** `tinyasr_version()` documented by the header this adapter was written against. */
export const TINYASR_API_VERSION = 10;
/** TinyASR consumes mono float32 PCM at 16 kHz, matching Kiln's speech pipeline. */
const TINYASR_SAMPLE_RATE = 16_000;
const ERROR_BUFFER_BYTES = 512;
/** Recorded-audio pushes are sliced like upstream's file worker (5 s). */
const FILE_PUSH_SAMPLES = 5 * TINYASR_SAMPLE_RATE;
/** Greedy decoding, as upstream's demo uses. */
const BEAM = 1;

type Pointer = number;

/**
 * The server compiles without DOM libs, so the WebAssembly globals Node provides are typed here
 * with only the members this adapter uses.
 */
export type TinyAsrMemory = { readonly buffer: ArrayBuffer; grow(pages: number): number };
type WebAssemblyApi = {
  readonly Memory: new (descriptor: { initial: number; maximum?: number }) => TinyAsrMemory;
  readonly instantiate: (
    bytes: Uint8Array,
    imports: Record<string, Record<string, unknown>>,
  ) => Promise<{ readonly instance: { readonly exports: Record<string, unknown> } }>;
};
export const webAssembly = (globalThis as unknown as { WebAssembly: WebAssemblyApi }).WebAssembly;

/** Subset of `tinyasr.wasm` exports used by Kiln. Pointers and `size_t` are wasm32 integers. */
export type TinyAsrExports = {
  readonly memory: TinyAsrMemory;
  readonly tinyasr_version: () => number;
  readonly tinyasr_alloc: (bytes: number) => Pointer;
  readonly tinyasr_dealloc: (pointer: Pointer, bytes: number) => void;
  readonly tinyasr_load: (
    asr: Pointer,
    asrLength: number,
    vad: Pointer,
    vadLength: number,
    error: Pointer,
    errorLength: number,
  ) => Pointer;
  readonly tinyasr_free: (models: Pointer) => void;
  readonly tinyasr_lang_count: (models: Pointer) => number;
  readonly tinyasr_lang: (models: Pointer, index: number) => Pointer;
  readonly tinyasr_clock: () => Pointer;
  readonly tinyasr_session_new: (
    models: Pointer,
    language: Pointer,
    clock: Pointer,
    beam: number,
    lowCpu: number,
    error: Pointer,
    errorLength: number,
  ) => Pointer;
  readonly tinyasr_session_push: (session: Pointer, pcm: Pointer, samples: number) => Pointer;
  readonly tinyasr_session_finish: (session: Pointer) => Pointer;
  readonly tinyasr_session_free: (session: Pointer) => void;
};

const REQUIRED_EXPORTS = [
  "tinyasr_version",
  "tinyasr_alloc",
  "tinyasr_dealloc",
  "tinyasr_load",
  "tinyasr_free",
  "tinyasr_lang_count",
  "tinyasr_lang",
  "tinyasr_clock",
  "tinyasr_session_new",
  "tinyasr_session_push",
  "tinyasr_session_finish",
  "tinyasr_session_free",
] as const;

export type TinyAsrWord = {
  readonly text: string;
  readonly start?: number;
  readonly end?: number;
  /** True when no space precedes this word. */
  readonly join?: boolean;
};

export type TinyAsrEvent =
  | { readonly type: "commit"; readonly words: readonly TinyAsrWord[] }
  | { readonly type: "replace"; readonly words: readonly TinyAsrWord[] }
  | {
      readonly type: "partial";
      readonly open?: readonly TinyAsrWord[];
      readonly tail?: readonly TinyAsrWord[];
    }
  | { readonly type: "eou"; readonly at?: number; readonly p?: number };

const isWord = (value: unknown): value is TinyAsrWord =>
  typeof value === "object" &&
  value !== null &&
  typeof (value as { text?: unknown }).text === "string";

const words = (value: unknown): readonly TinyAsrWord[] => {
  if (value === undefined) return [];
  if (!Array.isArray(value) || !value.every(isWord)) throw new Error("Invalid TinyASR word list.");
  return value;
};

/** Parses a session event array; unknown event types are ignored for forward compatibility. */
export function parseTinyAsrEvents(json: string): readonly TinyAsrEvent[] {
  const parsed: unknown = JSON.parse(json);
  if (!Array.isArray(parsed)) throw new Error("Invalid TinyASR event list.");
  const events: TinyAsrEvent[] = [];
  for (const event of parsed) {
    if (typeof event !== "object" || event === null) throw new Error("Invalid TinyASR event.");
    const { type } = event as { type?: unknown };
    if (type === "commit" || type === "replace")
      events.push({ type, words: words((event as { words?: unknown }).words) });
    else if (type === "partial")
      events.push({
        type,
        open: words((event as { open?: unknown }).open),
        tail: words((event as { tail?: unknown }).tail),
      });
    else if (type === "eou") events.push(event as TinyAsrEvent);
  }
  return events;
}

const joinWords = (list: readonly TinyAsrWord[], leading: boolean) => {
  let text = "";
  for (const [index, word] of list.entries())
    text += (index > 0 || leading) && !word.join ? ` ${word.text}` : word.text;
  return text;
};

/** Folds TinyASR events into Kiln's committed/tentative preview text. */
export function createTinyAsrTranscript() {
  let committed: TinyAsrWord[] = [];
  let partial: readonly TinyAsrWord[] = [];
  const text = (): SpeechStreamText => {
    const committedText = joinWords(committed, false);
    return {
      committed: committedText,
      tentative: joinWords(partial, committedText.length > 0),
    };
  };
  return {
    /** Applies events and reports whether the visible text changed. */
    apply(events: readonly TinyAsrEvent[]): boolean {
      const before = text();
      for (const event of events) {
        if (event.type === "commit") {
          committed.push(...event.words);
          partial = [];
        } else if (event.type === "replace") {
          committed = [...event.words];
          partial = [];
        } else if (event.type === "partial") {
          partial = [...(event.open ?? []), ...(event.tail ?? [])];
        }
      }
      const after = text();
      return after.committed !== before.committed || after.tentative !== before.tentative;
    },
    text,
    full: () => {
      const current = text();
      return `${current.committed}${current.tentative}`.trim();
    },
  };
}

const GZIP_MAGIC = [0x1f, 0x8b] as const;

/** Upstream publishes `.tzf.gz` and `.onnx.gz`; `tinyasr_load` needs the raw bytes. */
export function gunzipIfNeeded(bytes: Uint8Array): Uint8Array {
  return bytes[0] === GZIP_MAGIC[0] && bytes[1] === GZIP_MAGIC[1]
    ? new Uint8Array(NodeZlib.gunzipSync(bytes))
    : bytes;
}

/** Instantiates the single-threaded upstream build, whose only import is `env.now` (seconds). */
export async function instantiateTinyAsr(wasm: Uint8Array): Promise<TinyAsrExports> {
  const { instance } = await webAssembly.instantiate(wasm, {
    env: { now: () => performance.now() / 1000 },
  });
  return assertTinyAsrExports(instance.exports);
}

export function assertTinyAsrExports(exports: Record<string, unknown>): TinyAsrExports {
  if (!(exports.memory instanceof webAssembly.Memory))
    throw new Error("TinyASR module does not export its memory.");
  const missing = REQUIRED_EXPORTS.filter((name) => typeof exports[name] !== "function");
  if (missing.length) throw new Error(`TinyASR module is missing exports: ${missing.join(", ")}.`);
  return exports as unknown as TinyAsrExports;
}

type TinyAsrOptions = {
  readonly language?: string;
};

/** Creates a loaded TinyASR model with the same surface as `loadNativeSpeechModel`. */
export function createTinyAsrModel(
  exports: TinyAsrExports,
  asrBytes: Uint8Array,
  vadBytes: Uint8Array,
) {
  const x = exports;
  const version = x.tinyasr_version();
  if (version !== TINYASR_API_VERSION)
    throw new Error(
      `Unsupported TinyASR engine version ${version}; expected ${TINYASR_API_VERSION}.`,
    );

  // Memory can grow during any call, so views are always re-created from the current buffer.
  const bytesAt = (pointer: Pointer, length: number) =>
    new Uint8Array(x.memory.buffer, pointer, length);
  const decoder = new TextDecoder();
  const readString = (pointer: Pointer): string => {
    const memory = new Uint8Array(x.memory.buffer);
    let end = pointer;
    while (end < memory.length && memory[end] !== 0) end++;
    return decoder.decode(memory.subarray(pointer, end));
  };
  const withBytes = <T>(bytes: Uint8Array, use: (pointer: Pointer, length: number) => T): T => {
    const length = Math.max(bytes.length, 1);
    const pointer = x.tinyasr_alloc(length);
    if (!pointer) throw new Error("TinyASR could not allocate memory.");
    try {
      bytesAt(pointer, bytes.length).set(bytes);
      return use(pointer, bytes.length);
    } finally {
      x.tinyasr_dealloc(pointer, length);
    }
  };
  const withString = <T>(value: string, use: (pointer: Pointer) => T): T => {
    const encoded = new TextEncoder().encode(value);
    const terminated = new Uint8Array(encoded.length + 1);
    terminated.set(encoded);
    return withBytes(terminated, (pointer) => use(pointer));
  };
  const withPcm = <T>(pcm: Float32Array, use: (pointer: Pointer) => T): T =>
    withBytes(new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength), (pointer) =>
      use(pointer),
    );
  const withError = <T>(use: (pointer: Pointer, length: number) => T, fallback: string): T => {
    const pointer = x.tinyasr_alloc(ERROR_BUFFER_BYTES);
    if (!pointer) throw new Error("TinyASR could not allocate memory.");
    try {
      bytesAt(pointer, 1)[0] = 0;
      const result = use(pointer, ERROR_BUFFER_BYTES);
      if (!result) throw new Error(readString(pointer) || fallback);
      return result;
    } finally {
      x.tinyasr_dealloc(pointer, ERROR_BUFFER_BYTES);
    }
  };

  const asr = gunzipIfNeeded(asrBytes);
  const vad = gunzipIfNeeded(vadBytes);
  const models = withBytes(asr, (asrPointer, asrLength) =>
    withBytes(vad, (vadPointer, vadLength) =>
      withError(
        (error, errorLength) =>
          x.tinyasr_load(asrPointer, asrLength, vadPointer, vadLength, error, errorLength),
        "TinyASR could not load the model.",
      ),
    ),
  );
  const languages = Array.from({ length: x.tinyasr_lang_count(models) }, (_, index) =>
    readString(x.tinyasr_lang(models, index)),
  ).filter(Boolean);
  const clock = x.tinyasr_clock();

  let disposed = false;
  let session: Pointer = 0;
  let transcript = createTinyAsrTranscript();
  let revision = 0;

  const assertOpen = () => {
    if (disposed) throw new Error("TinyASR model was disposed.");
  };
  /** A session needs one exact language; "auto" (no hint) uses the pack's first language. */
  const resolveLanguage = (requested: string | undefined) => {
    const language = requested ?? languages[0];
    if (!language) throw new Error("TinyASR model reports no languages.");
    return language;
  };
  const openSession = (options: TinyAsrOptions): Pointer => {
    assertOpen();
    return withString(resolveLanguage(options.language), (language) =>
      withError(
        (error, errorLength) =>
          x.tinyasr_session_new(models, language, clock, BEAM, 0, error, errorLength),
        "TinyASR could not start a session.",
      ),
    );
  };
  const closeSession = () => {
    if (session) x.tinyasr_session_free(session);
    session = 0;
  };
  const events = (pointer: Pointer) => (pointer ? parseTinyAsrEvents(readString(pointer)) : []);
  const requireSession = () => {
    assertOpen();
    if (!session) throw new Error("TinyASR stream has not begun.");
    return session;
  };

  return {
    /** The single-threaded wasm build runs on the CPU, so SpeechService never retries it on CPU. */
    backend: "CPU",
    engine: "tinyasr" as const,
    /** TinyASR applies its own Silero VAD; Kiln's external VAD is not loaded for it. */
    internalVad: true as const,
    languages,
    supportsStreaming: true,
    supportsLongForm: true,
    supportsTranslation: false,
    supportsVocabulary: false,
    /** `filterSilence` and `vadPath` are accepted for interface parity and ignored (see internalVad). */
    begin: async (options: TinyAsrOptions, _filterSilence?: boolean, _vadPath?: string) => {
      closeSession();
      transcript = createTinyAsrTranscript();
      revision = 0;
      session = openSession(options);
    },
    feed: async (pcm: Float32Array) => {
      const active = requireSession();
      const changed = transcript.apply(
        events(withPcm(pcm, (pointer) => x.tinyasr_session_push(active, pointer, pcm.length))),
      );
      return { revision: ++revision, text: changed ? transcript.text() : null };
    },
    finish: async () => {
      const active = requireSession();
      try {
        transcript.apply(events(x.tinyasr_session_finish(active)));
        return transcript.full();
      } finally {
        closeSession();
      }
    },
    reset: async () => {
      assertOpen();
      closeSession();
      transcript = createTinyAsrTranscript();
    },
    transcribe: async (
      pcm: Float32Array,
      options: TinyAsrOptions,
      _filterSilence?: boolean,
      _vadPath?: string,
    ) => {
      const recording = openSession(options);
      const result = createTinyAsrTranscript();
      try {
        for (let offset = 0; offset < pcm.length; offset += FILE_PUSH_SAMPLES) {
          const chunk = pcm.subarray(offset, offset + FILE_PUSH_SAMPLES);
          result.apply(
            events(
              withPcm(chunk, (pointer) => x.tinyasr_session_push(recording, pointer, chunk.length)),
            ),
          );
        }
        result.apply(events(x.tinyasr_session_finish(recording)));
        return { text: result.full() };
      } finally {
        x.tinyasr_session_free(recording);
      }
    },
    dispose: async () => {
      if (disposed) return;
      closeSession();
      disposed = true;
      x.tinyasr_free(models);
    },
  };
}

export type TinyAsrModel = ReturnType<typeof createTinyAsrModel>;

/** Loads the engine and a language pack from verified files on disk; `.gz` files are accepted. */
export async function loadTinyAsrModelFiles(paths: {
  readonly wasmPath: string;
  readonly modelPath: string;
  readonly vadPath: string;
}): Promise<TinyAsrModel> {
  const [wasm, asr, vad] = await Promise.all([
    NodeFSP.readFile(paths.wasmPath),
    NodeFSP.readFile(paths.modelPath),
    NodeFSP.readFile(paths.vadPath),
  ]);
  const exports = await instantiateTinyAsr(gunzipIfNeeded(wasm));
  return createTinyAsrModel(exports, asr, vad);
}
