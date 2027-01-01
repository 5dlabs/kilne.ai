/* oxlint-disable t3code/no-mock-soup-in-tests -- pre-existing Kilne test suite; TODO migrate away from vi.mock */
import type { PreparedConnection } from "@t3tools/client-runtime/connection";
import {
  INITIAL_VOICE_CONVERSATION_STATE,
  type VoiceConversationState,
} from "@t3tools/client-runtime/voice-conversation";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

type CapturedSession = {
  readonly threadId: ThreadId;
  readonly attemptId: string | undefined;
  readonly onState: (state: VoiceConversationState) => void;
  readonly onAcknowledged: () => void;
  readonly onNamedTurnSettled: () => void;
  readonly onReplySpeaking: (speaking: boolean) => void;
  readonly onDiagnostic: (diagnostic: {
    readonly attemptId: string;
    readonly stage?: "control" | "named-dispatch";
    readonly effectiveTransport?: "livekit";
    readonly routeConfirmed?: boolean;
  }) => void;
  readonly onTarget: (threadId: ThreadId, title: string) => void;
  readonly onTransport: (transport: "direct" | "livekit") => void;
  readonly onInputLevel: (level: number) => void;
  readonly onRoomConnection: (room: {
    readonly disconnect: () => void;
    readonly setSpeakerMuted?: (muted: boolean) => void;
  }) => void;
  readonly playback: {
    readonly enqueue: (turnId: string, samples: Float32Array) => void;
    readonly clear: (turnId?: string) => number;
  };
  readonly stopCalls: number;
};

const captured: Array<CapturedSession> = [];
const createdGainNodes: Array<{ gain: { value: number } }> = [];
let scheduledBufferCount = 0;
let oscillatorStartCount = 0;

vi.mock("./pcmWorklet.ts?worker&url", () => ({ default: "mock://pcm-worklet.js" }));
vi.mock("./runEnvironmentSpeech", () => ({
  runEnvironmentSpeech: async () => "ws://127.0.0.1:13773/ws/voice-realtime?wsTicket=redacted",
}));
vi.mock("./voiceConversationConsent", () => ({
  bindVoiceConversationGrant: () => () => true,
  readVoiceAcknowledgement: () => "sound",
}));
vi.mock("./elevenRealtimeConversation", () => ({
  openElevenRealtimeConversation: (input: {
    readonly threadId: ThreadId;
    readonly attemptId?: string;
    readonly onState: (state: VoiceConversationState) => void;
    readonly onAcknowledged: () => void;
    readonly onNamedTurnSettled?: () => void;
    readonly onReplySpeaking?: (speaking: boolean) => void;
    readonly onDiagnostic?: CapturedSession["onDiagnostic"];
    readonly onTarget?: CapturedSession["onTarget"];
    readonly onTransport?: CapturedSession["onTransport"];
    readonly onInputLevel?: CapturedSession["onInputLevel"];
    readonly onRoomConnection?: CapturedSession["onRoomConnection"];
    readonly playback: CapturedSession["playback"];
  }) => {
    const entry: {
      -readonly [K in keyof CapturedSession]: CapturedSession[K];
    } = {
      threadId: input.threadId,
      attemptId: input.attemptId,
      onState: input.onState,
      onAcknowledged: input.onAcknowledged,
      onNamedTurnSettled: input.onNamedTurnSettled ?? (() => undefined),
      onReplySpeaking: input.onReplySpeaking ?? (() => undefined),
      onDiagnostic: input.onDiagnostic ?? (() => undefined),
      onTarget: input.onTarget ?? (() => undefined),
      onTransport: input.onTransport ?? (() => undefined),
      onInputLevel: input.onInputLevel ?? (() => undefined),
      onRoomConnection: input.onRoomConnection ?? (() => undefined),
      playback: input.playback,
      stopCalls: 0,
    };
    captured.push(entry);
    return {
      feed: () => undefined,
      // Intentionally simulate an async-closing transport that does NOT fire `ended` synchronously.
      stop: () => {
        entry.stopCalls += 1;
      },
      selectThread: () => undefined,
      setThreadModelSelection: () => undefined,
      setMicMuted: () => undefined,
      interrupt: () => undefined,
    };
  },
}));

import { mapSnapshotToVoiceAgentStatus } from "../components/superbot/superbotSurfaceStore";
import {
  getVoiceConversationLevels,
  getVoiceConversationSnapshot,
  setVoiceConversationSpeakerMuted,
  startVoiceConversation,
  stopVoiceConversation,
} from "./voiceConversation";

class FakeAudioContext {
  state: AudioContextState = "running";
  currentTime = 1;
  destination = {};
  audioWorklet = { addModule: async () => undefined };
  resume = async () => undefined;
  close = async () => {
    this.state = "closed";
  };
  createGain() {
    const node = {
      gain: { value: 1 },
      connect: () => node,
      disconnect: () => undefined,
    };
    createdGainNodes.push(node);
    return node;
  }
  createOscillator() {
    return {
      frequency: { value: 0 },
      connect: () => ({ connect: () => undefined }),
      start: () => {
        oscillatorStartCount += 1;
      },
      stop: () => undefined,
      addEventListener: () => undefined,
    };
  }
  createBuffer(_channels: number, length: number) {
    const data = new Float32Array(length);
    return { getChannelData: () => data };
  }
  createBufferSource() {
    return {
      buffer: null as unknown,
      connect: () => undefined,
      start: () => {
        scheduledBufferCount += 1;
      },
      stop: () => undefined,
      disconnect: () => undefined,
    };
  }
  createMediaStreamSource() {
    return { connect: () => undefined };
  }
}

class FakeAudioWorkletNode {
  port = {
    onmessage: null as ((event: MessageEvent) => void) | null,
    postMessage: () => undefined,
    close: () => undefined,
  };
  connect() {}
  disconnect() {}
}

describe("voiceConversation reconnect and stale first-session isolation", () => {
  const originalAudioContext = globalThis.AudioContext;
  const originalAudioWorkletNode = globalThis.AudioWorkletNode;
  const originalNavigator = globalThis.navigator;
  const originalLocalStorage = globalThis.localStorage;

  beforeEach(() => {
    captured.length = 0;
    createdGainNodes.length = 0;
    scheduledBufferCount = 0;
    oscillatorStartCount = 0;
    vi.stubGlobal("AudioContext", FakeAudioContext);
    vi.stubGlobal("AudioWorkletNode", FakeAudioWorkletNode);
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => {
        store.set(key, value);
      },
      removeItem: (key: string) => {
        store.delete(key);
      },
    });
    vi.stubGlobal("navigator", {
      mediaDevices: {
        getUserMedia: async () => ({
          getTracks: () => [
            {
              stop: () => undefined,
              addEventListener: () => undefined,
              enabled: true,
            },
          ],
          getAudioTracks: () => [{ enabled: true }],
        }),
      },
    });
  });

  afterEach(() => {
    stopVoiceConversation();
    vi.stubGlobal("AudioContext", originalAudioContext);
    vi.stubGlobal("AudioWorkletNode", originalAudioWorkletNode);
    vi.stubGlobal("navigator", originalNavigator);
    vi.stubGlobal("localStorage", originalLocalStorage);
  });

  it("ignores stale first-session state, diagnostic, target, ack, meter, and audio events after Stop → Talk starts a second session", async () => {
    const environmentId = EnvironmentId.make("env:reconnect-fixture");
    const superbotThreadId = ThreadId.make("thread:superbot-durable");
    const staleTaskThreadId = ThreadId.make("thread:stale-task");
    const prepared = { environmentId } as unknown as PreparedConnection;

    // 1. Start session #1 on the durable Super Thread.
    await startVoiceConversation({
      prepared,
      environmentId,
      grantId: "grant-1",
      microphoneId: "",
      realtimeThreadId: superbotThreadId,
      requireNamedAgent: true,
    });
    expect(captured).toHaveLength(1);
    const first = captured[0]!;
    first.onTarget(superbotThreadId, "Superbot");
    first.onTransport("livekit");
    first.onState({ ...INITIAL_VOICE_CONVERSATION_STATE, phase: "live" });
    expect(getVoiceConversationSnapshot()?.phase).toBe("live");
    expect(getVoiceConversationSnapshot()?.attemptId).toBe(first.attemptId);

    // 2. Click Stop (even with an async-closing transport) and immediately click Talk again.
    stopVoiceConversation();
    expect(first.stopCalls).toBe(1);

    await startVoiceConversation({
      prepared,
      environmentId,
      grantId: "grant-1",
      microphoneId: "",
      realtimeThreadId: superbotThreadId,
      requireNamedAgent: true,
    });
    expect(captured).toHaveLength(2);
    const second = captured[1]!;
    expect(second.threadId).toBe(superbotThreadId);
    expect(second.attemptId).not.toBe(first.attemptId);

    second.onTarget(superbotThreadId, "Superbot");
    second.onTransport("livekit");
    second.onDiagnostic({
      attemptId: second.attemptId!,
      effectiveTransport: "livekit",
      routeConfirmed: true,
    });
    second.onInputLevel(0.42);
    second.onState({
      ...INITIAL_VOICE_CONVERSATION_STATE,
      phase: "live",
      speaking: { text: "Second session answer.", priority: "reply" },
    });

    const beforeStale = getVoiceConversationSnapshot();
    const audioScheduledBeforeStale = scheduledBufferCount;
    const ackTonesBeforeStale = oscillatorStartCount;

    // 3. Deliver a battery of stale first-session events AFTER session #2 is live.
    first.onState({ ...INITIAL_VOICE_CONVERSATION_STATE, phase: "ended" });
    first.onState({
      ...INITIAL_VOICE_CONVERSATION_STATE,
      phase: "failed",
      error: { reason: "connection", message: "Stale session #1 closed." },
    });
    first.onDiagnostic({
      attemptId: first.attemptId!,
      stage: "control",
    });
    first.onTarget(staleTaskThreadId, "Stale Task");
    first.onTransport("direct");
    first.onAcknowledged();
    first.onInputLevel(0.0);
    first.playback.enqueue("stale-turn-1", new Float32Array(480));

    // 4. Assert session #2 is completely unaffected in state, target, transport, diagnostic, meters, and audio.
    const afterStale = getVoiceConversationSnapshot();
    expect(afterStale).toEqual(beforeStale);
    expect(afterStale?.phase).toBe("live");
    expect(afterStale?.attemptId).toBe(second.attemptId);
    expect(afterStale?.realtimeTarget?.threadId).toBe(superbotThreadId);
    expect(afterStale?.realtimeTransport).toBe("livekit");
    expect(afterStale?.realtimeDiagnostic?.attemptId).toBe(second.attemptId);
    expect(afterStale?.speaking?.text).toBe("Second session answer.");
    expect(getVoiceConversationLevels().inputLevel).toBe(0.42);
    expect(scheduledBufferCount).toBe(audioScheduledBeforeStale);
    expect(oscillatorStartCount).toBe(ackTonesBeforeStale);
  });

  it("locally mutes and unmutes playback gain, LiveKit room audio, and ack tones without stopping Talk", async () => {
    const environmentId = EnvironmentId.make("env-speaker-mute");
    const superbotThreadId = ThreadId.make("thread-superbot-speaker");
    const prepared = {} as PreparedConnection;

    await startVoiceConversation({
      prepared,
      environmentId,
      grantId: "grant-speaker",
      microphoneId: "",
      realtimeThreadId: superbotThreadId,
      requireNamedAgent: true,
    });
    expect(captured).toHaveLength(1);
    const session = captured[0]!;
    const roomSpeakerMuted = vi.fn<(muted: boolean) => void>();

    session.onState({
      ...INITIAL_VOICE_CONVERSATION_STATE,
      phase: "live",
    });
    expect(getVoiceConversationSnapshot()?.speakerMuted).toBe(false);
    expect(createdGainNodes[0]?.gain.value).toBe(1);

    // Muting before LiveKit room connects updates gain & snapshot immediately,
    // suppresses ack chime, and applies to the room once connected.
    setVoiceConversationSpeakerMuted(true);
    expect(getVoiceConversationSnapshot()?.speakerMuted).toBe(true);
    expect(getVoiceConversationSnapshot()?.phase).toBe("live");
    expect(createdGainNodes[0]?.gain.value).toBe(0);

    const oscBeforeAck = oscillatorStartCount;
    session.onAcknowledged();
    expect(oscillatorStartCount).toBe(oscBeforeAck);

    session.onRoomConnection({
      disconnect: () => undefined,
      setSpeakerMuted: roomSpeakerMuted,
    });
    expect(roomSpeakerMuted).toHaveBeenCalledWith(true);

    // Unmuting restores playback gain and unmutes the LiveKit room without ending Talk.
    setVoiceConversationSpeakerMuted(false);
    expect(getVoiceConversationSnapshot()?.speakerMuted).toBe(false);
    expect(getVoiceConversationSnapshot()?.phase).toBe("live");
    expect(createdGainNodes[0]?.gain.value).toBe(1);
    expect(roomSpeakerMuted).toHaveBeenLastCalledWith(false);
    expect(session.stopCalls).toBe(0);
  });

  it("clears Thinking when a Named Talk turn settles and tracks LiveKit remote speaking state", async () => {
    const environmentId = EnvironmentId.make("env-named-lifecycle");
    const superbotThreadId = ThreadId.make("thread-superbot-named");
    const prepared = {} as PreparedConnection;

    await startVoiceConversation({
      prepared,
      environmentId,
      grantId: "grant-named-lifecycle",
      microphoneId: "",
      realtimeThreadId: superbotThreadId,
      requireNamedAgent: true,
    });
    const session = captured[0]!;
    session.onState({
      ...INITIAL_VOICE_CONVERSATION_STATE,
      phase: "live",
    });
    expect(mapSnapshotToVoiceAgentStatus(getVoiceConversationSnapshot())).toBe("listening");

    // Server accepted the user turn -> Thinking
    session.onAcknowledged();
    expect(getVoiceConversationSnapshot()?.acknowledged).toBe(true);
    expect(mapSnapshotToVoiceAgentStatus(getVoiceConversationSnapshot())).toBe("thinking");

    // Gemini Live speaks a short plan/progress update while T3 is still working -> Speaking, then back to Thinking
    session.onReplySpeaking(true);
    expect(mapSnapshotToVoiceAgentStatus(getVoiceConversationSnapshot())).toBe("speaking");
    expect(getVoiceConversationLevels().outputLevel).toBeGreaterThan(0);
    session.onReplySpeaking(false);
    expect(mapSnapshotToVoiceAgentStatus(getVoiceConversationSnapshot())).toBe("thinking");
    expect(getVoiceConversationLevels().outputLevel).toBe(0);

    // T3 turn settles (t3.named-run / t3.named-interrupted) -> acknowledged clears so UI returns to Listening
    session.onNamedTurnSettled();
    expect(getVoiceConversationSnapshot()?.acknowledged).toBe(false);
    expect(mapSnapshotToVoiceAgentStatus(getVoiceConversationSnapshot())).toBe("listening");

    // Final audio plays -> Speaking -> settles cleanly back to Listening
    session.onReplySpeaking(true);
    expect(mapSnapshotToVoiceAgentStatus(getVoiceConversationSnapshot())).toBe("speaking");
    session.onReplySpeaking(false);
    expect(mapSnapshotToVoiceAgentStatus(getVoiceConversationSnapshot())).toBe("listening");
  });
});
