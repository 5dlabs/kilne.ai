/* oxlint-disable t3code/no-wall-clock-in-tests, t3code/no-real-time-wait-in-tests -- Tests exercise livekit-agent AgentSession real-time audio framing, TTS idle timeouts, and barge-in holds. */
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodeNet from "node:net";
import * as NodePath from "node:path";
import { AudioFrame } from "@livekit/rtc-node";
import { initializeLogger, llm, voice } from "@livekit/agents";
import { ProviderInstanceId } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { ACK_MARKER, RESULT_MARKER } from "./geminiAcknowledgment.ts";
import { GeminiNarrationTTS, generateAcknowledgment } from "./geminiNarration.ts";
import { connectNamedTalkWorker, NAMED_TALK_PROTOCOL } from "./namedTalkClient.ts";
import { SuperbotTurnCoordinator } from "./superbotTurnCoordinator.ts";
import { DEFAULT_MAX_TURN_WAIT_MS, T3ThreadLLM } from "./t3Llm.ts";
import type { T3ThreadClient, T3TurnResult } from "./t3ThreadClientTypes.ts";
import {
  GEMINI_LIVE_TTS_IDLE_TIMEOUT_MS,
  SUPERBOT_AEC_WARMUP_DURATION_MS,
  SUPERBOT_MIN_INTERRUPTION_WORDS,
  SuperbotThreadAgent,
  createSuperbotAgentSessionOptions,
} from "./worker.ts";

initializeLogger({ pretty: false, level: "error" });

const audioMsg = (sample: number) => ({
  serverContent: {
    modelTurn: {
      parts: [
        {
          inlineData: {
            mimeType: "audio/pcm;rate=24000",
            data: Buffer.from([sample, 0]).toString("base64"),
          },
        },
      ],
    },
  },
});

class RecordingAudioOutput extends voice.AudioOutput {
  readonly capturedSamples: number[] = [];
  readonly segmentSamples: number[][] = [];
  private currentSegment: number[] = [];

  constructor() {
    super(24_000, undefined, { pause: false });
  }

  override async captureFrame(frame: AudioFrame): Promise<void> {
    await super.captureFrame(frame);
    const first = frame.data[0] ?? 0;
    this.capturedSamples.push(first);
    this.currentSegment.push(first);
    this.onPlaybackStarted(Date.now());
  }

  override flush(): void {
    super.flush();
    if (this.currentSegment.length > 0) {
      this.segmentSamples.push([...this.currentSegment]);
      this.currentSegment = [];
    }
    if (this.pendingPlayoutSegments) {
      this.onPlaybackFinished({ playbackPosition: 0.02, interrupted: false });
    }
  }

  override clearBuffer(): void {
    this.currentSegment = [];
    if (this.pendingPlayoutSegments) {
      this.onPlaybackFinished({ playbackPosition: 0.02, interrupted: true });
    }
  }
}

function makeFakeGeminiTts(
  options: {
    ackSample?: number;
    resultSample?: number;
    ackVerifyText?: string;
  } = {},
) {
  const ackSample = options.ackSample ?? 11;
  const resultSample = options.resultSample ?? 29;
  const ackVerifyText = options.ackVerifyText ?? "I heard you.";
  const ackPrompts: Array<{ text: string }> = [];
  const resultPrompts: Array<{ text: string }> = [];

  const tts = new GeminiNarrationTTS(
    async (callbacks) => ({
      close() {},
      sendRealtimeInput(input) {
        resultPrompts.push(input);
        queueMicrotask(() => {
          callbacks.onmessage(audioMsg(resultSample));
          callbacks.onmessage({ serverContent: { generationComplete: true } });
        });
      },
    }),
    {
      verify: async () => ackVerifyText,
      open: async (callbacks) => ({
        close() {},
        sendRealtimeInput(input) {
          ackPrompts.push(input);
          queueMicrotask(() => {
            callbacks.onmessage(audioMsg(ackSample));
            callbacks.onmessage({
              serverContent: { outputTranscription: { text: "I heard you." } },
            });
            callbacks.onmessage({ serverContent: { generationComplete: true } });
          });
        },
      }),
    },
  );
  return { tts, ackPrompts, resultPrompts };
}

describe("Superbot AgentSession Gemini Live audio delivery", () => {
  it("plays acknowledgment immediately while T3 is held and delivers final reply after arbitrary T3 delay exceeding TTS idle timeout across successive turns", async () => {
    const modelSelection = { instanceId: ProviderInstanceId.make("fixture"), model: "gemini" };
    let turnNumber = 0;
    const holds: Array<PromiseWithResolvers<T3TurnResult>> = [];
    const acceptedEvents: Array<PromiseWithResolvers<void>> = [
      Promise.withResolvers<void>(),
      Promise.withResolvers<void>(),
      Promise.withResolvers<void>(),
    ];

    const client: T3ThreadClient = {
      verifyThreadAccess: async () => {
        throw new Error("unused");
      },
      cancelOwnedRun: async () => ({
        cancelled: false,
        commandType: "ignored",
        runId: "",
        reason: "unused",
      }),
      isOwnedRun: () => false,
      close: async () => {},
      submitTurn: (input) => {
        const idx = turnNumber++;
        const deferred = Promise.withResolvers<T3TurnResult>();
        holds.push(deferred);
        input.onAccepted?.();
        acceptedEvents[idx]?.resolve();
        input.onRunCreated?.({
          runId: `run-${idx + 1}`,
          messageId: `msg-${idx + 1}`,
          modelSelection,
          status: "running",
        });
        return deferred.promise;
      },
    };

    const { tts, ackPrompts, resultPrompts } = makeFakeGeminiTts();
    const audioOut = new RecordingAudioOutput();
    const baseOptions = createSuperbotAgentSessionOptions({
      llm: new T3ThreadLLM({
        client,
        threadId: "super-thread",
        geminiAcknowledgment: true,
        noRetry: true,
      }),
      tts,
      speechProvider: "gemini-live",
    });

    // Confirm production session options disable text transforms, raise per-segment idle ceilings
    // above the 90s Gemini narration timeout, and harden against single-word echo barge-in.
    expect(GEMINI_LIVE_TTS_IDLE_TIMEOUT_MS).toBe(95_000);
    expect(SUPERBOT_MIN_INTERRUPTION_WORDS).toBe(2);
    expect(SUPERBOT_AEC_WARMUP_DURATION_MS).toBe(3_000);
    expect(baseOptions.ttsTextTransforms).toBeNull();
    expect(baseOptions.ttsReadIdleTimeout).toBe(GEMINI_LIVE_TTS_IDLE_TIMEOUT_MS);
    expect(baseOptions.forwardAudioIdleTimeout).toBe(GEMINI_LIVE_TTS_IDLE_TIMEOUT_MS);
    expect(baseOptions.aecWarmupDuration).toBe(SUPERBOT_AEC_WARMUP_DURATION_MS);
    expect(baseOptions.turnHandling).toMatchObject({
      turnDetection: "stt",
      interruption: {
        enabled: true,
        minWords: SUPERBOT_MIN_INTERRUPTION_WORDS,
      },
    });

    // Use a tight 150ms per-segment idle timeout while holding Turn 2 for 450ms (3x the timeout)
    // to prove FlushSentinel segmentation decouples T3 runtime from TTS/audio idle timers.
    const session = new voice.AgentSession({
      ...baseOptions,
      ttsReadIdleTimeout: 150,
      forwardAudioIdleTimeout: 150,
    });
    const sessionErrors: string[] = [];
    session.on(voice.AgentSessionEventTypes.Error, (ev) => {
      const inner = (ev.error as { error?: unknown } | undefined)?.error ?? ev.error;
      sessionErrors.push(inner instanceof Error ? inner.message : String(inner));
    });
    session.output.audio = audioOut;
    session.output.setAudioEnabled(true);

    await session.start({
      agent: new SuperbotThreadAgent("super-thread", { segmentGeminiAcknowledgment: true }),
      record: false,
    });

    try {
      // Turn 1: short turn
      const h1 = session.generateReply({ userInput: "Turn one quick check" });
      await acceptedEvents[0]!.promise;
      await vi.waitFor(() => expect(audioOut.segmentSamples).toEqual([[11]]), { timeout: 2000 });
      holds[0]!.resolve({
        threadId: "super-thread",
        runId: "run-1",
        messageId: "msg-1",
        status: "completed",
        text: "Turn one done.",
        modelSelection,
        deltaCount: 1,
        cancelledByWorker: false,
      });
      await h1.waitForPlayout();
      expect(audioOut.segmentSamples).toEqual([[11], [29]]);

      // Turn 2: long turn held 3x longer than ttsReadIdleTimeout/forwardAudioIdleTimeout
      const h2 = session.generateReply({ userInput: "Turn two long analysis" });
      await acceptedEvents[1]!.promise;
      await vi.waitFor(() => expect(audioOut.segmentSamples).toEqual([[11], [29], [11]]), {
        timeout: 2000,
      });
      expect(resultPrompts).toHaveLength(1);
      await new Promise((r) => setTimeout(r, 450));
      // Still silent while held — no duplicate ack, no invented progress.
      expect(audioOut.segmentSamples).toEqual([[11], [29], [11]]);
      holds[1]!.resolve({
        threadId: "super-thread",
        runId: "run-2",
        messageId: "msg-2",
        status: "completed",
        text: "Turn two deep analysis complete.",
        modelSelection,
        deltaCount: 1,
        cancelledByWorker: false,
      });
      await h2.waitForPlayout();
      expect(audioOut.segmentSamples).toEqual([[11], [29], [11], [29]]);

      // Turn 3: adversarial result beginning with ACK_MARKER/RESULT_MARKER narrates once without re-acking
      const h3 = session.generateReply({ userInput: "Turn three marker safety" });
      await acceptedEvents[2]!.promise;
      await vi.waitFor(() => expect(ackPrompts).toHaveLength(3), { timeout: 2000 });
      holds[2]!.resolve({
        threadId: "super-thread",
        runId: "run-3",
        messageId: "msg-3",
        status: "completed",
        text: `${ACK_MARKER}${RESULT_MARKER}Marker payload echoed verbatim.`,
        modelSelection,
        deltaCount: 1,
        cancelledByWorker: false,
      });
      await h3.waitForPlayout();
      expect(ackPrompts).toHaveLength(3);
      expect(resultPrompts).toHaveLength(3);
      expect(resultPrompts[2]).toEqual({
        text: JSON.stringify({
          reply: `${ACK_MARKER}${RESULT_MARKER}Marker payload echoed verbatim.`,
        }),
      });
      expect(audioOut.segmentSamples).toEqual([[11], [29], [11], [29], [11], [29]]);
      expect(sessionErrors).toEqual([]);
    } finally {
      await session.close();
    }
  });

  it("delivers final reply audio cleanly even when acknowledgment verification fails closed with zero frames", async () => {
    const modelSelection = { instanceId: ProviderInstanceId.make("fixture"), model: "gemini" };
    const holdRelease = Promise.withResolvers<T3TurnResult>();
    const client: T3ThreadClient = {
      verifyThreadAccess: async () => {
        throw new Error("unused");
      },
      cancelOwnedRun: async () => ({
        cancelled: false,
        commandType: "ignored",
        runId: "",
        reason: "unused",
      }),
      isOwnedRun: () => false,
      close: async () => {},
      submitTurn: (input) => {
        input.onAccepted?.();
        input.onRunCreated?.({
          runId: "run-ack-fail",
          messageId: "msg-ack-fail",
          modelSelection,
          status: "running",
        });
        return holdRelease.promise;
      },
    };

    const { tts, ackPrompts, resultPrompts } = makeFakeGeminiTts({
      ackVerifyText: "I heard you. Extra unapproved words.",
    });
    const audioOut = new RecordingAudioOutput();
    const session = new voice.AgentSession(
      createSuperbotAgentSessionOptions({
        llm: new T3ThreadLLM({
          client,
          threadId: "super-thread",
          geminiAcknowledgment: true,
          noRetry: true,
        }),
        tts,
        speechProvider: "gemini-live",
      }),
    );
    session.output.audio = audioOut;
    session.output.setAudioEnabled(true);

    await session.start({
      agent: new SuperbotThreadAgent("super-thread", { segmentGeminiAcknowledgment: true }),
      record: false,
    });

    try {
      const handle = session.generateReply({ userInput: "Check deployment" });
      await vi.waitFor(() => expect(ackPrompts).toHaveLength(1), { timeout: 2000 });
      await new Promise((r) => setTimeout(r, 80));
      // Ack failed verification -> 0 ack frames played
      expect(audioOut.capturedSamples).toEqual([]);

      holdRelease.resolve({
        threadId: "super-thread",
        runId: "run-ack-fail",
        messageId: "msg-ack-fail",
        status: "completed",
        text: "Deployment is healthy.",
        modelSelection,
        deltaCount: 1,
        cancelledByWorker: false,
      });
      await handle.waitForPlayout();
      expect(resultPrompts).toEqual([
        { text: JSON.stringify({ reply: "Deployment is healthy." }) },
      ]);
      expect(audioOut.segmentSamples).toEqual([[29]]);
    } finally {
      await session.close();
    }
  });

  it("handles rapid barge-in interrupt, double barge-in, and Stop->Talk reconnect cleanly while still rejecting genuinely concurrent non-aborted turns", async () => {
    const dir = await NodeFSP.mkdtemp("/tmp/t3-fix-barge-");
    await NodeFSP.chmod(dir, 0o700);
    const environmentId = "dev-fix";
    const workerKey = "d".repeat(64);
    const threadId = "super-thread";
    const modelSelection = { instanceId: ProviderInstanceId.make("fixture"), model: "gemini" };

    const receivedTurns: string[] = [];
    const servers: NodeNet.Server[] = [];

    const openNamedChannel = async () => {
      const correlationId = NodeCrypto.randomUUID();
      const room = `t3-talk-${correlationId}`;
      const socketPath = NodePath.join(dir, correlationId);
      let activeTurnId: string | null = null;
      const firstTurnStarted = Promise.withResolvers<void>();

      const server = NodeNet.createServer((socket) => {
        socket.on("error", () => undefined);
        let buffer = "";
        socket.setEncoding("utf8").on("data", (chunk: string) => {
          buffer += chunk;
          let idx: number;
          while ((idx = buffer.indexOf("\n")) >= 0) {
            const line = buffer.slice(0, idx);
            buffer = buffer.slice(idx + 1);
            const frame = JSON.parse(line) as Record<string, unknown>;
            if (frame.type === "claim") {
              socket.write(
                JSON.stringify({
                  type: "grant",
                  browserIdentity: `talk-${correlationId}`,
                  title: "Superbot",
                  modelSelection,
                }) + "\n",
              );
            } else if (frame.type === "turn") {
              if (activeTurnId !== null) {
                socket.destroy();
                return;
              }
              const turnId = String(frame.turnId ?? "");
              const text = String(frame.text ?? "");
              receivedTurns.push(text);
              activeTurnId = turnId;
              const runId = `run-${receivedTurns.length}`;
              socket.write(JSON.stringify({ type: "accepted", turnId }) + "\n");
              socket.write(
                JSON.stringify({
                  type: "run",
                  turnId,
                  runId,
                  messageId: `msg-${receivedTurns.length}`,
                  modelSelection,
                }) + "\n",
              );
              if (text === "First held turn") {
                firstTurnStarted.resolve();
              } else {
                setTimeout(() => {
                  if (!socket.destroyed && activeTurnId === turnId) {
                    activeTurnId = null;
                    socket.write(
                      JSON.stringify({
                        type: "result",
                        turnId,
                        runId,
                        status: "completed",
                        text: `Completed: ${text}`,
                      }) + "\n",
                    );
                  }
                }, 25);
              }
            } else if (frame.type === "interrupt" && activeTurnId !== null) {
              const interruptedTurnId = activeTurnId;
              // Realistic 120ms server cancellation settle delay (matching live ord=1292/1293)
              setTimeout(() => {
                if (!socket.destroyed && activeTurnId === interruptedTurnId) {
                  activeTurnId = null;
                  socket.write(
                    JSON.stringify({
                      type: "result",
                      turnId: interruptedTurnId,
                      runId: "run-1",
                      status: "interrupted",
                      text: "",
                    }) + "\n",
                  );
                }
              }, 120);
            }
          }
        });
      });
      servers.push(server);
      await new Promise<void>((resolve) => server.listen(socketPath, resolve));
      const job = await connectNamedTalkWorker(
        { protocol: NAMED_TALK_PROTOCOL, correlationId, environmentId, threadId },
        room,
        {
          T3_DEV_NAMED_TALK_SOCKET_DIR: dir,
          T3_DEV_NAMED_TALK_ENVIRONMENT_ID: environmentId,
          T3_DEV_NAMED_TALK_WORKER_KEY: workerKey,
          T3_AUTHORIZED_THREAD_IDS: threadId,
        },
      );
      job.ready(
        () => undefined,
        () => undefined,
        "gemini-live",
      );
      return { job, firstTurnStarted };
    };

    try {
      // Session 1: barge-in + double barge-in
      const ch1 = await openNamedChannel();
      const { tts: tts1, resultPrompts: results1 } = makeFakeGeminiTts();
      const audio1 = new RecordingAudioOutput();
      const errors1: string[] = [];
      const session1 = new voice.AgentSession(
        createSuperbotAgentSessionOptions({
          llm: new T3ThreadLLM({
            client: ch1.job.client,
            threadId,
            geminiAcknowledgment: true,
            noRetry: true,
          }),
          tts: tts1,
          speechProvider: "gemini-live",
        }),
      );
      session1.on(voice.AgentSessionEventTypes.Error, (ev) => {
        const inner = (ev.error as { error?: unknown } | undefined)?.error ?? ev.error;
        errors1.push(inner instanceof Error ? inner.message : String(inner));
      });
      session1.output.audio = audio1;
      session1.output.setAudioEnabled(true);
      await session1.start({
        agent: new SuperbotThreadAgent(threadId, { segmentGeminiAcknowledgment: true }),
        record: false,
      });

      const t1 = session1.generateReply({ userInput: "First held turn" });
      await ch1.firstTurnStarted.promise;
      await vi.waitFor(() => expect(audio1.segmentSamples).toEqual([[11]]), { timeout: 2000 });

      // Rapid double barge-in: interrupt t1 -> queue t2 -> interrupt t2 -> queue t3
      t1.interrupt(false, "user_turn");
      const t2 = session1.generateReply({ userInput: "Superseded second turn" });
      t2.interrupt(false, "user_turn");
      const t3 = session1.generateReply({ userInput: "Final third turn" });
      await t3.waitForPlayout();

      expect(errors1).toEqual([]);
      expect(receivedTurns).toEqual(["First held turn", "Final third turn"]);
      expect(results1).toEqual([
        { text: JSON.stringify({ reply: "Completed: Final third turn" }) },
      ]);
      expect(audio1.segmentSamples).toEqual([[11], [11], [29]]);

      // Single-active-turn security invariant: concurrent NON-aborted submitTurn still throws!
      const nonAborted = ch1.job.client.submitTurn({
        threadId,
        text: "First held turn",
        turnId: "manual-concurrent-1",
      });
      await expect(
        ch1.job.client.submitTurn({
          threadId,
          text: "Illegal concurrent turn",
          turnId: "manual-concurrent-2",
        }),
      ).rejects.toThrow("A named Talk turn is already active.");

      // Stop -> close Session 1 cleanly
      await session1.close();
      await ch1.job.client.close();
      await nonAborted.catch(() => undefined);

      // Talk -> Session 2 on same Super Thread: stays silent while idle, then completes fresh turn
      const ch2 = await openNamedChannel();
      const { tts: tts2, ackPrompts: acks2, resultPrompts: results2 } = makeFakeGeminiTts();
      const audio2 = new RecordingAudioOutput();
      const session2 = new voice.AgentSession(
        createSuperbotAgentSessionOptions({
          llm: new T3ThreadLLM({
            client: ch2.job.client,
            threadId,
            geminiAcknowledgment: true,
            noRetry: true,
          }),
          tts: tts2,
          speechProvider: "gemini-live",
        }),
      );
      session2.output.audio = audio2;
      session2.output.setAudioEnabled(true);
      await session2.start({
        agent: new SuperbotThreadAgent(threadId, { segmentGeminiAcknowledgment: true }),
        record: false,
      });

      await new Promise((r) => setTimeout(r, 80));
      expect(acks2).toHaveLength(0);
      expect(results2).toHaveLength(0);
      expect(audio2.capturedSamples).toEqual([]);

      const t4 = session2.generateReply({ userInput: "Post reconnect turn" });
      await t4.waitForPlayout();
      expect(acks2).toHaveLength(1);
      expect(results2).toEqual([
        { text: JSON.stringify({ reply: "Completed: Post reconnect turn" }) },
      ]);
      expect(audio2.segmentSamples).toEqual([[11], [29]]);

      await session2.close();
      await ch2.job.client.close();
    } finally {
      await Promise.all(
        servers.map((server) => new Promise<void>((resolve) => server.close(() => resolve()))),
      );
      await NodeFSP.rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it("handles delayed outputTranscription after generationComplete and combined generationComplete/turnComplete without hanging ACK_BUDGET_MS", async () => {
    const verify = vi.fn(async () => "I heard you.");
    const delayedFrames = await generateAcknowledgment(
      {
        verify,
        open: async (callbacks) => ({
          close() {},
          sendRealtimeInput() {
            queueMicrotask(() => {
              callbacks.onmessage(audioMsg(17));
              callbacks.onmessage({ serverContent: { generationComplete: true } });
              callbacks.onmessage({
                serverContent: { outputTranscription: { text: "I heard you." } },
              });
              callbacks.onmessage({ serverContent: { turnComplete: true } });
            });
          },
        }),
      },
      new AbortController().signal,
    );
    expect(delayedFrames).toHaveLength(1);
    expect(delayedFrames[0]?.data).toEqual(Int16Array.of(17));
    expect(verify).toHaveBeenCalledOnce();

    const start = Date.now();
    const verify2 = vi.fn(async () => "I heard you.");
    const combinedEmptyFrames = await generateAcknowledgment(
      {
        verify: verify2,
        open: async (callbacks) => ({
          close() {},
          sendRealtimeInput() {
            queueMicrotask(() => {
              callbacks.onmessage(audioMsg(15));
              callbacks.onmessage({
                serverContent: { generationComplete: true, turnComplete: true },
              });
            });
          },
        }),
      },
      new AbortController().signal,
    );
    const elapsedMs = Date.now() - start;
    // Empty outputTranscription still fails closed (returns []), AND completes in <500ms instead of hanging 2500ms.
    expect(combinedEmptyFrames).toEqual([]);
    expect(verify2).not.toHaveBeenCalled();
    expect(elapsedMs).toBeLessThan(500);
  });

  it("speaks early first-person plan, rate-limited/deduped sanitized milestones, and grounded final result on a deliberately held task", async () => {
    const modelSelection = { instanceId: ProviderInstanceId.make("fixture"), model: "gemini" };
    let nowMs = 10_000;
    const hold = Promise.withResolvers<T3TurnResult>();
    let emitProgress:
      | ((event: {
          runId: string;
          turnId: string;
          sequence: number;
          milestone: "inspecting_files" | "running_checks" | "editing_files" | "wrapping_up";
        }) => void)
      | undefined;
    let activeTurnId = "";

    const client: T3ThreadClient = {
      verifyThreadAccess: async () => {
        throw new Error("unused");
      },
      cancelOwnedRun: async () => ({
        cancelled: false,
        commandType: "ignored",
        runId: "",
        reason: "unused",
      }),
      isOwnedRun: () => false,
      close: async () => {},
      submitTurn: (input) => {
        activeTurnId = input.turnId ?? "";
        emitProgress = input.onProgress as typeof emitProgress;
        input.onAccepted?.();
        input.onRunCreated?.({
          runId: "run-held-progress",
          messageId: "msg-held-progress",
          modelSelection,
          status: "running",
        });
        return hold.promise;
      },
    };

    const planPrompts: Array<{ text: string }> = [];
    const progressPrompts: Array<{ text: string }> = [];
    const resultPrompts: Array<{ text: string }> = [];

    const tts = new GeminiNarrationTTS(
      async (callbacks) => ({
        close() {},
        sendRealtimeInput(input) {
          resultPrompts.push(input);
          queueMicrotask(() => {
            callbacks.onmessage(audioMsg(41));
            callbacks.onmessage({ serverContent: { generationComplete: true } });
          });
        },
      }),
      {
        verify: async () => "I heard you.",
        open: async () => {
          throw new Error("legacy ack narrator should not be used when plan narrator is active");
        },
      },
      {
        plan: async (callbacks) => ({
          close() {},
          sendRealtimeInput(input) {
            planPrompts.push(input);
            queueMicrotask(() => {
              callbacks.onmessage(audioMsg(21));
              callbacks.onmessage({
                serverContent: {
                  outputTranscription: { text: "I will check the deployment status now." },
                },
              });
              callbacks.onmessage({ serverContent: { generationComplete: true } });
            });
          },
        }),
        progress: async (callbacks) => ({
          close() {},
          sendRealtimeInput(input) {
            progressPrompts.push(input);
            queueMicrotask(() => {
              callbacks.onmessage(audioMsg(31));
              callbacks.onmessage({ serverContent: { generationComplete: true } });
            });
          },
        }),
      },
    );

    const audioOut = new RecordingAudioOutput();
    const sessionErrors: string[] = [];
    const t3Llm = new T3ThreadLLM({
      client,
      threadId: "super-thread",
      geminiAcknowledgment: true,
      earlyPlan: true,
      onPreemptNarration: () => tts.preemptNonFinal(),
      now: () => nowMs,
      noRetry: true,
    });
    const session = new voice.AgentSession({
      ...createSuperbotAgentSessionOptions({
        llm: t3Llm,
        tts,
        speechProvider: "gemini-live",
      }),
      ttsReadIdleTimeout: 150,
      forwardAudioIdleTimeout: 150,
    });
    session.on(voice.AgentSessionEventTypes.Error, (ev) => {
      const inner = (ev.error as { error?: unknown } | undefined)?.error ?? ev.error;
      sessionErrors.push(inner instanceof Error ? inner.message : String(inner));
    });
    session.output.audio = audioOut;
    session.output.setAudioEnabled(true);
    await session.start({
      agent: new SuperbotThreadAgent("super-thread", { segmentGeminiAcknowledgment: true }),
      record: false,
    });

    try {
      const handle = session.generateReply({
        userInput: "Check deployment status at https://internal.example.com --verbose /etc/passwd",
      });
      // Early plan fires promptly with sanitized summary (URL, flag, and path stripped).
      await vi.waitFor(() => expect(audioOut.segmentSamples).toEqual([[21]]), { timeout: 2000 });
      expect(planPrompts).toEqual([
        { text: JSON.stringify({ requestSummary: "Check deployment status at" }) },
      ]);

      // Hold past idle timeout (250ms > 150ms) and send early/too-soon progress -> skipped by initial delay.
      await new Promise((r) => setTimeout(r, 220));
      nowMs = 11_000;
      emitProgress?.({
        runId: "run-held-progress",
        turnId: activeTurnId,
        sequence: 1,
        milestone: "inspecting_files",
      });
      expect(progressPrompts).toHaveLength(0);

      // Wrong runId or wrong turnId -> strictly ignored.
      nowMs = 14_000;
      emitProgress?.({
        runId: "wrong-run",
        turnId: activeTurnId,
        sequence: 2,
        milestone: "inspecting_files",
      });
      emitProgress?.({
        runId: "run-held-progress",
        turnId: "wrong-turn",
        sequence: 3,
        milestone: "inspecting_files",
      });
      expect(progressPrompts).toHaveLength(0);

      // Genuine first milestone after initial delay -> spoken using closed safe phrase.
      emitProgress?.({
        runId: "run-held-progress",
        turnId: activeTurnId,
        sequence: 4,
        milestone: "inspecting_files",
      });
      await vi.waitFor(() => expect(audioOut.segmentSamples).toEqual([[21], [31]]), {
        timeout: 2000,
      });
      expect(progressPrompts).toEqual([
        { text: JSON.stringify({ progressUpdate: "Reading the code." }) },
      ]);

      // Duplicate milestone or within min interval -> deduped/rate-limited.
      nowMs = 16_000;
      emitProgress?.({
        runId: "run-held-progress",
        turnId: activeTurnId,
        sequence: 5,
        milestone: "running_checks",
      });
      nowMs = 22_000;
      emitProgress?.({
        runId: "run-held-progress",
        turnId: activeTurnId,
        sequence: 6,
        milestone: "inspecting_files",
      });
      await new Promise((r) => setTimeout(r, 40));
      expect(progressPrompts).toHaveLength(1);

      // Second genuine changed milestone after min interval -> spoken.
      emitProgress?.({
        runId: "run-held-progress",
        turnId: activeTurnId,
        sequence: 7,
        milestone: "running_checks",
      });
      await vi.waitFor(() => expect(audioOut.segmentSamples).toEqual([[21], [31], [31]]), {
        timeout: 2000,
      });
      expect(progressPrompts).toHaveLength(2);
      expect(progressPrompts[1]).toEqual({
        text: JSON.stringify({ progressUpdate: "Running checks." }),
      });

      // Final grounded result completes automatically.
      hold.resolve({
        threadId: "super-thread",
        runId: "run-held-progress",
        messageId: "msg-held-progress",
        status: "completed",
        text: "Deployment is green across all regions.",
        modelSelection,
        deltaCount: 1,
        cancelledByWorker: false,
      });
      await handle.waitForPlayout();
      expect(resultPrompts).toEqual([
        { text: JSON.stringify({ reply: "Deployment is green across all regions." }) },
      ]);
      expect(audioOut.segmentSamples).toEqual([[21], [31], [31], [41]]);
      expect(sessionErrors).toEqual([]);
    } finally {
      await session.close();
    }
  });

  it("stays silent without inventing progress on a no-progress held task, preempts lingering plan narration when final arrives, and blocks stale progress across turns", async () => {
    const modelSelection = { instanceId: ProviderInstanceId.make("fixture"), model: "gemini" };
    let nowMs = 50_000;
    let turnCounter = 0;
    const holds: Array<PromiseWithResolvers<T3TurnResult>> = [];
    const progressCallbacks: Array<
      NonNullable<Parameters<T3ThreadClient["submitTurn"]>[0]["onProgress"]>
    > = [];
    const turnIds: string[] = [];
    let planClosedOnPreempt = false;
    const planStarted = Promise.withResolvers<void>();

    const client: T3ThreadClient = {
      verifyThreadAccess: async () => {
        throw new Error("unused");
      },
      cancelOwnedRun: async () => ({
        cancelled: true,
        commandType: "run.interrupt",
        runId: "run-1",
        reason: "barge-in",
      }),
      isOwnedRun: () => true,
      close: async () => {},
      submitTurn: (input) => {
        const idx = turnCounter++;
        const hold = Promise.withResolvers<T3TurnResult>();
        holds.push(hold);
        turnIds.push(input.turnId ?? "");
        if (input.onProgress) progressCallbacks.push(input.onProgress);
        input.onAccepted?.();
        input.onRunCreated?.({
          runId: `run-${idx + 1}`,
          messageId: `msg-${idx + 1}`,
          modelSelection,
          status: "running",
        });
        return hold.promise;
      },
    };

    const planPrompts: Array<{ text: string }> = [];
    const progressPrompts: Array<{ text: string }> = [];
    const resultPrompts: Array<{ text: string }> = [];
    let hangFirstPlan = true;

    const tts = new GeminiNarrationTTS(
      async (callbacks) => ({
        close() {},
        sendRealtimeInput(input) {
          resultPrompts.push(input);
          queueMicrotask(() => {
            callbacks.onmessage(audioMsg(55));
            callbacks.onmessage({ serverContent: { generationComplete: true } });
          });
        },
      }),
      {
        verify: async () => "I heard you.",
        open: async () => {
          throw new Error("unused");
        },
      },
      {
        plan: async (callbacks) => ({
          close() {
            if (hangFirstPlan) planClosedOnPreempt = true;
          },
          sendRealtimeInput(input) {
            planPrompts.push(input);
            if (hangFirstPlan) {
              planStarted.resolve();
              // Deliberately hang until preempted by final result.
              return;
            }
            queueMicrotask(() => {
              callbacks.onmessage(audioMsg(25));
              callbacks.onmessage({ serverContent: { generationComplete: true } });
            });
          },
        }),
        progress: async (callbacks) => ({
          close() {},
          sendRealtimeInput(input) {
            progressPrompts.push(input);
            queueMicrotask(() => {
              callbacks.onmessage(audioMsg(35));
              callbacks.onmessage({ serverContent: { generationComplete: true } });
            });
          },
        }),
      },
    );

    const audioOut = new RecordingAudioOutput();
    const t3Llm = new T3ThreadLLM({
      client,
      threadId: "super-thread",
      geminiAcknowledgment: true,
      earlyPlan: true,
      onPreemptNarration: () => tts.preemptNonFinal(),
      now: () => nowMs,
      noRetry: true,
    });
    const session = new voice.AgentSession(
      createSuperbotAgentSessionOptions({
        llm: t3Llm,
        tts,
        speechProvider: "gemini-live",
      }),
    );
    session.output.audio = audioOut;
    session.output.setAudioEnabled(true);
    await session.start({
      agent: new SuperbotThreadAgent("super-thread", { segmentGeminiAcknowledgment: true }),
      record: false,
    });

    try {
      // Turn 1: prompt contains secret -> sanitized to "your request", and hanging plan is preempted immediately when final arrives!
      const h1 = session.generateReply({ userInput: "Check token=sk-supersecret1234567890" });
      await planStarted.promise;
      expect(planPrompts[0]).toEqual({ text: JSON.stringify({ requestSummary: "your request" }) });
      const preemptStart = Date.now();
      holds[0]!.resolve({
        threadId: "super-thread",
        runId: "run-1",
        messageId: "msg-1",
        status: "completed",
        text: "Fast final result.",
        modelSelection,
        deltaCount: 1,
        cancelledByWorker: false,
      });
      await h1.waitForPlayout();
      expect(planClosedOnPreempt).toBe(true);
      expect(Date.now() - preemptStart).toBeLessThan(1000);
      expect(audioOut.segmentSamples).toEqual([[55]]);
      expect(progressPrompts).toHaveLength(0);

      // Turn 2 (no-progress held task) interrupted by barge-in -> Turn 3; late Turn 2 progress MUST NOT speak!
      hangFirstPlan = false;
      const h2 = session.generateReply({ userInput: "Audit Voyage milestones" });
      await vi.waitFor(() => expect(audioOut.segmentSamples).toEqual([[55], [25]]), {
        timeout: 2000,
      });
      await new Promise((r) => setTimeout(r, 120));
      // No progress emitted -> still silent (no invented milestones).
      expect(progressPrompts).toHaveLength(0);

      // Barge-in / Stop cancels Turn 2 and starts Turn 3.
      h2.interrupt(false, "user_turn");
      const h3 = session.generateReply({ userInput: "Summarize Ankra plan" });
      await vi.waitFor(() => expect(turnIds).toHaveLength(3), { timeout: 2000 });

      // Stale progress from Turn 2 arrives after Turn 3 is active -> MUST be ignored!
      nowMs = 70_000;
      progressCallbacks[1]?.({
        runId: "run-2",
        turnId: turnIds[1]!,
        sequence: 1,
        milestone: "running_checks",
      });
      await new Promise((r) => setTimeout(r, 50));
      expect(progressPrompts).toHaveLength(0);

      holds[2]!.resolve({
        threadId: "super-thread",
        runId: "run-3",
        messageId: "msg-3",
        status: "completed",
        text: "Ankra plan summarized.",
        modelSelection,
        deltaCount: 1,
        cancelledByWorker: false,
      });
      await h3.waitForPlayout();
      expect(progressPrompts).toHaveLength(0);
      expect(resultPrompts).toEqual([
        { text: JSON.stringify({ reply: "Fast final result." }) },
        { text: JSON.stringify({ reply: "Ankra plan summarized." }) },
      ]);
      expect(audioOut.segmentSamples).toEqual([[55], [25], [25], [55]]);
    } finally {
      await session.close();
    }
  });

  it("delivers final reply audio on a deliberately held >35s T3 turn with no genuine progress, no fake spoken filler, and no metered keepalive under real LiveKit 35s read/forward idle timers", async () => {
    const modelSelection = { instanceId: ProviderInstanceId.make("fixture"), model: "gemini" };
    const hold = Promise.withResolvers<T3TurnResult>();
    const accepted = Promise.withResolvers<void>();
    const planPrompts: Array<{ text: string }> = [];
    const progressPrompts: Array<{ text: string }> = [];
    const resultPrompts: Array<{ text: string }> = [];
    let ackCalls = 0;

    const tts = new GeminiNarrationTTS(
      async (callbacks) => ({
        close() {},
        sendRealtimeInput(input) {
          resultPrompts.push(input);
          queueMicrotask(() => {
            callbacks.onmessage(audioMsg(61));
            callbacks.onmessage({ serverContent: { generationComplete: true } });
          });
        },
      }),
      {
        verify: async () => "I heard you.",
        open: async (callbacks) => ({
          close() {},
          sendRealtimeInput() {
            ackCalls += 1;
            queueMicrotask(() => {
              callbacks.onmessage(audioMsg(11));
              callbacks.onmessage({
                serverContent: { outputTranscription: { text: "I heard you." } },
              });
              callbacks.onmessage({ serverContent: { generationComplete: true } });
            });
          },
        }),
      },
      {
        plan: async (callbacks) => ({
          close() {},
          sendRealtimeInput(input) {
            planPrompts.push(input);
            queueMicrotask(() => {
              callbacks.onmessage(audioMsg(25));
              callbacks.onmessage({
                serverContent: {
                  outputTranscription: { text: "I'm checking the deployment status now." },
                },
              });
              callbacks.onmessage({ serverContent: { generationComplete: true } });
            });
          },
        }),
        progress: async (callbacks) => ({
          close() {},
          sendRealtimeInput(input) {
            progressPrompts.push(input);
            queueMicrotask(() => {
              callbacks.onmessage(audioMsg(37));
              callbacks.onmessage({ serverContent: { generationComplete: true } });
            });
          },
        }),
      },
    );

    const client: T3ThreadClient = {
      async verifyThreadAccess(threadId) {
        return {
          threadId,
          title: "Superbot",
          providerInstanceId: modelSelection.instanceId,
          modelSelection,
        };
      },
      async submitTurn(input) {
        input.onAccepted?.();
        input.onRunCreated?.({
          runId: "run-quiet-45s",
          messageId: "msg-quiet-45s",
          status: "running",
          modelSelection,
        });
        accepted.resolve();
        // Deliberately emit ZERO progress events for >35s.
        return await hold.promise;
      },
      async cancelOwnedRun() {
        return { cancelled: false, commandType: "ignored", runId: "", reason: "none" };
      },
      isOwnedRun() {
        return false;
      },
      async close() {},
    };

    const t3Llm = new T3ThreadLLM({
      client,
      threadId: "thread-gate1-quiet",
      noRetry: true,
      geminiAcknowledgment: true,
      earlyPlan: true,
      onPreemptNarration: () => tts.preemptNonFinal(),
    });
    const sessionOptions = createSuperbotAgentSessionOptions({
      llm: t3Llm,
      tts,
      speechProvider: "gemini-live",
    });
    expect(sessionOptions.ttsReadIdleTimeout).toBe(GEMINI_LIVE_TTS_IDLE_TIMEOUT_MS);
    expect(sessionOptions.forwardAudioIdleTimeout).toBe(GEMINI_LIVE_TTS_IDLE_TIMEOUT_MS);
    expect(sessionOptions.ttsTextTransforms).toBeNull();

    const session = new voice.AgentSession(sessionOptions);
    const sessionErrors: unknown[] = [];
    session.on(voice.AgentSessionEventTypes.Error, (ev) => sessionErrors.push(ev.error));
    const audioOut = new RecordingAudioOutput();
    session.output.audio = audioOut;
    session.output.setAudioEnabled(true);
    await session.start({
      agent: new SuperbotThreadAgent("thread-gate1-quiet", { segmentGeminiAcknowledgment: true }),
      record: false,
    });

    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    try {
      const handle = session.generateReply({ userInput: "Check the deployment status." });
      await vi.advanceTimersByTimeAsync(10);
      await accepted.promise;
      // Let Segment 1 (early plan) finish and close via FlushSentinel.
      await vi.advanceTimersByTimeAsync(100);
      expect(audioOut.segmentSamples).toEqual([[25]]);
      expect(planPrompts).toHaveLength(1);
      expect(progressPrompts).toHaveLength(0);
      expect(resultPrompts).toHaveLength(0);
      expect(ackCalls).toBe(0);

      // Hold the T3 turn silently for 45,000ms (> 35,000ms LiveKit read/forward idle timers).
      await vi.advanceTimersByTimeAsync(45_000);
      expect(sessionErrors).toEqual([]);
      expect(planPrompts).toHaveLength(1);
      expect(progressPrompts).toHaveLength(0);
      expect(resultPrompts).toHaveLength(0);
      expect(ackCalls).toBe(0);
      expect(audioOut.segmentSamples).toEqual([[25]]);

      // Complete the held turn at t = 45.1s and verify Segment 2 delivers final grounded audio.
      hold.resolve({
        threadId: "thread-gate1-quiet",
        runId: "run-quiet-45s",
        messageId: "msg-quiet-45s",
        status: "completed",
        text: "Deployment is green and all checks passed.",
        modelSelection,
        deltaCount: 1,
        cancelledByWorker: false,
      });
      await vi.advanceTimersByTimeAsync(100);
      await handle.waitForPlayout();

      expect(sessionErrors).toEqual([]);
      expect(planPrompts).toHaveLength(1);
      expect(progressPrompts).toHaveLength(0);
      expect(ackCalls).toBe(0);
      expect(resultPrompts).toEqual([
        { text: JSON.stringify({ reply: "Deployment is green and all checks passed." }) },
      ]);
      expect(audioOut.segmentSamples).toEqual([[25], [61]]);
    } finally {
      vi.useRealTimers();
      await session.close();
    }
  });

  it("proves counterfactual: without FlushSentinel segmentation, LiveKit's real 35s read/forward idle timers force-close the TTS stream and drop final audio", async () => {
    const modelSelection = { instanceId: ProviderInstanceId.make("fixture"), model: "gemini" };
    const hold = Promise.withResolvers<T3TurnResult>();
    const accepted = Promise.withResolvers<void>();
    const resultPrompts: Array<{ text: string }> = [];

    const tts = new GeminiNarrationTTS(
      async (callbacks) => ({
        close() {},
        sendRealtimeInput(input) {
          resultPrompts.push(input);
          queueMicrotask(() => {
            callbacks.onmessage(audioMsg(61));
            callbacks.onmessage({ serverContent: { generationComplete: true } });
          });
        },
      }),
      {
        verify: async () => "I heard you.",
        open: async (callbacks) => ({
          close() {},
          sendRealtimeInput() {
            queueMicrotask(() => {
              callbacks.onmessage(audioMsg(11));
              callbacks.onmessage({
                serverContent: { outputTranscription: { text: "I heard you." } },
              });
              callbacks.onmessage({ serverContent: { generationComplete: true } });
            });
          },
        }),
      },
      {
        plan: async (callbacks) => ({
          close() {},
          sendRealtimeInput() {
            queueMicrotask(() => {
              callbacks.onmessage(audioMsg(25));
              callbacks.onmessage({
                serverContent: { outputTranscription: { text: "I'm checking now." } },
              });
              callbacks.onmessage({ serverContent: { generationComplete: true } });
            });
          },
        }),
      },
    );

    const client: T3ThreadClient = {
      async verifyThreadAccess(threadId) {
        return {
          threadId,
          title: "Superbot",
          providerInstanceId: modelSelection.instanceId,
          modelSelection,
        };
      },
      async submitTurn(input) {
        input.onAccepted?.();
        input.onRunCreated?.({
          runId: "run-unsegmented-36s",
          messageId: "msg-unsegmented-36s",
          status: "running",
          modelSelection,
        });
        accepted.resolve();
        return await hold.promise;
      },
      async cancelOwnedRun() {
        return { cancelled: false, commandType: "ignored", runId: "", reason: "none" };
      },
      isOwnedRun() {
        return false;
      },
      async close() {},
    };

    const t3Llm = new T3ThreadLLM({
      client,
      threadId: "thread-gate1-counterfactual",
      noRetry: true,
      geminiAcknowledgment: true,
      earlyPlan: true,
      onPreemptNarration: () => tts.preemptNonFinal(),
    });
    const session = new voice.AgentSession(
      createSuperbotAgentSessionOptions({
        llm: t3Llm,
        tts,
        speechProvider: "gemini-live",
      }),
    );
    const audioOut = new RecordingAudioOutput();
    session.output.audio = audioOut;
    session.output.setAudioEnabled(true);
    await session.start({
      // Deliberately disable FlushSentinel segmentation so Segment 1 stays open across the 36s wait.
      agent: new SuperbotThreadAgent("thread-gate1-counterfactual", {
        segmentGeminiAcknowledgment: false,
      }),
      record: false,
    });

    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    try {
      const handle = session.generateReply({ userInput: "Check the deployment status." });
      await vi.advanceTimersByTimeAsync(10);
      await accepted.promise;
      await vi.advanceTimersByTimeAsync(100);
      expect(audioOut.capturedSamples).toEqual([25]);

      // Advancing past GEMINI_LIVE_TTS_IDLE_TIMEOUT_MS (35,000ms) trips LiveKit's real IdleTimeoutError.
      await vi.advanceTimersByTimeAsync(GEMINI_LIVE_TTS_IDLE_TIMEOUT_MS + 1_000);

      hold.resolve({
        threadId: "thread-gate1-counterfactual",
        runId: "run-unsegmented-36s",
        messageId: "msg-unsegmented-36s",
        status: "completed",
        text: "Final reply that arrives after LiveKit idle cutoff.",
        modelSelection,
        deltaCount: 1,
        cancelledByWorker: false,
      });
      await vi.advanceTimersByTimeAsync(100);
      await handle.waitForPlayout();

      // Final audio was dropped because the unsegmented TTS stream was force-closed at 35s.
      expect(resultPrompts).toHaveLength(0);
      expect(audioOut.capturedSamples).toEqual([25]);
    } finally {
      vi.useRealTimers();
      await session.close();
    }
  });

  it("recovers final audio after >35s even if early plan yields zero frames, and bounds per-turn wait at maxTurnWaitMs without fake filler or metered keepalive", async () => {
    const modelSelection = { instanceId: ProviderInstanceId.make("fixture"), model: "gemini" };
    let turnNumber = 0;
    const hold1 = Promise.withResolvers<T3TurnResult>();
    const accepted1 = Promise.withResolvers<void>();
    const accepted2 = Promise.withResolvers<void>();
    let turn2Signal: AbortSignal | undefined;
    const resultPrompts: Array<{ text: string }> = [];
    let planCalls = 0;

    const tts = new GeminiNarrationTTS(
      async (callbacks) => ({
        close() {},
        sendRealtimeInput(input) {
          resultPrompts.push(input);
          queueMicrotask(() => {
            callbacks.onmessage(audioMsg(73));
            callbacks.onmessage({ serverContent: { generationComplete: true } });
          });
        },
      }),
      {
        verify: async () => "I heard you.",
        open: async () => ({ close() {}, sendRealtimeInput() {} }),
      },
      {
        // Early plan returns 0 frames cleanly (simulating empty/dropped early plan).
        plan: async (callbacks) => ({
          close() {},
          sendRealtimeInput() {
            planCalls += 1;
            queueMicrotask(() => {
              callbacks.onmessage({ serverContent: { generationComplete: true } });
            });
          },
        }),
      },
    );

    const client: T3ThreadClient = {
      async verifyThreadAccess(threadId) {
        return {
          threadId,
          title: "Superbot",
          providerInstanceId: modelSelection.instanceId,
          modelSelection,
        };
      },
      async submitTurn(input) {
        turnNumber += 1;
        input.onAccepted?.();
        input.onRunCreated?.({
          runId: `run-bounded-${turnNumber}`,
          messageId: `msg-bounded-${turnNumber}`,
          status: "running",
          modelSelection,
        });
        if (turnNumber === 1) {
          accepted1.resolve();
          return await hold1.promise;
        }
        if (turnNumber === 2) {
          turn2Signal = input.signal;
          accepted2.resolve();
          // Deliberately hang forever unless bounded per-turn wait aborts it.
          return await new Promise<T3TurnResult>(() => {});
        }
        return {
          threadId: input.threadId,
          runId: `run-bounded-${turnNumber}`,
          messageId: `msg-bounded-${turnNumber}`,
          status: "completed",
          text: "Recovered on turn three.",
          modelSelection,
          deltaCount: 1,
          cancelledByWorker: false,
        };
      },
      async cancelOwnedRun() {
        return { cancelled: false, commandType: "ignored", runId: "", reason: "none" };
      },
      isOwnedRun() {
        return false;
      },
      async close() {},
    };

    const t3Llm = new T3ThreadLLM({
      client,
      threadId: "thread-gate1-bounded",
      noRetry: true,
      geminiAcknowledgment: true,
      earlyPlan: true,
      onPreemptNarration: () => tts.preemptNonFinal(),
    });
    expect(t3Llm.maxTurnWaitMs).toBe(DEFAULT_MAX_TURN_WAIT_MS);

    const session = new voice.AgentSession(
      createSuperbotAgentSessionOptions({
        llm: t3Llm,
        tts,
        speechProvider: "gemini-live",
      }),
    );
    const audioOut = new RecordingAudioOutput();
    session.output.audio = audioOut;
    session.output.setAudioEnabled(true);
    await session.start({
      agent: new SuperbotThreadAgent("thread-gate1-bounded", { segmentGeminiAcknowledgment: true }),
      record: false,
    });

    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    try {
      // Turn 1: empty early plan + 45s silent hold still delivers grounded final audio.
      const h1 = session.generateReply({ userInput: "Check build logs." });
      await vi.advanceTimersByTimeAsync(10);
      await accepted1.promise;
      await vi.advanceTimersByTimeAsync(45_000);
      expect(resultPrompts).toHaveLength(0);
      hold1.resolve({
        threadId: "thread-gate1-bounded",
        runId: "run-bounded-1",
        messageId: "msg-bounded-1",
        status: "completed",
        text: "Build logs are clean.",
        modelSelection,
        deltaCount: 1,
        cancelledByWorker: false,
      });
      await vi.advanceTimersByTimeAsync(100);
      await h1.waitForPlayout();
      expect(audioOut.segmentSamples).toEqual([[73]]);

      // Turn 2: hung T3 run terminates at DEFAULT_MAX_TURN_WAIT_MS (185s) with zero fake filler.
      const h2 = session.generateReply({ userInput: "Run a stuck task." });
      await vi.advanceTimersByTimeAsync(10);
      await accepted2.promise;
      await vi.advanceTimersByTimeAsync(DEFAULT_MAX_TURN_WAIT_MS - 1_000);
      expect(turn2Signal?.aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(1_500);
      await h2.waitForPlayout();
      expect(turn2Signal?.aborted).toBe(true);
      expect(resultPrompts).toHaveLength(1);
      expect(audioOut.segmentSamples).toEqual([[73]]);

      // Turn 3: subsequent turn still succeeds cleanly after bounded timeout.
      const h3 = session.generateReply({ userInput: "Are you still responsive?" });
      await vi.advanceTimersByTimeAsync(100);
      await h3.waitForPlayout();
      expect(planCalls).toBe(3);
      expect(resultPrompts).toEqual([
        { text: JSON.stringify({ reply: "Build logs are clean." }) },
        { text: JSON.stringify({ reply: "Recovered on turn three." }) },
      ]);
      expect(audioOut.segmentSamples).toEqual([[73], [73]]);
    } finally {
      vi.useRealTimers();
      await session.close();
    }
  });
});

class TimedRecordingAudioOutput extends RecordingAudioOutput {
  private readonly nowFn: () => number;
  private activeSegments = 0;
  maxConcurrentSegments = 0;
  readonly timeline: Array<{
    readonly samples: number[];
    readonly startedAtMs: number;
    readonly finishedAtMs: number;
    readonly interrupted: boolean;
  }> = [];
  private activeStartMs: number | null = null;
  private activeSamples: number[] = [];

  constructor(nowFn: () => number) {
    super();
    this.nowFn = nowFn;
  }

  override async captureFrame(frame: AudioFrame): Promise<void> {
    if (this.activeStartMs === null) {
      this.activeStartMs = this.nowFn();
      this.activeSegments += 1;
      this.maxConcurrentSegments = Math.max(this.maxConcurrentSegments, this.activeSegments);
    }
    this.activeSamples.push(frame.data[0] ?? 0);
    await super.captureFrame(frame);
  }

  override flush(): void {
    const samples = [...this.activeSamples];
    const startedAtMs = this.activeStartMs;
    if (startedAtMs !== null) {
      this.activeSegments = Math.max(0, this.activeSegments - 1);
      this.activeStartMs = null;
      this.activeSamples = [];
      this.timeline.push({
        samples,
        startedAtMs,
        finishedAtMs: this.nowFn(),
        interrupted: false,
      });
    }
    super.flush();
  }

  override clearBuffer(): void {
    const samples = [...this.activeSamples];
    const startedAtMs = this.activeStartMs;
    if (startedAtMs !== null) {
      this.activeSegments = Math.max(0, this.activeSegments - 1);
      this.activeStartMs = null;
      this.activeSamples = [];
      this.timeline.push({
        samples,
        startedAtMs,
        finishedAtMs: this.nowFn(),
        interrupted: true,
      });
    }
    super.clearBuffer();
  }
}

describe("Superbot live voice hearing vs FIFO T3 forwarding (isolated timing & projection)", () => {
  const modelSelection = {
    instanceId: ProviderInstanceId.make("antigravity"),
    model: "gemini-4-neon",
  };

  async function runSlowScenario(options: {
    readonly followUps?: ReadonlyArray<{
      readonly atMs: number;
      readonly turnId: string;
      readonly text: string;
    }>;
  }) {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    const startMs = Date.now();
    const elapsed = () => Date.now() - startMs;

    const planPrompts: Array<{ text: string; atMs: number }> = [];
    const followUpPrompts: Array<{ text: string; atMs: number }> = [];
    const progressPrompts: Array<{ text: string; atMs: number }> = [];
    const resultPrompts: Array<{ text: string; atMs: number }> = [];

    const dispatched: Array<{
      readonly turnId: string;
      readonly text: string;
      readonly atMs: number;
      readonly signal: AbortSignal | undefined;
      readonly hold: PromiseWithResolvers<T3TurnResult>;
    }> = [];
    const cancelledRunIds: string[] = [];

    let turnIndex = 0;
    const client: T3ThreadClient = {
      verifyThreadAccess: async (threadId) => ({
        threadId,
        title: "Superbot",
        providerInstanceId: "antigravity",
        modelSelection,
      }),
      submitTurn: async (input) => {
        const idx = ++turnIndex;
        const turnId = input.turnId ?? `t-${idx}`;
        const runId = `run-${idx}`;
        const hold = Promise.withResolvers<T3TurnResult>();
        dispatched.push({
          turnId,
          text: input.text,
          atMs: elapsed(),
          signal: input.signal,
          hold,
        });
        input.onAccepted?.();
        input.onRunCreated?.({
          runId,
          messageId: `msg-${idx}`,
          modelSelection,
          status: "running",
        });
        input.signal?.addEventListener(
          "abort",
          () => {
            cancelledRunIds.push(runId);
            hold.reject(new Error("aborted"));
          },
          { once: true },
        );
        return await hold.promise;
      },
      cancelOwnedRun: async (input) => {
        cancelledRunIds.push(input.runId);
        return {
          cancelled: true,
          commandType: "run.interrupt",
          runId: input.runId,
          reason: input.reason ?? "test",
        };
      },
      isOwnedRun: () => true,
      close: async () => undefined,
    };

    const resultSamples = [41, 42, 43];
    let resultIdx = 0;
    const tts = new GeminiNarrationTTS(
      async (callbacks) => ({
        close() {},
        sendRealtimeInput(input) {
          resultPrompts.push({ text: input.text, atMs: elapsed() });
          const sample = resultSamples[resultIdx++] ?? 49;
          queueMicrotask(() => {
            callbacks.onmessage(audioMsg(sample));
            callbacks.onmessage({ serverContent: { generationComplete: true } });
          });
        },
      }),
      {
        open: async (callbacks) => ({
          close() {},
          sendRealtimeInput() {
            queueMicrotask(() => {
              callbacks.onmessage(audioMsg(11));
              callbacks.onmessage({ serverContent: { generationComplete: true } });
            });
          },
        }),
        verify: async () => "I heard you.",
      },
      {
        plan: async (callbacks) => ({
          close() {},
          sendRealtimeInput(input) {
            planPrompts.push({ text: input.text, atMs: elapsed() });
            queueMicrotask(() => {
              callbacks.onmessage(audioMsg(21));
              callbacks.onmessage({ serverContent: { generationComplete: true } });
            });
          },
        }),
        followUp: async (callbacks) => ({
          close() {},
          sendRealtimeInput(input) {
            followUpPrompts.push({ text: input.text, atMs: elapsed() });
            queueMicrotask(() => {
              callbacks.onmessage(audioMsg(25));
              callbacks.onmessage({ serverContent: { generationComplete: true } });
            });
          },
        }),
        progress: async (callbacks) => ({
          close() {},
          sendRealtimeInput(input) {
            progressPrompts.push({ text: input.text, atMs: elapsed() });
            queueMicrotask(() => {
              callbacks.onmessage(audioMsg(31));
              callbacks.onmessage({ serverContent: { generationComplete: true } });
            });
          },
        }),
      },
    );

    const audioOut = new TimedRecordingAudioOutput(elapsed);
    const sessionErrors: string[] = [];
    const t3Llm = new T3ThreadLLM({
      client,
      threadId: "super-thread",
      geminiAcknowledgment: true,
      earlyPlan: true,
      noRetry: true,
    });
    const session = new voice.AgentSession(
      createSuperbotAgentSessionOptions({
        llm: t3Llm,
        tts,
        speechProvider: "gemini-live",
      }),
    );
    session.on(voice.AgentSessionEventTypes.Error, (ev) => {
      const inner = (ev.error as { error?: unknown } | undefined)?.error ?? ev.error;
      sessionErrors.push(inner instanceof Error ? inner.message : String(inner));
    });
    const coordinator = new SuperbotTurnCoordinator({
      client,
      threadId: "super-thread",
      earlyPlan: true,
      speak: (segmentText) =>
        session.say(segmentText, { allowInterruptions: true, addToChatCtx: false }),
      interruptSpeech: () => session.interrupt({ force: true }).await,
      onPreemptNarration: (turnId) => tts.preemptNonFinal(turnId),
      onObservedModel: (provider, model) => t3Llm.setObservedModel(provider, model),
      onActiveRunChanged: (runId) => t3Llm.setActiveRunId(runId),
      now: () => elapsed(),
    });
    const agent = new SuperbotThreadAgent("super-thread", {
      segmentGeminiAcknowledgment: true,
      turnCoordinator: coordinator,
    });
    session.output.audio = audioOut;
    session.output.setAudioEnabled(true);
    await session.start({ agent, record: false });

    const deliverFinalizedVoiceTurn = async (turnId: string, text: string) => {
      const msg = llm.ChatMessage.create({ id: turnId, role: "user", content: text });
      let threwStopResponse = false;
      try {
        await agent.onUserTurnCompleted(agent.chatCtx, msg);
      } catch (err) {
        if (err instanceof voice.StopResponse) {
          threwStopResponse = true;
        } else {
          throw err;
        }
      }
      expect(threwStopResponse).toBe(true);
    };

    try {
      // Turn 1 starts at t = 0 and is deliberately held for 45s (> LiveKit 35s idle timers).
      await deliverFinalizedVoiceTurn("turn-1", "Check the production deployment status");
      await vi.advanceTimersByTimeAsync(50);

      let cursorMs = 50;
      const followUps = [...(options.followUps ?? [])].sort((a, b) => a.atMs - b.atMs);
      for (const followUp of followUps) {
        const delta = Math.max(0, followUp.atMs - cursorMs);
        if (delta > 0) {
          await vi.advanceTimersByTimeAsync(delta);
          cursorMs += delta;
        }
        await deliverFinalizedVoiceTurn(followUp.turnId, followUp.text);
        await vi.advanceTimersByTimeAsync(50);
        cursorMs += 50;
      }

      const midFlightSnapshot = {
        dispatchedCount: dispatched.length,
        turn1Aborted: dispatched[0]?.signal?.aborted ?? true,
        queuedTurnIds: coordinator.getProjection().queuedTurnIds,
        followUpReceiptCount: followUpPrompts.length,
        progressCount: progressPrompts.length,
        resultCount: resultPrompts.length,
      };

      // Hold the rest of the 45s slow Turn 1 window cleanly.
      const remaining = Math.max(0, 45_000 - cursorMs);
      if (remaining > 0) {
        await vi.advanceTimersByTimeAsync(remaining);
      }
      // Complete Turn 1 at t = 45s.
      dispatched[0]!.hold.resolve({
        threadId: "super-thread",
        runId: "run-1",
        messageId: "msg-1",
        status: "completed",
        text: "Production deployment is green.",
        modelSelection,
        deltaCount: 1,
        cancelledByWorker: false,
      });
      await vi.advanceTimersByTimeAsync(100);

      // Complete each FIFO-queued follow-up in exact dispatch order after Turn 1 finishes.
      let completedFollowUps = 0;
      while (completedFollowUps + 1 < dispatched.length) {
        const nextIdx = completedFollowUps + 1;
        const entry = dispatched[nextIdx]!;
        await vi.advanceTimersByTimeAsync(500);
        entry.hold.resolve({
          threadId: "super-thread",
          runId: `run-${nextIdx + 1}`,
          messageId: `msg-${nextIdx + 1}`,
          status: "completed",
          text: `Completed follow-up ${nextIdx}: ${entry.text}`,
          modelSelection,
          deltaCount: 1,
          cancelledByWorker: false,
        });
        completedFollowUps += 1;
        await vi.advanceTimersByTimeAsync(100);
      }

      await coordinator.waitForIdle();
      await vi.advanceTimersByTimeAsync(100);

      return {
        midFlightSnapshot,
        dispatched: dispatched.map((d) => ({
          turnId: d.turnId,
          text: d.text,
          atMs: d.atMs,
          aborted: d.signal?.aborted ?? false,
        })),
        cancelledRunIds,
        planPrompts,
        followUpPrompts,
        progressPrompts,
        resultPrompts,
        audioSegments: audioOut.segmentSamples,
        audioTimeline: audioOut.timeline,
        maxConcurrentSegments: audioOut.maxConcurrentSegments,
        projection: coordinator.getProjection(),
        sessionErrors,
      };
    } finally {
      coordinator.close("test_done");
      vi.useRealTimers();
      await session.close();
    }
  }

  it("compares uninterrupted slow baseline (>35s) vs identical slow turn + one normal finalized follow-up: prompt receipt without stopping Turn 1, zero fake progress, strict FIFO without double-dispatch, zero overlapping audio", async () => {
    const baseline = await runSlowScenario({});
    const withFollowUp = await runSlowScenario({
      followUps: [{ atMs: 5_000, turnId: "turn-2", text: "Also check the error logs" }],
    });

    // Zero errors and strictly serialized non-overlapping audio in both runs.
    expect(baseline.sessionErrors).toEqual([]);
    expect(withFollowUp.sessionErrors).toEqual([]);
    expect(baseline.maxConcurrentSegments).toBe(1);
    expect(withFollowUp.maxConcurrentSegments).toBe(1);

    // Baseline: Turn 1 dispatched once, early plan -> quiet 45s hold -> grounded final, zero fake progress.
    expect(baseline.dispatched.map((d) => d.turnId)).toEqual(["turn-1"]);
    expect(baseline.cancelledRunIds).toEqual([]);
    expect(baseline.progressPrompts).toEqual([]);
    expect(baseline.followUpPrompts).toEqual([]);
    expect(baseline.audioSegments).toEqual([[21], [41]]);

    // Follow-up mid-flight: Turn 2 heard and acknowledged promptly at t ~ 5s WHILE Turn 1 is still active!
    expect(withFollowUp.midFlightSnapshot).toEqual({
      dispatchedCount: 1, // Turn 2 NOT prematurely dispatched over Turn 1
      turn1Aborted: false, // Turn 1 NOT stopped!
      queuedTurnIds: ["turn-2"], // Turn 2 queued in FIFO
      followUpReceiptCount: 1, // Prompt follow-up receipt spoken while Turn 1 still running!
      progressCount: 0, // Zero fake progress!
      resultCount: 0, // Turn 1 NOT declared done early!
    });
    expect(withFollowUp.followUpPrompts).toHaveLength(1);
    expect(withFollowUp.followUpPrompts[0]!.atMs).toBeLessThan(6_000);
    expect(withFollowUp.followUpPrompts[0]!.text).toBe(
      JSON.stringify({ followUpSummary: "Also check the error logs", currentActivity: null }),
    );

    // Turn 1 completed identically without cancellation, followed by Turn 2 dispatched ONCE in strict FIFO order.
    expect(withFollowUp.cancelledRunIds).toEqual([]);
    expect(withFollowUp.dispatched.map((d) => d.turnId)).toEqual(["turn-1", "turn-2"]);
    expect(withFollowUp.dispatched[0]!.aborted).toBe(false);
    expect(withFollowUp.dispatched[1]!.atMs).toBeGreaterThanOrEqual(45_000);
    // Redundant earlyPlan skipped for Turn 2 since Turn 2 was already acknowledged via follow-up receipt.
    expect(withFollowUp.planPrompts).toHaveLength(1);
    expect(withFollowUp.progressPrompts).toEqual([]);
    expect(withFollowUp.resultPrompts.map((r) => JSON.parse(r.text).reply)).toEqual([
      "Production deployment is green.",
      "Completed follow-up 1: Also check the error logs",
    ]);
    // Audio order: Turn 1 plan (21) -> Turn 2 follow-up receipt (25) -> Turn 1 final (41) -> Turn 2 final (42).
    expect(withFollowUp.audioSegments).toEqual([[21], [25], [41], [42]]);
    // Verify strictly non-overlapping audio timeline windows.
    for (let i = 1; i < withFollowUp.audioTimeline.length; i += 1) {
      expect(withFollowUp.audioTimeline[i]!.startedAtMs).toBeGreaterThanOrEqual(
        withFollowUp.audioTimeline[i - 1]!.finishedAtMs,
      );
    }
    expect(withFollowUp.projection.completedTurnIds).toEqual(["turn-1", "turn-2"]);
    expect(withFollowUp.projection.cancelledTurnIds).toEqual([]);
  });

  it("preserves strict FIFO ordering and deduplication across multiple follow-ups without dropping, reordering, or double-dispatching", async () => {
    const result = await runSlowScenario({
      followUps: [
        { atMs: 4_000, turnId: "turn-2", text: "Check database latency" },
        // Duplicate STT delivery of turn-2 must never double-acknowledge or double-dispatch.
        { atMs: 4_200, turnId: "turn-2", text: "Check database latency" },
        { atMs: 9_000, turnId: "turn-3", text: "Summarize recent warnings" },
      ],
    });

    expect(result.sessionErrors).toEqual([]);
    expect(result.maxConcurrentSegments).toBe(1);
    expect(result.cancelledRunIds).toEqual([]);
    expect(result.dispatched.map((d) => d.turnId)).toEqual(["turn-1", "turn-2", "turn-3"]);
    expect(result.followUpPrompts).toHaveLength(2);
    expect(result.resultPrompts.map((r) => JSON.parse(r.text).reply)).toEqual([
      "Production deployment is green.",
      "Completed follow-up 1: Check database latency",
      "Completed follow-up 2: Summarize recent warnings",
    ]);
    // Plan(21) -> FollowUp2(25) -> FollowUp3(25) -> Final1(41) -> Final2(42) -> Final3(43)
    expect(result.audioSegments).toEqual([[21], [25], [25], [41], [42], [43]]);
    expect(result.projection.completedTurnIds).toEqual(["turn-1", "turn-2", "turn-3"]);
  });

  it("separates acoustic barge-in and spoken 'stop'/'quiet' from explicit T3 run cancellation, and ignores backchannels", async () => {
    const dispatched: Array<{
      readonly turnId: string;
      readonly signal: AbortSignal | undefined;
      readonly hold: PromiseWithResolvers<T3TurnResult>;
    }> = [];
    const spokenSegments: string[] = [];
    let acousticInterrupts = 0;
    let preemptCalls: Array<string | undefined> = [];

    const client: T3ThreadClient = {
      verifyThreadAccess: async (threadId) => ({
        threadId,
        title: "Superbot",
        providerInstanceId: "antigravity",
        modelSelection,
      }),
      submitTurn: async (input) => {
        const hold = Promise.withResolvers<T3TurnResult>();
        const idx = dispatched.length + 1;
        dispatched.push({ turnId: input.turnId ?? `t-${idx}`, signal: input.signal, hold });
        input.onAccepted?.();
        input.onRunCreated?.({
          runId: `run-sep-${idx}`,
          messageId: `msg-sep-${idx}`,
          modelSelection,
          status: "running",
        });
        input.signal?.addEventListener("abort", () => hold.reject(new Error("aborted")), {
          once: true,
        });
        return await hold.promise;
      },
      cancelOwnedRun: async (input) => ({
        cancelled: true,
        commandType: "run.interrupt",
        runId: input.runId,
        reason: input.reason ?? "test",
      }),
      isOwnedRun: () => true,
      close: async () => undefined,
    };

    const coordinator = new SuperbotTurnCoordinator({
      client,
      threadId: "super-thread",
      earlyPlan: true,
      speak: (segment) => spokenSegments.push(segment),
      interruptSpeech: () => {
        acousticInterrupts += 1;
      },
      onPreemptNarration: (turnId) => {
        preemptCalls.push(turnId);
      },
    });

    // Start slow Turn 1.
    expect(coordinator.handleFinalizedUtterance({ turnId: "t1", text: "Run full audit" })).toEqual({
      action: "dispatched",
      turnId: "t1",
    });
    await Promise.resolve();
    expect(dispatched).toHaveLength(1);
    expect(spokenSegments).toHaveLength(1);

    // 1. Acoustic barge-in silences speech ONLY; T3 Turn 1 stays alive!
    coordinator.interruptAcousticOnly("user_barge_in");
    expect(acousticInterrupts).toBe(1);
    expect(dispatched[0]!.signal?.aborted).toBe(false);

    // 2. Spoken "stop" / "quiet" silences acoustic playback ONLY; does NOT cancel T3 Turn 1 or queue "stop" to T3!
    expect(
      coordinator.handleFinalizedUtterance({ turnId: "t-stop", text: "stop talking" }),
    ).toEqual({ action: "acoustic_stop", command: "stop talking" });
    expect(acousticInterrupts).toBe(2);
    expect(dispatched[0]!.signal?.aborted).toBe(false);
    expect(coordinator.getProjection().queuedTurnIds).toEqual([]);

    // 3. Backchannels are ignored cleanly (no receipt, no queue, no cancel).
    expect(
      coordinator.handleFinalizedUtterance({ turnId: "t-bc", text: "uh huh", overSpeech: true }),
    ).toEqual({ action: "ignored" });
    expect(coordinator.getProjection().queuedTurnIds).toEqual([]);
    expect(spokenSegments).toHaveLength(1);

    // 4. Queue a follow-up Turn 2, then issue explicit UI/Server Stop (`cancelAll`) -> cancels Turn 1 AND clears Turn 2!
    expect(
      coordinator.handleFinalizedUtterance({ turnId: "t2", text: "Also inspect tests" }),
    ).toEqual({ action: "queued_followup", turnId: "t2", queueDepth: 1 });
    expect(spokenSegments).toHaveLength(2);
    expect(dispatched[0]!.signal?.aborted).toBe(false);

    coordinator.cancelAll("ui_stop_button");
    expect(dispatched[0]!.signal?.aborted).toBe(true);
    expect(coordinator.getProjection().queuedTurnIds).toEqual([]);
    expect(coordinator.getProjection().cancelledTurnIds).toEqual(["t1"]);
    expect(acousticInterrupts).toBe(3);
    expect(preemptCalls.length).toBeGreaterThanOrEqual(3);

    await coordinator.waitForIdle();

    // 5. Fresh Turn 3 after explicit Stop starts cleanly as a new turn (not a follow-up).
    expect(
      coordinator.handleFinalizedUtterance({ turnId: "t3", text: "Start fresh check" }),
    ).toEqual({ action: "dispatched", turnId: "t3" });
    await Promise.resolve();
    expect(dispatched).toHaveLength(2);
    expect(dispatched[1]!.turnId).toBe("t3");
    dispatched[1]!.hold.resolve({
      threadId: "super-thread",
      runId: "run-sep-2",
      messageId: "msg-sep-2",
      status: "completed",
      text: "Fresh check done.",
      modelSelection,
      deltaCount: 1,
      cancelledByWorker: false,
    });
    await coordinator.waitForIdle();
    expect(coordinator.getProjection().completedTurnIds).toEqual(["t3"]);
    expect(spokenSegments[spokenSegments.length - 1]).toBe(`${RESULT_MARKER}Fresh check done.`);
  });

  it("preserves independent task-thread concurrency: a slow durable Superbot turn never blocks an independent task thread", async () => {
    const activeByThread = new Map<string, PromiseWithResolvers<T3TurnResult>>();
    const startedThreads: string[] = [];

    const makeClient = (threadId: string): T3ThreadClient => ({
      verifyThreadAccess: async () => ({
        threadId,
        title: threadId,
        providerInstanceId: "antigravity",
        modelSelection,
      }),
      submitTurn: async (input) => {
        startedThreads.push(threadId);
        const hold = Promise.withResolvers<T3TurnResult>();
        activeByThread.set(threadId, hold);
        input.onAccepted?.();
        input.onRunCreated?.({
          runId: `run-${threadId}`,
          messageId: `msg-${threadId}`,
          modelSelection,
          status: "running",
        });
        return await hold.promise;
      },
      cancelOwnedRun: async (input) => ({
        cancelled: true,
        commandType: "run.interrupt",
        runId: input.runId,
        reason: input.reason ?? "test",
      }),
      isOwnedRun: () => true,
      close: async () => undefined,
    });

    const superSpoken: string[] = [];
    const taskSpoken: string[] = [];
    const superCoord = new SuperbotTurnCoordinator({
      client: makeClient("super-thread"),
      threadId: "super-thread",
      speak: (s) => superSpoken.push(s),
    });
    const taskCoord = new SuperbotTurnCoordinator({
      client: makeClient("task-thread-2"),
      threadId: "task-thread-2",
      speak: (s) => taskSpoken.push(s),
    });

    // Start slow turn on durable Superbot thread AND queue a follow-up on Superbot thread.
    superCoord.handleFinalizedUtterance({ turnId: "s1", text: "Slow superbot work" });
    superCoord.handleFinalizedUtterance({ turnId: "s2", text: "Follow-up on superbot" });
    // Concurrently start an independent task thread turn -> executes and completes immediately!
    taskCoord.handleFinalizedUtterance({ turnId: "k1", text: "Independent task work" });
    await Promise.resolve();

    expect(startedThreads).toEqual(["super-thread", "task-thread-2"]);
    activeByThread.get("task-thread-2")!.resolve({
      threadId: "task-thread-2",
      runId: "run-task-thread-2",
      messageId: "msg-task-thread-2",
      status: "completed",
      text: "Independent task finished first.",
      modelSelection,
      deltaCount: 1,
      cancelledByWorker: false,
    });
    await taskCoord.waitForIdle();

    // Independent task thread completed while durable Superbot thread's slow turn is still active & queued follow-up intact.
    expect(taskCoord.getProjection().completedTurnIds).toEqual(["k1"]);
    expect(superCoord.getProjection().activeTurnId).toBe("s1");
    expect(superCoord.getProjection().queuedTurnIds).toEqual(["s2"]);

    // Cleanly resolve Superbot turns.
    activeByThread.get("super-thread")!.resolve({
      threadId: "super-thread",
      runId: "run-super-thread",
      messageId: "msg-super-thread",
      status: "completed",
      text: "Superbot turn 1 done.",
      modelSelection,
      deltaCount: 1,
      cancelledByWorker: false,
    });
    await vi.waitFor(() => expect(superCoord.getProjection().activeTurnId).toBe("s2"), {
      timeout: 2000,
    });
    activeByThread.get("super-thread")!.resolve({
      threadId: "super-thread",
      runId: "run-super-thread",
      messageId: "msg-super-thread",
      status: "completed",
      text: "Superbot turn 2 done.",
      modelSelection,
      deltaCount: 1,
      cancelledByWorker: false,
    });
    await superCoord.waitForIdle();
    expect(superCoord.getProjection().completedTurnIds).toEqual(["s1", "s2"]);
  });
});
