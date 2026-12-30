import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodeNet from "node:net";
import * as NodePath from "node:path";
import { Modality } from "@google/genai";
import { initializeLogger, llm, tts } from "@livekit/agents";
import { ProviderInstanceId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { DiagnosticTrace } from "./diagnostics.ts";
import {
  FOLLOWUP_MARKER,
  PROGRESS_MILESTONE_PHRASES,
  decodeFollowUpSegment,
  encodeFollowUpSegment,
  loadGeminiAcknowledgment,
  phraseForProgressMilestone,
} from "./geminiAcknowledgment.ts";
import {
  FOLLOWUP_BUDGET_MS,
  FOLLOWUP_MAX_SAMPLES,
  GEMINI_ACKNOWLEDGMENT_INSTRUCTION,
  GEMINI_FINAL_NARRATION_TIMEOUT_MS,
  GEMINI_FOLLOWUP_INSTRUCTION,
  GEMINI_NARRATION_INSTRUCTION,
  GeminiBoilerplateRejectedError,
  GeminiNarrationTTS,
  NARRATION_MODEL,
  PLAN_BUDGET_MS,
  PLAN_MAX_SAMPLES,
  PROGRESS_BUDGET_MS,
  PROGRESS_MAX_SAMPLES,
  detectGeminiBoilerplate,
  geminiNarratorConnectConfig,
  generateAcknowledgment,
  generateEarlyPlan,
  generateFollowUpReceipt,
  narrateT3Result,
} from "./geminiNarration.ts";
import { NAMED_TALK_PROTOCOL, connectNamedTalkWorker } from "./namedTalkClient.ts";
import { T3ThreadLLM } from "./t3Llm.ts";
import type { T3ThreadClient, T3TurnResult } from "./t3ThreadClientTypes.ts";

const audio = (sample: number) => ({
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

it("requires a vetted acknowledgment recording", () => {
  expect(() => loadGeminiAcknowledgment({})).toThrow("approved acknowledgment");
});

it.each(["bound-run", "wrong-run"])(
  "acknowledges before completion and fences a %s result",
  async (completedRunId) => {
    initializeLogger({ pretty: false, level: "error" });
    const modelSelection = { instanceId: ProviderInstanceId.make("fixture"), model: "selected" };
    const pending = Promise.withResolvers<T3TurnResult>();
    const submit = vi.fn<T3ThreadClient["submitTurn"]>((input) => {
      input.onAccepted?.();
      input.onAccepted?.();
      input.onRunCreated?.({
        runId: "bound-run",
        messageId: "user-message",
        modelSelection,
        status: "running",
      });
      input.onDelta?.({
        text: "Premature result.",
        runId: "wrong-run",
        assistantMessageId: "wrong",
        streaming: true,
      });
      return pending.promise;
    });
    const agent = new T3ThreadLLM({
      client: {
        submitTurn: submit,
        verifyThreadAccess: () => Promise.reject(new Error("Unexpected verify call")),
        cancelOwnedRun: () => Promise.reject(new Error("Unexpected cancel call")),
        isOwnedRun: () => false,
        close: async () => {},
      },
      threadId: "bound-thread",
      geminiAcknowledgment: true,
      noRetry: true,
    });
    const context = llm.ChatContext.empty();
    context.addMessage({ role: "user", content: "What did the build do?" });
    const conditioned = vi.fn();
    const close = vi.fn();
    const open = vi.fn<ConstructorParameters<typeof GeminiNarrationTTS>[0]>(async (callbacks) => {
      return {
        close,
        sendRealtimeInput(input) {
          conditioned(input);
          queueMicrotask(() => {
            callbacks.onmessage(audio(7));
            callbacks.onmessage({ serverContent: { generationComplete: true } });
            callbacks.onmessage(audio(92));
          });
        },
      };
    });
    const opening = vi.fn();
    const verify = vi.fn(async () => "I heard you.");
    const speech = new GeminiNarrationTTS(open, {
      verify,
      open: async (callbacks) => ({
        close() {},
        sendRealtimeInput(input) {
          opening(input);
          queueMicrotask(() => {
            callbacks.onmessage(audio(3));
            callbacks.onmessage({
              serverContent: { outputTranscription: { text: "I heard you." } },
            });
            callbacks.onmessage({ serverContent: { generationComplete: true } });
            callbacks.onmessage(audio(94));
          });
        },
      }),
    }).stream();
    const response = agent.chat({ chatCtx: context });
    const pump = (async () => {
      for await (const chunk of response)
        if (chunk.delta?.content) speech.pushText(chunk.delta.content);
      speech.endInput();
    })();
    try {
      const ack = (await speech.next()).value;
      expect(ack).not.toBe(tts.SynthesizeStream.END_OF_STREAM);
      expect(ack.frame.data).toEqual(Int16Array.of(3));
      expect(open).not.toHaveBeenCalled();
      expect(opening).toHaveBeenCalledExactlyOnceWith({ text: "I heard you" });
      expect(verify).toHaveBeenCalledOnce();
      expect(submit).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ threadId: "bound-thread" }),
      );
      pending.resolve({
        threadId: "bound-thread",
        runId: completedRunId,
        messageId: "user-message",
        status: "completed",
        text: "All tests passed.",
        modelSelection,
        deltaCount: 1,
        cancelledByWorker: false,
      });
      if (completedRunId === "bound-run") {
        const spoken = (await speech.next()).value;
        expect(spoken.frame.data).toEqual(Int16Array.of(7));
        expect(conditioned).toHaveBeenCalledExactlyOnceWith({
          text: JSON.stringify({ reply: "All tests passed." }),
        });
      } else {
        expect(open).not.toHaveBeenCalled();
      }
      expect((await speech.next()).value).toBe(tts.SynthesizeStream.END_OF_STREAM);
      await pump;
      expect(close).toHaveBeenCalledTimes(completedRunId === "bound-run" ? 1 : 0);
      const duplicate = agent.chat({ chatCtx: context });
      expect((await duplicate.next()).done).toBe(true);
      expect(submit).toHaveBeenCalledOnce();
    } finally {
      speech.close();
      await response.close();
      await agent.aclose();
    }
  },
);

it.each(["interrupt", "tool"] as const)(
  "drops late audio after %s without another generation",
  async (reason) => {
    const stop = new AbortController();
    const close = vi.fn();
    const emit = vi.fn();
    const open = vi.fn<Parameters<typeof narrateT3Result>[1]>(async (callbacks) => ({
      close,
      sendRealtimeInput() {
        queueMicrotask(() => {
          if (reason === "interrupt") stop.abort();
          else callbacks.onmessage({ toolCall: { functionCalls: [{ name: "unapproved" }] } });
          callbacks.onmessage(audio(99));
        });
      },
    }));
    const delivery = narrateT3Result("Complete T3 result.", open, stop.signal, emit);
    if (reason === "interrupt") await delivery;
    else await expect(delivery).rejects.toThrow("Gemini narration failed");
    expect(emit).not.toHaveBeenCalled();
    expect(open).toHaveBeenCalledOnce();
    expect(close).toHaveBeenCalledOnce();
  },
);

it("closes a narrator socket that sends audio before the conditioning input", async () => {
  const sendRealtimeInput = vi.fn();
  const close = vi.fn();
  const emit = vi.fn();
  await expect(
    narrateT3Result(
      "Completed answer.",
      async (callbacks) => {
        callbacks.onmessage(audio(91));
        return { sendRealtimeInput, close };
      },
      new AbortController().signal,
      emit,
    ),
  ).rejects.toThrow("Gemini narration failed");
  expect(sendRealtimeInput).not.toHaveBeenCalled();
  expect(emit).not.toHaveBeenCalled();
  expect(close).toHaveBeenCalledOnce();
});

it("rejects a substantive opening despite a neutral self-reported transcript", async () => {
  const verify = vi.fn(async () => "I heard you. The build passed.");
  const result = await generateAcknowledgment(
    {
      verify,
      open: async (callbacks) => ({
        close() {},
        sendRealtimeInput() {
          queueMicrotask(() => {
            callbacks.onmessage(audio(71));
            callbacks.onmessage({
              serverContent: { outputTranscription: { text: "I heard you." } },
            });
            callbacks.onmessage({ serverContent: { generationComplete: true } });
          });
        },
      }),
    },
    new AbortController().signal,
  );
  expect(result).toEqual([]);
  expect(verify).toHaveBeenCalledOnce();
});

it.each(["interrupt", "deadline"] as const)(
  "drops a buffered opening on %s during verification",
  async (reason) => {
    const abort = new AbortController();
    const deadline = new AbortController();
    const nativeTimeout = AbortSignal.timeout.bind(AbortSignal);
    using _timeout = vi
      .spyOn(AbortSignal, "timeout")
      .mockImplementation((ms) => (ms === 2500 ? deadline.signal : nativeTimeout(ms)));
    const verifying = Promise.withResolvers<void>();
    const verification = Promise.withResolvers<string>();
    const opening = generateAcknowledgment(
      {
        verify: async () => {
          verifying.resolve();
          return verification.promise;
        },
        open: async (callbacks) => ({
          close() {},
          sendRealtimeInput() {
            queueMicrotask(() => {
              callbacks.onmessage(audio(3));
              callbacks.onmessage({
                serverContent: { outputTranscription: { text: "I heard you" } },
              });
              callbacks.onmessage({ serverContent: { generationComplete: true } });
            });
          },
        }),
      },
      abort.signal,
    );
    await verifying.promise;
    (reason === "interrupt" ? abort : deadline).abort();
    expect(await opening).toEqual([]);
    verification.resolve("I heard you");
  },
);

it("configures Gemini narrator as one first-person Superbot assistant without mentioning a separate processing harness", () => {
  const narration = geminiNarratorConnectConfig(false);
  expect(narration).toEqual({
    model: NARRATION_MODEL,
    config: {
      responseModalities: [Modality.AUDIO],
      outputAudioTranscription: {},
      systemInstruction: GEMINI_NARRATION_INSTRUCTION,
    },
  });
  expect(narration.config.systemInstruction).toContain(
    "You are Superbot, one unified first-person assistant.",
  );
  expect(narration.config.systemInstruction).toContain(
    "in first person (I, my) as your own answer",
  );
  expect(narration.config.systemInstruction).toContain(
    "Never distinguish yourself from or narrate handoffs to or from T3, Gemini, another model, a processing harness, a backend, or a separate collaborator unless the supplied reply explicitly answers a question about that.",
  );
  expect(narration.config.systemInstruction).toContain("Keep the supplied reply authoritative");
  expect(narration.config.systemInstruction).toContain("Do not add filler, invent facts");
  expect(narration.config.systemInstruction).toContain("reading it in full");
  expect(narration.config.systemInstruction).toContain(
    "Do not summarize, shorten, omit, add, or reorder its content",
  );
  expect(narration.config.systemInstruction).not.toContain("briefly and conversationally");
  expect(narration.config.systemInstruction).not.toContain("Speak the supplied reply naturally");

  const acknowledgment = geminiNarratorConnectConfig(true);
  expect(acknowledgment).toEqual({
    model: NARRATION_MODEL,
    config: {
      responseModalities: [Modality.AUDIO],
      outputAudioTranscription: {},
      systemInstruction: GEMINI_ACKNOWLEDGMENT_INSTRUCTION,
    },
  });
  expect(acknowledgment.config.systemInstruction).toContain('Say only "I heard you."');
});

it("plays one verified acknowledgment while held, one automatic first-person result on release under the same Superbot stream, stays silent while idle, and avoids duplicate playback after reconnect", async () => {
  initializeLogger({ pretty: false, level: "error" });
  const dir = await NodeFSP.mkdtemp("/tmp/t3-voice-accept-");
  await NodeFSP.chmod(dir, 0o700);
  const environmentId = "dev-voice-accept";
  const workerKey = "a".repeat(64);
  const threadId = "superbot-disposable-voice-thread";
  const modelSelection = {
    instanceId: ProviderInstanceId.make("fixture-provider"),
    model: "gemini-4-neon",
  };
  const env: NodeJS.ProcessEnv = {
    T3_DEV_NAMED_TALK_SOCKET_DIR: dir,
    T3_DEV_NAMED_TALK_ENVIRONMENT_ID: environmentId,
    T3_DEV_NAMED_TALK_WORKER_KEY: workerKey,
  };

  const submittedTurns: Array<{ turnId: string; text: string }> = [];
  const holdRelease = Promise.withResolvers<string>();
  const servers: NodeNet.Server[] = [];

  const startSessionChannel = async () => {
    const correlationId = NodeCrypto.randomUUID();
    const room = `t3-talk-${correlationId}`;
    const socketPath = NodePath.join(dir, correlationId);
    const server = NodeNet.createServer((socket) => {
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
                environmentId,
                threadId,
                title: "Superbot Voice Acceptance",
                modelSelection,
              }) + "\n",
            );
          } else if (frame.type === "turn") {
            const turnId = String(frame.turnId ?? "");
            const text = String(frame.text ?? "");
            submittedTurns.push({ turnId, text });
            socket.write(JSON.stringify({ type: "accepted", turnId }) + "\n");
            socket.write(
              JSON.stringify({
                type: "run",
                turnId,
                runId: "held-disposable-run-1",
                messageId: "voice-msg-1",
                modelSelection,
              }) + "\n",
            );
            void holdRelease.promise.then((resultText) => {
              if (!socket.destroyed) {
                socket.write(
                  JSON.stringify({
                    type: "result",
                    turnId,
                    runId: "held-disposable-run-1",
                    status: "completed",
                    text: resultText,
                  }) + "\n",
                );
              }
            });
          }
        }
      });
    });
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(socketPath, resolve));
    const job = await connectNamedTalkWorker(
      { protocol: NAMED_TALK_PROTOCOL, correlationId, environmentId, threadId },
      room,
      env,
    );
    job.ready(
      () => undefined,
      () => undefined,
      "gemini-live",
    );
    return job;
  };

  const ackPrompts: Array<{ text: string }> = [];
  const resultPrompts: Array<{ text: string }> = [];
  const ackVerify = vi.fn(async () => "I heard you.");
  const makeTts = () =>
    new GeminiNarrationTTS(
      async (callbacks) => ({
        close() {},
        sendRealtimeInput(input) {
          resultPrompts.push(input);
          queueMicrotask(() => {
            callbacks.onmessage(audio(29));
            callbacks.onmessage({ serverContent: { generationComplete: true } });
            // Trailing unsolicited audio after completion must be dropped.
            callbacks.onmessage(audio(99));
          });
        },
      }),
      {
        verify: ackVerify,
        open: async (callbacks) => ({
          close() {},
          sendRealtimeInput(input) {
            ackPrompts.push(input);
            queueMicrotask(() => {
              callbacks.onmessage(audio(11));
              callbacks.onmessage({
                serverContent: { outputTranscription: { text: "I heard you." } },
              });
              callbacks.onmessage({ serverContent: { generationComplete: true } });
              callbacks.onmessage(audio(88));
            });
          },
        }),
      },
    );

  try {
    // 1. Idle before any user turn: unauthorized/unsolicited narration stream fails closed with zero audio.
    const unauthorizedTts = makeTts();
    const unauthorizedErrors: Array<unknown> = [];
    unauthorizedTts.on("error", (error) => unauthorizedErrors.push(error));
    const unauthorizedStream = unauthorizedTts.stream();
    unauthorizedStream.pushText("Unsolicited idle filler");
    unauthorizedStream.endInput();
    expect(await unauthorizedStream.next()).toEqual({ done: true, value: undefined });
    unauthorizedStream.close();
    expect(unauthorizedErrors).toHaveLength(1);
    expect(
      String((unauthorizedErrors[0] as { error?: Error })?.error ?? unauthorizedErrors[0]),
    ).toContain("Gemini narration lacked an authorized turn.");
    expect(ackPrompts).toHaveLength(0);
    expect(resultPrompts).toHaveLength(0);
    expect(submittedTurns).toHaveLength(0);

    // 2. Deliberately held disposable task: 1 acknowledgment before release, 0 invented progress while held,
    //    then 1 grounded first-person result automatically after completion with the same Superbot stream attribution.
    const session1 = await startSessionChannel();
    const agent1 = new T3ThreadLLM({
      client: session1.client,
      threadId,
      geminiAcknowledgment: true,
      noRetry: true,
    });
    const speech1 = makeTts().stream();
    const context = llm.ChatContext.empty();
    context.addMessage({ role: "user", content: "Check the disposable voice fixture." });
    const response1 = agent1.chat({ chatCtx: context });
    const pump1 = (async () => {
      for await (const chunk of response1) {
        if (chunk.delta?.content) speech1.pushText(chunk.delta.content);
      }
      speech1.endInput();
    })();

    try {
      const ackEvent = (await speech1.next()).value;
      expect(ackEvent).not.toBe(tts.SynthesizeStream.END_OF_STREAM);
      if (ackEvent === tts.SynthesizeStream.END_OF_STREAM) {
        throw new Error("Expected acknowledgment frame before end of stream.");
      }
      expect(ackEvent.frame.data).toEqual(Int16Array.of(11));
      expect(ackPrompts).toEqual([{ text: "I heard you" }]);
      expect(ackVerify).toHaveBeenCalledOnce();
      expect(submittedTurns).toHaveLength(1);
      expect(resultPrompts).toHaveLength(0);

      // While the disposable task remains held, no invented progress or filler plays.
      const pendingNext = speech1.next();
      const flushTurns = async () => {
        for (let i = 0; i < 6; i++) {
          await new Promise<void>((resolve) => queueMicrotask(resolve));
        }
      };
      const whileHeld = await Promise.race([
        pendingNext.then(() => "unexpected-audio"),
        flushTurns().then(() => "still-silent"),
      ]);
      expect(whileHeld).toBe("still-silent");
      expect(resultPrompts).toHaveLength(0);

      // Release the held task: grounded first-person result plays automatically with no new user turn.
      const groundedFirstPersonResult =
        "I finished checking the disposable fixture and all checks passed.";
      holdRelease.resolve(groundedFirstPersonResult);
      const resultEvent = (await pendingNext).value;
      expect(resultEvent).not.toBe(tts.SynthesizeStream.END_OF_STREAM);
      if (resultEvent === tts.SynthesizeStream.END_OF_STREAM) {
        throw new Error("Expected grounded first-person result frame.");
      }
      expect(resultEvent.frame.data).toEqual(Int16Array.of(29));
      // Same Superbot attribution across acknowledgment and grounded completion.
      expect(resultEvent.requestId).toBe(ackEvent.requestId);
      expect(resultEvent.segmentId).toBe(ackEvent.segmentId);
      expect(resultPrompts).toEqual([
        { text: JSON.stringify({ reply: groundedFirstPersonResult }) },
      ]);
      expect(resultPrompts[0]?.text).not.toContain("t3Result");
      expect((await speech1.next()).value).toBe(tts.SynthesizeStream.END_OF_STREAM);
      await pump1;

      // Replaying the same utterance does not resubmit or replay audio.
      const replay = agent1.chat({ chatCtx: context });
      expect((await replay.next()).done).toBe(true);
      expect(submittedTurns).toHaveLength(1);
      expect(ackPrompts).toHaveLength(1);
      expect(resultPrompts).toHaveLength(1);
    } finally {
      speech1.close();
      await response1.close();
      await agent1.aclose();
      await session1.client.close();
    }

    // 3. Reconnect to the same Superbot thread after completion: stays completely silent while idle,
    //    with zero duplicate acknowledgment or result playback.
    const session2 = await startSessionChannel();
    const agent2 = new T3ThreadLLM({
      client: session2.client,
      threadId,
      geminiAcknowledgment: true,
      noRetry: true,
    });
    const speech2 = makeTts().stream();
    try {
      for (let i = 0; i < 6; i++) {
        await new Promise<void>((resolve) => queueMicrotask(resolve));
      }
      expect(submittedTurns).toHaveLength(1);
      expect(ackPrompts).toHaveLength(1);
      expect(resultPrompts).toHaveLength(1);
    } finally {
      speech2.close();
      await agent2.aclose();
      await session2.client.close();
    }
  } finally {
    await Promise.all(
      servers.map((server) => new Promise<void>((resolve) => server.close(() => resolve()))),
    );
    await NodeFSP.rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
});

it("accepts Gemini acknowledgment when outputTranscription arrives after generationComplete before turnComplete", async () => {
  const verify = vi.fn(async () => '"I heard you."');
  const result = await generateAcknowledgment(
    {
      verify,
      open: async (callbacks) => ({
        close() {},
        sendRealtimeInput() {
          queueMicrotask(() => {
            callbacks.onmessage(audio(17));
            callbacks.onmessage({ serverContent: { generationComplete: true } });
            callbacks.onmessage({
              serverContent: { outputTranscription: { text: '"I heard ' } },
            });
            callbacks.onmessage({
              serverContent: { outputTranscription: { text: 'you."' } },
            });
            callbacks.onmessage({ serverContent: { turnComplete: true } });
          });
        },
      }),
    },
    new AbortController().signal,
  );
  expect(result).toHaveLength(1);
  expect(result[0]?.data).toEqual(Int16Array.of(17));
  expect(verify).toHaveBeenCalledOnce();
});

it("fails closed when extra words arrive in outputTranscription after generationComplete", async () => {
  const verify = vi.fn(async () => "I heard you.");
  const result = await generateAcknowledgment(
    {
      verify,
      open: async (callbacks) => ({
        close() {},
        sendRealtimeInput() {
          queueMicrotask(() => {
            callbacks.onmessage(audio(19));
            callbacks.onmessage({ serverContent: { generationComplete: true } });
            callbacks.onmessage({
              serverContent: { outputTranscription: { text: "I heard you." } },
            });
            callbacks.onmessage({
              serverContent: { outputTranscription: { text: " Checking now." } },
            });
            callbacks.onmessage({ serverContent: { turnComplete: true } });
          });
        },
      }),
    },
    new AbortController().signal,
  );
  expect(result).toEqual([]);
  expect(verify).not.toHaveBeenCalled();
});

it("aborts cleanly on intentional barge-in mid-acknowledgment and mid-narration without trailing frames or replay, then narrates a fresh turn", async () => {
  // 1. Mid-acknowledgment barge-in: abort while acknowledgment audio is still arriving.
  const ackClose = vi.fn();
  const ackVerify = vi.fn(async () => "I heard you.");
  const ackController = new AbortController();
  let ackCallbacks: Parameters<Parameters<typeof narrateT3Result>[1]>[0] | undefined;
  const pendingAck = generateAcknowledgment(
    {
      verify: ackVerify,
      open: async (callbacks) => {
        ackCallbacks = callbacks;
        return {
          close: ackClose,
          sendRealtimeInput() {
            queueMicrotask(() => {
              callbacks.onmessage(audio(11));
              ackController.abort();
              // Late audio arriving after barge-in must be ignored and never verified or emitted.
              callbacks.onmessage(audio(12));
              callbacks.onmessage({
                serverContent: { outputTranscription: { text: "I heard you." } },
              });
              callbacks.onmessage({ serverContent: { turnComplete: true } });
            });
          },
        };
      },
    },
    ackController.signal,
  );
  expect(await pendingAck).toEqual([]);
  expect(ackClose).toHaveBeenCalledTimes(1);
  expect(ackVerify).not.toHaveBeenCalled();
  expect(ackCallbacks).toBeDefined();

  // 2. Mid-narration barge-in: abort after the first audio frame is emitted.
  const narrationClose = vi.fn();
  const narrationController = new AbortController();
  const emitted: Array<Int16Array> = [];
  const sentPayloads: Array<string> = [];
  await narrateT3Result(
    "I found two failing checks and started fixing the first one.",
    async (callbacks) => ({
      close: narrationClose,
      sendRealtimeInput(input) {
        sentPayloads.push(input.text);
        queueMicrotask(() => {
          callbacks.onmessage(audio(31));
          narrationController.abort();
          // Trailing frames after barge-in must be dropped immediately.
          callbacks.onmessage(audio(32));
          callbacks.onmessage(audio(33));
          callbacks.onmessage({ serverContent: { turnComplete: true } });
        });
      },
    }),
    narrationController.signal,
    (frame) => emitted.push(frame.data),
  );
  expect(emitted).toEqual([Int16Array.of(31)]);
  expect(narrationClose).toHaveBeenCalledTimes(1);
  expect(sentPayloads).toEqual([
    JSON.stringify({ reply: "I found two failing checks and started fixing the first one." }),
  ]);
  expect(sentPayloads[0]).not.toContain("t3Result");

  // 3. Fresh follow-up turn after barge-in narrates only the new reply without replaying the aborted one.
  const followUpFrames: Array<Int16Array> = [];
  const followUpPayloads: Array<string> = [];
  await narrateT3Result(
    "All checks are green now.",
    async (callbacks) => ({
      close() {},
      sendRealtimeInput(input) {
        followUpPayloads.push(input.text);
        queueMicrotask(() => {
          callbacks.onmessage(audio(41));
          callbacks.onmessage({ serverContent: { turnComplete: true } });
        });
      },
    }),
    new AbortController().signal,
    (frame) => followUpFrames.push(frame.data),
  );
  expect(followUpFrames).toEqual([Int16Array.of(41)]);
  expect(followUpPayloads).toEqual([JSON.stringify({ reply: "All checks are green now." })]);
});

it("applies prebuilt Gemini Live voice configuration only when a voice name is selected", () => {
  expect(geminiNarratorConnectConfig("final").config.speechConfig).toBeUndefined();
  expect(geminiNarratorConnectConfig("final", "").config.speechConfig).toBeUndefined();
  expect(geminiNarratorConnectConfig("final", "   ").config.speechConfig).toBeUndefined();
  expect(geminiNarratorConnectConfig("final", "Aoede").config.speechConfig).toEqual({
    voiceConfig: {
      prebuiltVoiceConfig: {
        voiceName: "Aoede",
      },
    },
  });
  expect(geminiNarratorConnectConfig("ack", "Kore").config.speechConfig).toEqual({
    voiceConfig: {
      prebuiltVoiceConfig: {
        voiceName: "Kore",
      },
    },
  });
});

it("sustains >3s follow-up, plan, and final narration with 90s ceiling and bounded sanitized diagnostics", async () => {
  expect(GEMINI_FINAL_NARRATION_TIMEOUT_MS).toBe(90_000);
  expect(PLAN_BUDGET_MS).toBe(8_000);
  expect(PLAN_MAX_SAMPLES).toBe(24_000 * 8);
  expect(FOLLOWUP_BUDGET_MS).toBe(6_000);
  expect(FOLLOWUP_MAX_SAMPLES).toBe(24_000 * 6);
  expect(PROGRESS_BUDGET_MS).toBe(6_000);
  expect(PROGRESS_MAX_SAMPLES).toBe(24_000 * 6);

  // Each chunk carries 1.5s of 24kHz 16-bit mono PCM (36,000 samples = 72,000 bytes, under 2s chunk cap).
  const chunk1500ms = () => ({
    serverContent: {
      modelTurn: {
        parts: [
          {
            inlineData: {
              mimeType: "audio/pcm;rate=24000",
              data: Buffer.alloc(24_000 * 1.5 * 2, 1).toString("base64"),
            },
          },
        ],
      },
    },
  });

  const trace = new DiagnosticTrace({ correlationId: "corr-over-3s" });
  let followUpSamples = 0;
  const followUpOk = await generateFollowUpReceipt(
    "Check the private secret-free build status",
    async (callbacks) => ({
      close() {},
      sendRealtimeInput() {
        queueMicrotask(() => {
          // 3 x 1.5s = 4.5s (> old 3s FOLLOWUP_MAX_SAMPLES cap)
          callbacks.onmessage(chunk1500ms());
          callbacks.onmessage(chunk1500ms());
          callbacks.onmessage(chunk1500ms());
          callbacks.onmessage({ serverContent: { generationComplete: true } });
        });
      },
    }),
    new AbortController().signal,
    (frame) => {
      followUpSamples += frame.data.length;
    },
    trace,
    "req-followup-1",
  );
  expect(followUpOk).toBe(true);
  expect(followUpSamples).toBe(24_000 * 4.5);

  let planSamples = 0;
  const planOk = await generateEarlyPlan(
    "Inspect desktop and mobile voice traces",
    async (callbacks) => ({
      close() {},
      sendRealtimeInput() {
        queueMicrotask(() => {
          // 3 x 1.5s = 4.5s (> old 4s PLAN_MAX_SAMPLES cap)
          callbacks.onmessage(chunk1500ms());
          callbacks.onmessage(chunk1500ms());
          callbacks.onmessage(chunk1500ms());
          callbacks.onmessage({ serverContent: { generationComplete: true } });
        });
      },
    }),
    new AbortController().signal,
    (frame) => {
      planSamples += frame.data.length;
    },
    trace,
    "req-plan-1",
  );
  expect(planOk).toBe(true);
  expect(planSamples).toBe(24_000 * 4.5);

  const secretReplyText = "CONFIDENTIAL_TRANSCRIPT_SHOULD_NOT_APPEAR_IN_DIAGNOSTICS";
  let finalSamples = 0;
  await narrateT3Result(
    secretReplyText,
    async (callbacks) => ({
      close() {},
      sendRealtimeInput() {
        queueMicrotask(() => {
          callbacks.onmessage(chunk1500ms());
          callbacks.onmessage(chunk1500ms());
          callbacks.onmessage(chunk1500ms());
          callbacks.onmessage({ serverContent: { generationComplete: true } });
        });
      },
    }),
    new AbortController().signal,
    (frame) => {
      finalSamples += frame.data.length;
    },
    trace,
    "req-final-1",
  );
  expect(finalSamples).toBe(24_000 * 4.5);

  const finalCompleted = trace
    .getEvents()
    .find(
      (event) =>
        event.stage === "audio_producer_completed" && event.details?.requestId === "req-final-1",
    );
  expect(finalCompleted?.details).toMatchObject({
    mode: "final",
    requestId: "req-final-1",
    reason: "completed",
    acceptedSamples: 24_000 * 4.5,
    audioDurationMs: 4500,
    clientPlayoutCompletion: "not_observed",
  });
  expect(JSON.stringify(trace.getEvents())).not.toContain(secretReplyText);
});

it("records exact producer interruption reasons and bounds DiagnosticTrace capacity", async () => {
  const sinkEvents: Array<string> = [];
  const trace = new DiagnosticTrace({
    correlationId: "corr-bounded",
    maxEvents: 4,
    sink: (ev) => sinkEvents.push(ev.stage),
  });

  await expect(
    narrateT3Result(
      "Reply interrupted by goAway.",
      async (callbacks) => ({
        close() {},
        sendRealtimeInput() {
          queueMicrotask(() => {
            callbacks.onmessage(audio(5));
            callbacks.onmessage({ goAway: { timeLeft: "0s" } });
          });
        },
      }),
      new AbortController().signal,
      () => {},
      trace,
      "req-goaway",
    ),
  ).rejects.toThrow("Gemini narration failed.");

  const interrupted = trace
    .getEvents()
    .find((event) => event.stage === "audio_producer_interrupted");
  expect(interrupted?.details).toMatchObject({
    mode: "final",
    requestId: "req-goaway",
    reason: "go_away",
    clientPlayoutCompletion: "not_observed",
  });

  // Pushing beyond maxEvents=4 emits exactly one diagnostics_truncated notice.
  trace.record("error", { details: { errorKind: "SyntheticA" } });
  trace.record("error", { details: { errorKind: "SyntheticB" } });
  trace.record("error", { details: { errorKind: "SyntheticC" } });
  expect(trace.getEvents()).toHaveLength(4);
  expect(sinkEvents.filter((stage) => stage === "diagnostics_truncated")).toHaveLength(1);
});

it("keeps follow-up segment decoding backward compatible and carries currentActivity when present", () => {
  const legacy = `${FOLLOWUP_MARKER}${JSON.stringify({
    turnId: "turn-legacy",
    summary: "check the error logs",
  })}\u001e`;
  expect(decodeFollowUpSegment(legacy.slice(FOLLOWUP_MARKER.length))).toEqual({
    turnId: "turn-legacy",
    summary: "check the error logs",
    currentActivity: null,
  });

  const encoded = encodeFollowUpSegment(
    "turn-active",
    "Also check the error logs",
    phraseForProgressMilestone("editing_files"),
  );
  expect(encoded.startsWith(FOLLOWUP_MARKER)).toBe(true);
  expect(decodeFollowUpSegment(encoded.slice(FOLLOWUP_MARKER.length))).toEqual({
    turnId: "turn-active",
    summary: "Also check the error logs",
    currentActivity: PROGRESS_MILESTONE_PHRASES.editing_files,
  });

  const withoutActivity = encodeFollowUpSegment("turn-none", "And then restart the service");
  expect(decodeFollowUpSegment(withoutActivity.slice(FOLLOWUP_MARKER.length))).toEqual({
    turnId: "turn-none",
    summary: "And then restart the service",
    currentActivity: null,
  });
  expect(withoutActivity).not.toContain("currentActivity");
});

it("tells the follow-up narrator to name currentActivity when present and not invent a step when it is absent", () => {
  const followup = geminiNarratorConnectConfig("followup");
  expect(followup.config.systemInstruction).toBe(GEMINI_FOLLOWUP_INSTRUCTION);
  expect(followup.config.systemInstruction).toContain(
    "When currentActivity is present, it is the actual current step; you must name that step",
  );
  expect(followup.config.systemInstruction).toContain("Got it, checking logs after the edit.");
  expect(followup.config.systemInstruction).toContain(
    "When currentActivity is absent, do not claim any specific activity",
  );
  expect(followup.config.systemInstruction).toContain("Got it, next.");
  expect(followup.config.systemInstruction).toContain(
    "Never claim the previous request is finished",
  );
  expect(followup.config.systemInstruction).toContain("never fabricate progress");
  expect(followup.config.systemInstruction).toContain(
    "never mention internal queues, tools, or handoffs",
  );
  expect(followup.config.systemInstruction).not.toContain("right after I finish this");
});

it("sends followUpSummary with currentActivity to Gemini Live, including null when the step is unknown", async () => {
  const payloads: string[] = [];
  const open: Parameters<typeof generateFollowUpReceipt>[1] = async (callbacks) => ({
    close() {},
    sendRealtimeInput(input) {
      payloads.push(input.text);
      queueMicrotask(() => {
        callbacks.onmessage(audio(9));
        callbacks.onmessage({ serverContent: { generationComplete: true } });
      });
    },
  });

  expect(
    await generateFollowUpReceipt(
      "Check the error logs",
      open,
      new AbortController().signal,
      () => {},
    ),
  ).toBe(true);
  expect(payloads).toEqual([
    JSON.stringify({ followUpSummary: "Check the error logs", currentActivity: null }),
  ]);

  payloads.length = 0;
  expect(
    await generateFollowUpReceipt(
      "Check the error logs",
      open,
      new AbortController().signal,
      () => {},
      undefined,
      "req-followup-activity",
      PROGRESS_MILESTONE_PHRASES.editing_files,
    ),
  ).toBe(true);
  expect(payloads).toEqual([
    JSON.stringify({
      followUpSummary: "Check the error logs",
      currentActivity: PROGRESS_MILESTONE_PHRASES.editing_files,
    }),
  ]);
});

it("suppresses Gemini Live Google boilerplate while allowing legitimate replies that quote those phrases", async () => {
  expect(detectGeminiBoilerplate("I am a large language model, trained by Google.")).toBe(
    "google_identity",
  );
  expect(detectGeminiBoilerplate("As an AI language model, I cannot do that.")).toBe(
    "ai_disclaimer",
  );
  expect(detectGeminiBoilerplate("Sorry, I can't assist with that.")).toBe("capability_refusal");
  expect(detectGeminiBoilerplate("Is there anything else I can help you with?")).toBe(
    "assistant_signoff",
  );
  expect(detectGeminiBoilerplate("All 53 livekit tests passed with zero type errors.")).toBeNull();
  // Legitimate T3 reply intentionally discussing the boilerplate phrase must pass through.
  expect(
    detectGeminiBoilerplate(
      "We removed the large language model trained by Google boilerplate.",
      "We removed the large language model trained by Google boilerplate.",
    ),
  ).toBeNull();

  // 1. Final narration rejects injected Google boilerplate, drops its frames, and logs sanitized diagnostics.
  const trace = new DiagnosticTrace({ correlationId: "corr-boilerplate" });
  const closeFinal = vi.fn();
  const emittedFinal: Array<Int16Array> = [];
  await expect(
    narrateT3Result(
      "All checks are green.",
      async (callbacks) => ({
        close: closeFinal,
        sendRealtimeInput() {
          queueMicrotask(() => {
            callbacks.onmessage({
              serverContent: {
                outputTranscription: {
                  text: "I am a large language model, trained by Google.",
                },
                modelTurn: audio(55).serverContent.modelTurn,
              },
            });
            callbacks.onmessage(audio(56));
          });
        },
      }),
      new AbortController().signal,
      (frame) => emittedFinal.push(frame.data),
      trace,
      "req-boilerplate-final",
    ),
  ).rejects.toThrow(GeminiBoilerplateRejectedError);
  expect(emittedFinal).toEqual([]);
  expect(closeFinal).toHaveBeenCalledTimes(1);
  expect(
    trace
      .getEvents()
      .find(
        (ev) =>
          ev.stage === "audio_producer_interrupted" &&
          ev.details?.requestId === "req-boilerplate-final",
      )?.details,
  ).toMatchObject({
    mode: "final",
    reason: "boilerplate_rejected",
    boilerplateKind: "google_identity",
    emittedFrames: 0,
  });

  // 2. NarrationStream silently drops boilerplate on final results without crashing the stream.
  const speech = new GeminiNarrationTTS(
    async (callbacks) => ({
      close() {},
      sendRealtimeInput() {
        queueMicrotask(() => {
          callbacks.onmessage({
            serverContent: {
              outputTranscription: { text: "As an AI language model, I can't access local files." },
              modelTurn: audio(77).serverContent.modelTurn,
            },
          });
        });
      },
    }),
    {
      open: async (callbacks) => ({
        close() {},
        sendRealtimeInput() {
          queueMicrotask(() => {
            callbacks.onmessage(audio(3));
            callbacks.onmessage({
              serverContent: { outputTranscription: { text: "I heard you." } },
            });
            callbacks.onmessage({ serverContent: { generationComplete: true } });
          });
        },
      }),
      verify: async () => "I heard you.",
    },
  ).stream();
  try {
    speech.pushText("\u001eT3_HEARD\u001e\u001eT3_RESULT\u001eBuild succeeded.");
    speech.endInput();
    const first = (await speech.next()).value;
    expect(first).not.toBe(tts.SynthesizeStream.END_OF_STREAM);
    expect(first.frame.data).toEqual(Int16Array.of(3));
    expect((await speech.next()).value).toBe(tts.SynthesizeStream.END_OF_STREAM);
  } finally {
    speech.close();
  }

  // 3. Normal final narration passes cleanly when outputTranscription matches normal reply text.
  const normalFrames: Array<Int16Array> = [];
  await narrateT3Result(
    "The mobile icon fix is ready.",
    async (callbacks) => ({
      close() {},
      sendRealtimeInput() {
        queueMicrotask(() => {
          callbacks.onmessage({
            serverContent: {
              outputTranscription: { text: "The mobile icon fix is ready." },
              modelTurn: audio(42).serverContent.modelTurn,
            },
          });
          callbacks.onmessage({ serverContent: { generationComplete: true } });
        });
      },
    }),
    new AbortController().signal,
    (frame) => normalFrames.push(frame.data),
  );
  expect(normalFrames).toEqual([Int16Array.of(42)]);
});
