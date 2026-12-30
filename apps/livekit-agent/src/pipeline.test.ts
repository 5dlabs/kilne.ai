import { ProviderInstanceId } from "@t3tools/contracts";
import { initializeLogger, llm, tts } from "@livekit/agents";
import { AudioFrame } from "@livekit/rtc-node";
import { describe, expect, it } from "vite-plus/test";
import { resolveSpeechProviderConfig } from "./config.ts";
import { DiagnosticTrace } from "./diagnostics.ts";
import {
  createSpeechProviders,
  FixtureSTT,
  FixtureTTS,
  MeteredSpeechBlockedError,
} from "./speechProviders.ts";
import { FixtureT3ThreadClient } from "./t3Client.ts";
import { T3ThreadLLM } from "./t3Llm.ts";

initializeLogger({ pretty: false, level: "silent" });

describe("Synthetic conversation pipeline (fixture speech + fixture T3)", () => {
  it("rejects removed ElevenLabs speech provider and blocks metered Google speech until authorized", () => {
    expect(() =>
      resolveSpeechProviderConfig({
        T3_SPEECH_PROVIDER: "elevenlabs",
      }),
    ).toThrow(/Unsupported speech provider "elevenlabs"/);
    expect(() =>
      createSpeechProviders({
        provider: "google-split",
        allowMeteredSpeech: false,
        fixtureFrameIntervalMs: 10,
      }),
    ).toThrow(MeteredSpeechBlockedError);
  });

  it("runs one utterance -> one T3 turn -> incremental streamed reply -> spoken PCM frames, then interrupts cleanly", async () => {
    let completedTurnCount = 0;
    let resolveTurn2Settled!: () => void;
    const turn2Settled = new Promise<void>((resolve) => {
      resolveTurn2Settled = resolve;
    });
    const diagnostics = new DiagnosticTrace({
      correlationId: "corr-synthetic-e2e",
      roomName: "synthetic-room-1",
      threadId: "thread-voice-1",
      sink: (ev) => {
        if (ev.stage === "t3_run_completed") {
          completedTurnCount += 1;
          if (completedTurnCount >= 2) {
            resolveTurn2Settled();
          }
        }
      },
    });

    const t3Client = new FixtureT3ThreadClient({
      authorizedThreadIds: new Set(["thread-voice-1"]),
      threadModelSelection: {
        instanceId: ProviderInstanceId.make("anthropic-primary"),
        model: "claude-sonnet-4-6",
      },
      diagnostics,
      replyBuilder: (text, turnIndex) =>
        turnIndex === 1
          ? {
              chunks: ["Hello from T3. ", `You said: ${text}. `, "Done."],
              chunkDelayMs: 10,
            }
          : {
              chunks: [
                "Long turn part one. ",
                "Long turn part two. ",
                "Long turn part three. ",
                "Long turn part four. ",
                "Long turn part five.",
              ],
              chunkDelayMs: 45,
            },
    });

    const speechBundle = createSpeechProviders(
      resolveSpeechProviderConfig({ T3_SPEECH_PROVIDER: "fixture" }, "fixture", 15),
      diagnostics,
      {
        scriptedUtterances: ["Check status on T3", "Tell me a very long story"],
        minFramesPerSegment: 4,
      },
    );
    expect(speechBundle.provider).toBe("fixture");
    expect(speechBundle.metered).toBe(false);

    const fixtureStt = speechBundle.stt as FixtureSTT;
    const fixtureTts = speechBundle.tts as FixtureTTS;
    const t3Llm = new T3ThreadLLM({
      client: t3Client,
      threadId: "thread-voice-1",
      diagnostics,
    });

    const silentFrame = AudioFrame.create(24_000, 1, 480);
    const recognized = await fixtureStt.recognize(silentFrame);
    const utterance1 = recognized.alternatives?.[0]?.text ?? "";
    expect(utterance1).toBe("Check status on T3");

    const chatCtx1 = llm.ChatContext.empty();
    chatCtx1.addMessage({ role: "user", content: utterance1 });

    const llmStream1 = t3Llm.chat({ chatCtx: chatCtx1 });
    const ttsStream1 = fixtureTts.stream();

    const streamedDeltas1: string[] = [];
    const pumpLlmToTts1 = (async () => {
      for await (const chunk of llmStream1) {
        const text = chunk.delta?.content;
        if (text) {
          streamedDeltas1.push(text);
          ttsStream1.pushText(text);
        }
      }
      ttsStream1.flush();
      ttsStream1.endInput();
    })();

    const audioFrames1: AudioFrame[] = [];
    for await (const packet of ttsStream1) {
      if (packet === tts.SynthesizeStream.END_OF_STREAM) break;
      audioFrames1.push(packet.frame);
    }
    await pumpLlmToTts1;

    expect(t3Client.submittedTurns.length).toBe(1);
    expect(streamedDeltas1.length).toBe(3);
    expect(streamedDeltas1.join("")).toContain("Check status on T3");
    expect(audioFrames1.length).toBeGreaterThanOrEqual(4);
    expect(t3Llm.model).toBe("claude-sonnet-4-6");
    expect(t3Llm.provider).toBe("t3:anthropic-primary");

    const turn1RunId = t3Client.submittedTurns[0]!.runId;
    const chatCtx2 = llm.ChatContext.empty();
    chatCtx2.addMessage({ role: "user", content: "Tell me a very long story" });

    const llmStream2 = t3Llm.chat({ chatCtx: chatCtx2 });
    const ttsStream2 = fixtureTts.stream();

    const streamedDeltas2: string[] = [];
    const pumpLlmToTts2 = (async () => {
      for await (const chunk of llmStream2) {
        const text = chunk.delta?.content;
        if (text) {
          streamedDeltas2.push(text);
          ttsStream2.pushText(text);
          ttsStream2.flush();
        }
      }
      ttsStream2.endInput();
    })();

    const audioFrames2: AudioFrame[] = [];
    for await (const packet of ttsStream2) {
      if (packet === tts.SynthesizeStream.END_OF_STREAM) break;
      audioFrames2.push(packet.frame);
      if (audioFrames2.length >= 2) {
        diagnostics.record("interruption_requested", {
          runId: t3Llm.currentActiveRunId ?? undefined,
          details: { reason: "test_barge_in" },
        });
        ttsStream2.close();
        llmStream2.close();
        break;
      }
    }
    await pumpLlmToTts2;
    await turn2Settled;

    const turn2RunId = t3Client.submittedTurns[1]!.runId;
    expect(turn2RunId).not.toBe(turn1RunId);
    expect(audioFrames2.length).toBe(2);
    expect(streamedDeltas2.length).toBeLessThan(5);
    expect(t3Client.wasRunCancelled(turn1RunId)).toBe(false);
    expect(t3Client.wasRunCancelled(turn2RunId)).toBe(true);
    expect(t3Client.cancelCommands).toEqual([
      {
        threadId: "thread-voice-1",
        runId: turn2RunId,
        commandType: "run.interrupt",
      },
    ]);

    await t3Llm.aclose();
    await t3Client.close();
    diagnostics.record("room_closed", { details: { clean: true } });

    const stages = diagnostics.getEvents().map((e) => e.stage);
    expect(stages).toContain("stt_transcript_final");
    expect(stages).toContain("t3_turn_submitted");
    expect(stages).toContain("t3_run_created");
    expect(stages).toContain("t3_delta_received");
    expect(stages).toContain("tts_first_audio_frame");
    expect(stages).toContain("interruption_requested");
    expect(stages).toContain("t3_run_cancel_dispatched");
    expect(stages).toContain("room_closed");
  });
});
