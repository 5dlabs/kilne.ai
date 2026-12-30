import * as NodeCrypto from "node:crypto";
import {
  DEFAULT_API_CONNECT_OPTIONS,
  stt,
  tts,
  type APIConnectOptions,
  type AudioBuffer,
} from "@livekit/agents";
import { AudioFrame } from "@livekit/rtc-node";
import type { SpeechProviderConfig, SpeechProviderKind } from "./config.ts";
import {
  createAcknowledgmentVerifier,
  GeminiNarrationTTS,
  openGeminiNarrator,
  NARRATION_MODEL,
} from "./geminiNarration.ts";
import {
  createGeminiTranscription,
  createGoogleSpeech,
  geminiSpeechKey,
  TRANSCRIBE_MODEL,
  validateGeminiSpeechKey,
} from "./googleSpeech.ts";
import type { DiagnosticTrace } from "./diagnostics.ts";

export const FIXTURE_AUDIO_SAMPLE_RATE = 24_000;
export const FIXTURE_AUDIO_CHANNELS = 1;
export const FIXTURE_FRAME_DURATION_MS = 20;
export const FIXTURE_SAMPLES_PER_FRAME =
  (FIXTURE_AUDIO_SAMPLE_RATE * FIXTURE_FRAME_DURATION_MS) / 1_000;

export class MeteredSpeechBlockedError extends Error {
  constructor(provider: string) {
    super(
      `Metered live speech provider "${provider}" is disabled by default. Set SUPERBOT_ALLOW_METERED_SPEECH=1 and provide provider credentials only after explicit authorization.`,
    );
    this.name = "MeteredSpeechBlockedError";
  }
}

function synthesizeToneFrame(
  frameIndex: number,
  sampleRate = FIXTURE_AUDIO_SAMPLE_RATE,
  samplesPerChannel = FIXTURE_SAMPLES_PER_FRAME,
  frequencyHz = 440,
): AudioFrame {
  const pcm = new Int16Array(samplesPerChannel);
  const amplitude = 3_200; // Gentle, non-clipping synthetic tone (~10% full scale)
  const baseSample = frameIndex * samplesPerChannel;
  for (let i = 0; i < samplesPerChannel; i += 1) {
    const t = (baseSample + i) / sampleRate;
    pcm[i] = Math.round(Math.sin(2 * Math.PI * frequencyHz * t) * amplitude);
  }
  return new AudioFrame(pcm, sampleRate, FIXTURE_AUDIO_CHANNELS, samplesPerChannel);
}

function sleepAbortable(ms: number, signal: AbortSignal): Promise<void> {
  if (ms <= 0 || signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

export interface FixtureSTTOptions {
  readonly scriptedUtterances?: ReadonlyArray<string> | undefined;
  readonly diagnostics?: DiagnosticTrace | undefined;
}

export class FixtureSTT extends stt.STT {
  override label = "fixture.stt";
  private readonly utteranceQueue: string[];
  private readonly diagnostics: DiagnosticTrace | undefined;

  constructor(options: FixtureSTTOptions = {}) {
    super({
      streaming: true,
      interimResults: true,
      manualFlush: true,
    });
    this.utteranceQueue = [...(options.scriptedUtterances ?? [])];
    this.diagnostics = options.diagnostics;
  }

  override get model(): string {
    return "fixture-stt-v1";
  }

  override get provider(): string {
    return "fixture";
  }

  enqueueUtterance(text: string): void {
    const trimmed = text.trim();
    if (trimmed) {
      this.utteranceQueue.push(trimmed);
    }
  }

  nextUtterance(): string {
    return this.utteranceQueue.shift() ?? "Synthetic test utterance";
  }

  protected override async _recognize(
    _frame: AudioBuffer,
    _abortSignal?: AbortSignal,
  ): Promise<stt.SpeechEvent> {
    const text = this.nextUtterance();
    this.diagnostics?.record("stt_transcript_final", {
      details: { provider: "fixture", textChars: text.length },
    });
    return {
      type: stt.SpeechEventType.FINAL_TRANSCRIPT,
      alternatives: [
        {
          language: "en" as stt.SpeechData["language"],
          text,
          startTime: 0,
          endTime: 0.2,
          confidence: 1,
        },
      ],
    };
  }

  override stream(options?: { connOptions?: APIConnectOptions }): FixtureSpeechStream {
    return new FixtureSpeechStream(this, this.diagnostics, options?.connOptions);
  }
}

class FixtureSpeechStream extends stt.SpeechStream {
  override label = "fixture.stt.stream";
  private readonly owner: FixtureSTT;
  private readonly diagnostics: DiagnosticTrace | undefined;

  constructor(
    owner: FixtureSTT,
    diagnostics: DiagnosticTrace | undefined,
    connOptions?: APIConnectOptions,
  ) {
    super(owner, FIXTURE_AUDIO_SAMPLE_RATE, connOptions);
    this.owner = owner;
    this.diagnostics = diagnostics;
  }

  protected override async run(): Promise<void> {
    let bufferedFrames = 0;
    for await (const item of this.input) {
      if (this.abortSignal.aborted) break;
      if (item === stt.SpeechStream.FLUSH_SENTINEL) {
        if (bufferedFrames > 0) {
          this.emitTranscript();
          bufferedFrames = 0;
        }
        continue;
      }
      bufferedFrames += 1;
      if (bufferedFrames === 1) {
        this.queue.put({
          type: stt.SpeechEventType.START_OF_SPEECH,
        });
      }
      // Emit after ~200ms (10 frames of 20ms) of synthetic audio if flush isn't called
      if (bufferedFrames >= 10) {
        this.emitTranscript();
        bufferedFrames = 0;
      }
    }
    if (!this.abortSignal.aborted && bufferedFrames > 0) {
      this.emitTranscript();
    }
  }

  private emitTranscript(): void {
    const text = this.owner.nextUtterance();
    const speechData: stt.SpeechData = {
      language: "en" as stt.SpeechData["language"],
      text,
      startTime: 0,
      endTime: 0.2,
      confidence: 1,
    };
    this.queue.put({
      type: stt.SpeechEventType.FINAL_TRANSCRIPT,
      alternatives: [speechData],
    });
    this.queue.put({
      type: stt.SpeechEventType.END_OF_SPEECH,
    });
    this.diagnostics?.record("stt_transcript_final", {
      details: { provider: "fixture", textChars: text.length },
    });
  }
}

export interface FixtureTTSOptions {
  readonly frameIntervalMs?: number | undefined;
  readonly minFramesPerSegment?: number | undefined;
  readonly diagnostics?: DiagnosticTrace | undefined;
}

export class FixtureTTS extends tts.TTS {
  override label = "fixture.tts";
  readonly frameIntervalMs: number;
  readonly minFramesPerSegment: number;
  readonly diagnostics: DiagnosticTrace | undefined;

  emittedFrameCount = 0;
  interruptedStreamCount = 0;
  completedStreamCount = 0;

  constructor(options: FixtureTTSOptions = {}) {
    super(FIXTURE_AUDIO_SAMPLE_RATE, FIXTURE_AUDIO_CHANNELS, {
      streaming: true,
      alignedTranscript: false,
    });
    this.frameIntervalMs = options.frameIntervalMs ?? 10;
    this.minFramesPerSegment = options.minFramesPerSegment ?? 6;
    this.diagnostics = options.diagnostics;
  }

  override get model(): string {
    return "fixture-tts-pcm-v1";
  }

  override get provider(): string {
    return "fixture";
  }

  override synthesize(
    text: string,
    connOptions?: APIConnectOptions,
    abortSignal?: AbortSignal,
  ): tts.ChunkedStream {
    return new FixtureChunkedStream(this, text, connOptions, abortSignal);
  }

  override stream(options?: { connOptions?: APIConnectOptions }): tts.SynthesizeStream {
    return new FixtureSynthesizeStream(this, options?.connOptions);
  }
}

class FixtureChunkedStream extends tts.ChunkedStream {
  override label = "fixture.tts.chunked";
  private readonly owner: FixtureTTS;

  constructor(
    owner: FixtureTTS,
    text: string,
    connOptions: APIConnectOptions = DEFAULT_API_CONNECT_OPTIONS,
    abortSignal?: AbortSignal,
  ) {
    super(text, owner, connOptions, abortSignal);
    this.owner = owner;
  }

  protected override async run(): Promise<void> {
    const requestId = `fixture-tts-${NodeCrypto.randomUUID().slice(0, 8)}`;
    const segmentId = `seg-${NodeCrypto.randomUUID().slice(0, 8)}`;
    const text = this.inputText.trim();
    if (!text) return;

    const totalFrames = Math.max(
      this.owner.minFramesPerSegment,
      Math.min(120, Math.ceil(text.length / 2)),
    );

    this.owner.diagnostics?.record("tts_synthesis_started", {
      details: {
        provider: "fixture",
        requestId,
        textChars: text.length,
        plannedFrames: totalFrames,
      },
    });

    for (let idx = 0; idx < totalFrames; idx += 1) {
      if (this.abortSignal.aborted || this.closed) {
        this.owner.interruptedStreamCount += 1;
        this.owner.diagnostics?.record("tts_interrupted", {
          details: {
            provider: "fixture",
            requestId,
            emittedFrames: idx,
            plannedFrames: totalFrames,
          },
        });
        return;
      }
      const frame = synthesizeToneFrame(idx);
      this.owner.emittedFrameCount += 1;
      if (idx === 0) {
        this.owner.diagnostics?.record("tts_first_audio_frame", {
          details: {
            provider: "fixture",
            requestId,
            sampleRate: frame.sampleRate,
            samplesPerChannel: frame.samplesPerChannel,
          },
        });
      }
      this.queue.put({
        requestId,
        segmentId,
        frame,
        ...(idx === 0 ? { deltaText: text } : {}),
        final: idx === totalFrames - 1,
      });
      if (this.owner.frameIntervalMs > 0 && idx < totalFrames - 1) {
        await sleepAbortable(this.owner.frameIntervalMs, this.abortSignal);
      }
    }

    this.owner.completedStreamCount += 1;
    this.owner.diagnostics?.record("tts_synthesis_completed", {
      details: { provider: "fixture", requestId, emittedFrames: totalFrames },
    });
  }
}

class FixtureSynthesizeStream extends tts.SynthesizeStream {
  override label = "fixture.tts.stream";
  private readonly owner: FixtureTTS;

  constructor(owner: FixtureTTS, connOptions: APIConnectOptions = DEFAULT_API_CONNECT_OPTIONS) {
    super(owner, connOptions);
    this.owner = owner;
  }

  protected override async run(): Promise<void> {
    const requestId = `fixture-tts-${NodeCrypto.randomUUID().slice(0, 8)}`;
    const segmentId = `seg-${NodeCrypto.randomUUID().slice(0, 8)}`;
    let frameIndex = 0;
    let firstFrameEmitted = false;
    let totalChars = 0;

    this.owner.diagnostics?.record("tts_synthesis_started", {
      details: { provider: "fixture", requestId, streaming: true },
    });

    const emitChunkAudio = async (chunkText: string, isFinalChunk: boolean) => {
      const cleaned = chunkText.trim();
      if (!cleaned) return;
      totalChars += cleaned.length;
      const framesForChunk = Math.max(
        this.owner.minFramesPerSegment,
        Math.min(40, Math.ceil(cleaned.length / 2)),
      );
      for (let i = 0; i < framesForChunk; i += 1) {
        if (this.abortSignal.aborted || this.closed) {
          this.owner.interruptedStreamCount += 1;
          this.owner.diagnostics?.record("tts_interrupted", {
            details: { provider: "fixture", requestId, emittedFrames: frameIndex },
          });
          return;
        }
        const frame = synthesizeToneFrame(frameIndex);
        frameIndex += 1;
        this.owner.emittedFrameCount += 1;
        if (!firstFrameEmitted) {
          firstFrameEmitted = true;
          this.markStarted();
          this.owner.diagnostics?.record("tts_first_audio_frame", {
            details: {
              provider: "fixture",
              requestId,
              sampleRate: frame.sampleRate,
              samplesPerChannel: frame.samplesPerChannel,
            },
          });
        }
        this.queue.put({
          requestId,
          segmentId,
          frame,
          ...(i === 0 ? { deltaText: cleaned } : {}),
          final: isFinalChunk && i === framesForChunk - 1,
        });
        if (this.owner.frameIntervalMs > 0) {
          await sleepAbortable(this.owner.frameIntervalMs, this.abortSignal);
        }
      }
    };

    let pendingBuffer = "";
    for await (const item of this.input) {
      if (this.abortSignal.aborted || this.closed) {
        this.owner.interruptedStreamCount += 1;
        this.owner.diagnostics?.record("tts_interrupted", {
          details: { provider: "fixture", requestId, emittedFrames: frameIndex },
        });
        return;
      }
      if (item === tts.SynthesizeStream.FLUSH_SENTINEL) {
        if (pendingBuffer.trim()) {
          await emitChunkAudio(pendingBuffer, false);
          pendingBuffer = "";
        }
        continue;
      }
      pendingBuffer += item;
      if (pendingBuffer.length >= 24 || /[.!?\n]\s*$/.test(pendingBuffer)) {
        await emitChunkAudio(pendingBuffer, false);
        pendingBuffer = "";
      }
    }

    if (!this.abortSignal.aborted && !this.closed) {
      if (pendingBuffer.trim()) {
        await emitChunkAudio(pendingBuffer, true);
      }
      this.queue.put(tts.SynthesizeStream.END_OF_STREAM);
      this.owner.completedStreamCount += 1;
      this.owner.diagnostics?.record("tts_synthesis_completed", {
        details: {
          provider: "fixture",
          requestId,
          emittedFrames: frameIndex,
          totalChars,
        },
      });
    }
  }
}

export interface SpeechProviderBundle {
  readonly provider: SpeechProviderKind;
  readonly metered: boolean;
  readonly stt: stt.STT;
  readonly tts: tts.TTS;
  readonly description: string;
}

export function createSpeechProviders(
  config: SpeechProviderConfig,
  diagnostics?: DiagnosticTrace,
  options?: {
    readonly scriptedUtterances?: ReadonlyArray<string> | undefined;
    readonly minFramesPerSegment?: number | undefined;
    readonly geminiApiKey?: string | undefined;
    readonly geminiVoice?: string | undefined;
    readonly getGeminiVoice?: (() => string | undefined) | undefined;
    readonly requireExplicitGeminiApiKey?: boolean | undefined;
  },
): SpeechProviderBundle {
  if (config.provider === "fixture") {
    const fixtureStt = new FixtureSTT({
      scriptedUtterances: options?.scriptedUtterances,
      diagnostics,
    });
    const fixtureTts = new FixtureTTS({
      frameIntervalMs: config.fixtureFrameIntervalMs,
      minFramesPerSegment: options?.minFramesPerSegment,
      diagnostics,
    });
    return {
      provider: "fixture",
      metered: false,
      stt: fixtureStt,
      tts: fixtureTts,
      description: `fixture (unmetered local PCM, ${config.fixtureFrameIntervalMs}ms/frame)`,
    };
  }

  if (config.provider === "gemini-live") {
    if (!config.allowMeteredSpeech) throw new MeteredSpeechBlockedError("gemini-live");
    // Named Dev Talk must consume the authenticated per-session T3 Settings grant without ambient env fallback.
    const key =
      options?.requireExplicitGeminiApiKey || options?.geminiApiKey !== undefined
        ? validateGeminiSpeechKey(options.geminiApiKey)
        : geminiSpeechKey(process.env);
    const resolveGeminiVoice = () => options?.getGeminiVoice?.() ?? options?.geminiVoice;
    return {
      provider: "gemini-live",
      metered: true,
      stt: createGeminiTranscription(key),
      tts: new GeminiNarrationTTS(
        openGeminiNarrator(key, "final", resolveGeminiVoice),
        {
          open: openGeminiNarrator(key, "ack", resolveGeminiVoice),
          verify: createAcknowledgmentVerifier(key),
        },
        {
          plan: openGeminiNarrator(key, "plan", resolveGeminiVoice),
          followUp: openGeminiNarrator(key, "followup", resolveGeminiVoice),
          progress: openGeminiNarrator(key, "progress", resolveGeminiVoice),
          diagnostics,
        },
      ),
      description: `Gemini Developer Live (${TRANSCRIBE_MODEL} input, ${NARRATION_MODEL} narration)`,
    };
  }

  if (config.provider === "google-split") {
    if (!config.allowMeteredSpeech) throw new MeteredSpeechBlockedError("google-split");
    return {
      provider: "google-split",
      metered: true,
      ...createGoogleSpeech(),
      description: "Google Gemini Transcribe Live + Cloud Chirp 3 HD",
    };
  }

  throw new Error(`Unsupported speech provider "${String(config.provider)}".`);
}
