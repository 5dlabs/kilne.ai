// @effect-diagnostics nodeBuiltinImport:off - builds gzip fixtures and a synthetic TinyASR ABI.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeZlib from "node:zlib";
import { describe, expect, it } from "vite-plus/test";

import {
  TINYASR_API_VERSION,
  assertTinyAsrExports,
  createTinyAsrModel,
  createTinyAsrTranscript,
  gunzipIfNeeded,
  instantiateTinyAsr,
  loadTinyAsrModelFiles,
  parseTinyAsrEvents,
  type TinyAsrExports,
  webAssembly,
} from "./tinyasr.ts";

const encoder = new TextEncoder();
const decoder = new TextDecoder();

type FakeOptions = {
  readonly version?: number;
  readonly languages?: readonly string[];
  readonly loadError?: string;
  /** Events returned by each push, given the samples pushed so far in that session. */
  readonly onPush?: (samples: readonly number[], language: string) => unknown[];
  readonly onFinish?: (samples: readonly number[], language: string) => unknown[];
};

/**
 * A JavaScript stand-in for `tinyasr.wasm` that follows the documented C ABI over real wasm
 * memory: inputs are read from caller allocations, results are NUL-terminated JSON owned by the
 * engine, and errors are written into the caller's buffer.
 */
function fakeTinyAsr(options: FakeOptions = {}) {
  const memory = new webAssembly.Memory({ initial: 1, maximum: 64 });
  const live = new Map<number, number>();
  let next = 16;
  const view = () => new Uint8Array(memory.buffer);
  const alloc = (bytes: number) => {
    const pointer = next;
    next = Math.ceil((next + bytes) / 16) * 16 + 16;
    const needed = next - memory.buffer.byteLength;
    if (needed > 0) memory.grow(Math.ceil(needed / 65_536));
    live.set(pointer, bytes);
    return pointer;
  };
  const engineString = (value: string) => {
    const bytes = encoder.encode(`${value}\0`);
    const pointer = alloc(bytes.length);
    live.delete(pointer); // Engine-owned, never freed by the caller.
    view().set(bytes, pointer);
    return pointer;
  };
  const readString = (pointer: number) => {
    const bytes = view();
    let end = pointer;
    while (bytes[end] !== 0) end++;
    return decoder.decode(bytes.subarray(pointer, end));
  };
  const writeError = (pointer: number, length: number, message: string) => {
    view().set(encoder.encode(message).subarray(0, length - 1), pointer);
    view()[pointer + Math.min(message.length, length - 1)] = 0;
  };
  const languages = options.languages ?? ["en", "ru", "uk"];
  const languagePointers = languages.map(engineString);
  const sessions = new Map<number, { language: string; samples: number[] }>();
  const loaded = { asr: "", vad: "" };
  let nextSession = 1000;
  const calls = { freedModels: 0, freedSessions: [] as number[], badDealloc: 0 };

  const exports: TinyAsrExports = {
    memory,
    tinyasr_version: () => options.version ?? TINYASR_API_VERSION,
    tinyasr_alloc: alloc,
    tinyasr_dealloc: (pointer, bytes) => {
      if (live.get(pointer) !== bytes) calls.badDealloc++;
      live.delete(pointer);
    },
    tinyasr_load: (asr, asrLength, vad, vadLength, error, errorLength) => {
      if (options.loadError) {
        writeError(error, errorLength, options.loadError);
        return 0;
      }
      loaded.asr = decoder.decode(view().slice(asr, asr + asrLength));
      loaded.vad = decoder.decode(view().slice(vad, vad + vadLength));
      return 7;
    },
    tinyasr_free: () => {
      calls.freedModels++;
    },
    tinyasr_lang_count: () => languages.length,
    tinyasr_lang: (_models, index) => languagePointers[index] ?? 0,
    tinyasr_clock: () => 3,
    tinyasr_session_new: (_models, language, clock, beam, lowCpu, error, errorLength) => {
      const code = readString(language);
      if (clock !== 3 || beam !== 1 || lowCpu !== 0) throw new Error("Unexpected session args.");
      if (!languages.some((entry) => entry.toLowerCase() === code.toLowerCase())) {
        writeError(error, errorLength, `unknown language: ${code}`);
        return 0;
      }
      const id = nextSession++;
      sessions.set(id, { language: code, samples: [] });
      return id;
    },
    tinyasr_session_push: (session, pcm, samples) => {
      const state = sessions.get(session)!;
      state.samples.push(...new Float32Array(memory.buffer.slice(pcm, pcm + samples * 4)));
      return engineString(JSON.stringify(options.onPush?.(state.samples, state.language) ?? []));
    },
    tinyasr_session_finish: (session) => {
      const state = sessions.get(session)!;
      return engineString(JSON.stringify(options.onFinish?.(state.samples, state.language) ?? []));
    },
    tinyasr_session_free: (session) => {
      sessions.delete(session);
      calls.freedSessions.push(session);
    },
  };
  return { exports, live, loaded, sessions, calls };
}

const word = (text: string, extra: object = {}) => ({ text, start: 0, end: 0.1, ...extra });
const raw = (value: string) => encoder.encode(value);

describe("parseTinyAsrEvents", () => {
  it("parses commit, partial, replace and end-of-utterance events", () => {
    expect(
      parseTinyAsrEvents(
        JSON.stringify([
          { type: "commit", words: [word("Hello")] },
          { type: "partial", open: [word("wor")], tail: [word("ld")] },
          { type: "eou", at: 3.1, p: 0.93 },
          { type: "replace", words: [word("Hi.")] },
          { type: "future-event" },
        ]),
      ).map((event) => event.type),
    ).toEqual(["commit", "partial", "eou", "replace"]);
  });

  it("rejects malformed payloads", () => {
    expect(() => parseTinyAsrEvents("{}")).toThrow("event list");
    expect(() => parseTinyAsrEvents('[{"type":"commit","words":[{"start":1}]}]')).toThrow("word");
  });
});

describe("createTinyAsrTranscript", () => {
  it("splits committed and tentative text and honors joined words", () => {
    const transcript = createTinyAsrTranscript();
    expect(
      transcript.apply([
        { type: "commit", words: [word("Hello"), word(",", { join: true })] },
        { type: "partial", open: [word("wor")], tail: [] },
      ]),
    ).toBe(true);
    expect(transcript.text()).toEqual({ committed: "Hello,", tentative: " wor" });
    expect(transcript.apply([{ type: "partial", open: [word("wor")] }])).toBe(false);
    transcript.apply([{ type: "commit", words: [word("world"), word(".", { join: true })] }]);
    expect(transcript.text()).toEqual({ committed: "Hello, world.", tentative: "" });
    transcript.apply([{ type: "replace", words: [word("Hello world.")] }]);
    expect(transcript.full()).toBe("Hello world.");
  });
});

describe("gunzipIfNeeded", () => {
  it("decompresses gzip input and passes raw bytes through", () => {
    const bytes = raw("tzf-model");
    expect(decoder.decode(gunzipIfNeeded(NodeZlib.gzipSync(bytes)))).toBe("tzf-model");
    expect(gunzipIfNeeded(bytes)).toBe(bytes);
  });
});

describe("createTinyAsrModel", () => {
  it("loads gunzipped model and VAD bytes, lists languages and frees inputs", async () => {
    const fake = fakeTinyAsr();
    const model = createTinyAsrModel(
      fake.exports,
      NodeZlib.gzipSync(raw("ASR")),
      NodeZlib.gzipSync(raw("VAD")),
    );
    expect(fake.loaded).toEqual({ asr: "ASR", vad: "VAD" });
    expect(model.languages).toEqual(["en", "ru", "uk"]);
    expect(model).toMatchObject({
      backend: "CPU",
      engine: "tinyasr",
      internalVad: true,
      supportsStreaming: true,
      supportsTranslation: false,
      supportsVocabulary: false,
    });
    expect(fake.live.size).toBe(0);
    expect(fake.calls.badDealloc).toBe(0);
    await model.dispose();
    await model.dispose();
    expect(fake.calls.freedModels).toBe(1);
  });

  it("reports engine load errors and version mismatches", () => {
    expect(() =>
      createTinyAsrModel(fakeTinyAsr({ loadError: "bad tzf magic" }).exports, raw("A"), raw("V")),
    ).toThrow("bad tzf magic");
    expect(() =>
      createTinyAsrModel(fakeTinyAsr({ version: 9 }).exports, raw("A"), raw("V")),
    ).toThrow("Unsupported TinyASR engine version 9");
  });

  it("streams PCM into a session and returns preview revisions and final text", async () => {
    const fake = fakeTinyAsr({
      onPush: (samples) =>
        samples.length < 4
          ? [{ type: "partial", open: [word("hel")] }]
          : samples.length === 4
            ? [
                { type: "commit", words: [word("Hello")] },
                { type: "partial", open: [word("wor")] },
              ]
            : [{ type: "partial", open: [word("wor")] }],
      onFinish: (_samples, language) => [{ type: "commit", words: [word(`world-${language}`)] }],
    });
    const model = createTinyAsrModel(fake.exports, raw("A"), raw("V"));
    await model.begin({ language: "ru" }, false);
    const first = await model.feed(new Float32Array([0.1, -0.2]));
    expect(first).toEqual({ revision: 1, text: { committed: "", tentative: "hel" } });
    const second = await model.feed(new Float32Array([0.3, 0.4]));
    expect(second).toEqual({ revision: 2, text: { committed: "Hello", tentative: " wor" } });
    const unchanged = await model.feed(new Float32Array([0.5]));
    expect(unchanged).toEqual({ revision: 3, text: null });
    const session = [...fake.sessions.keys()][0]!;
    expect(fake.sessions.get(session)!.samples.map((value) => Math.round(value * 10))).toEqual([
      1, -2, 3, 4, 5,
    ]);
    expect(await model.finish()).toBe("Hello world-ru");
    expect(fake.calls.freedSessions).toEqual([session]);
    expect(fake.live.size).toBe(0);
    await expect(model.feed(new Float32Array([0]))).rejects.toThrow("has not begun");
  });

  it("uses the pack's first language when no hint is given and rejects unknown languages", async () => {
    const fake = fakeTinyAsr({
      onFinish: (_samples, language) => [{ type: "commit", words: [word(language)] }],
    });
    const model = createTinyAsrModel(fake.exports, raw("A"), raw("V"));
    await model.begin({});
    expect(await model.finish()).toBe("en");
    await expect(model.begin({ language: "de" })).rejects.toThrow("unknown language: de");
    expect(fake.live.size).toBe(0);
  });

  it("restarts the stream on begin and reset without leaking sessions", async () => {
    const fake = fakeTinyAsr();
    const model = createTinyAsrModel(fake.exports, raw("A"), raw("V"));
    await model.begin({ language: "en" });
    await model.begin({ language: "uk" });
    expect(fake.sessions.size).toBe(1);
    await model.reset();
    expect(fake.sessions.size).toBe(0);
    await model.begin({ language: "en" });
    await model.dispose();
    expect(fake.sessions.size).toBe(0);
    await expect(model.begin({ language: "en" })).rejects.toThrow("disposed");
  });

  it("transcribes a recording in bounded pushes using its own session", async () => {
    const pushes: number[] = [];
    const fake = fakeTinyAsr({
      onPush: (samples) => {
        pushes.push(samples.length);
        return [];
      },
      onFinish: (samples) => [{ type: "commit", words: [word(`${samples.length} samples`)] }],
    });
    const model = createTinyAsrModel(fake.exports, raw("A"), raw("V"));
    await model.begin({ language: "en" });
    const result = await model.transcribe(new Float32Array(200_000), { language: "uk" });
    expect(result).toEqual({ text: "200000 samples" });
    expect(pushes).toEqual([80_000, 160_000, 200_000]);
    // The live stream session survives a recorded-file transcription.
    expect(fake.sessions.size).toBe(1);
    expect(fake.live.size).toBe(0);
  });
});

describe("module loading", () => {
  it("rejects modules without the TinyASR ABI", () => {
    expect(() => assertTinyAsrExports({})).toThrow("memory");
    expect(() =>
      assertTinyAsrExports({
        memory: new webAssembly.Memory({ initial: 1 }),
        tinyasr_alloc: () => 0,
      }),
    ).toThrow("missing exports: tinyasr_version");
  });

  it("instantiates a wasm module with the env.now import and validates its exports", async () => {
    // (module (import "env" "now" (func (result f64))) (memory (export "memory") 1))
    const wasm = new Uint8Array([
      0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00, 0x01, 0x05, 0x01, 0x60, 0x00, 0x01, 0x7c,
      0x02, 0x0b, 0x01, 0x03, 0x65, 0x6e, 0x76, 0x03, 0x6e, 0x6f, 0x77, 0x00, 0x00, 0x05, 0x03,
      0x01, 0x00, 0x01, 0x07, 0x0a, 0x01, 0x06, 0x6d, 0x65, 0x6d, 0x6f, 0x72, 0x79, 0x02, 0x00,
    ]);
    await expect(instantiateTinyAsr(wasm)).rejects.toThrow("missing exports: tinyasr_version");
  });

  it("reads gzipped files from disk before instantiating", async () => {
    const directory = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "tinyasr-"));
    try {
      const write = async (name: string, bytes: Uint8Array) => {
        await NodeFSP.writeFile(NodePath.join(directory, name), bytes);
        return NodePath.join(directory, name);
      };
      await expect(
        loadTinyAsrModelFiles({
          wasmPath: await write("tinyasr.wasm.gz", NodeZlib.gzipSync(raw("not wasm"))),
          modelPath: await write("en-ru-uk.tzf.gz", NodeZlib.gzipSync(raw("A"))),
          vadPath: await write("silero_vad.onnx.gz", NodeZlib.gzipSync(raw("V"))),
        }),
      ).rejects.toThrow(/compile|magic|wasm/i);
    } finally {
      await NodeFSP.rm(directory, { recursive: true, force: true });
    }
  });
});
