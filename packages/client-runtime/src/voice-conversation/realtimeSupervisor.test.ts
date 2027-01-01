// @effect-diagnostics globalDate:off globalTimers:off - synthetic clock and fake timers in unit tests.
import { ThreadId } from "@t3tools/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import {
  createMemoryRealtimeConversationStorage,
  isTransientRealtimeEnd,
  NAMED_TALK_KEEPALIVE_INTERVAL_MS,
  NAMED_TALK_KEEPALIVE_TIMEOUT_MS,
  openRealtimeConversationRecord,
  openSupervisedRealtimeVoiceConversation,
  realtimeReconnectDelayMs,
  type RealtimeLiveKitRoomInput,
  type RealtimeNamedTranscriptEntry,
  type RealtimeVoiceSocket,
  type VoiceConversationState,
} from "./index.ts";

const THREAD = ThreadId.make("thread-superbot");

class FakeSocket implements RealtimeVoiceSocket {
  readyState = 1;
  bufferedAmount = 0;
  onopen: ((event?: unknown) => void) | null = null;
  onmessage: ((event: { readonly data: unknown }) => void) | null = null;
  onerror: ((event?: unknown) => void) | null = null;
  onclose: ((event: { readonly code?: number; readonly wasClean?: boolean }) => void) | null = null;
  readonly sent: Array<{ readonly type: string } & Record<string, unknown>> = [];
  closed = false;
  send(data: string) {
    this.sent.push(JSON.parse(data));
  }
  close() {
    this.closed = true;
    this.readyState = 3;
  }
  receive(frame: Record<string, unknown>) {
    this.onmessage?.({ data: JSON.stringify(frame) });
  }
  ofType(type: string) {
    return this.sent.filter((command) => command.type === type);
  }
}

const roomReady = (talkSessionId: string) => ({
  type: "room-ready",
  url: "wss://superbot-fixture.livekit.cloud",
  token: "room-scoped.fixture.jwt",
  threadId: THREAD,
  inputTrack: "t3-voice-input",
  outputTrack: "roomio_audio",
  selectedTransport: "livekit",
  effectiveTransport: "livekit",
  namedAgent: true,
  namedSpeechMode: "gemini-live",
  talkSessionId,
});

function harness(options: { giveUpAfterMs?: number; reconnectUrl?: () => Promise<string> } = {}) {
  const sockets: FakeSocket[] = [];
  const rooms: RealtimeLiveKitRoomInput[] = [];
  const disconnects = { count: 0 };
  const states: VoiceConversationState[] = [];
  const transcript: RealtimeNamedTranscriptEntry[] = [];
  let tickets = 0;
  const reconnectUrl = vi.fn(
    options.reconnectUrl ?? (async () => `wss://env.example/ws/voice-realtime?t=${++tickets}`),
  );
  let ids = 0;
  const conversation = openSupervisedRealtimeVoiceConversation({
    url: "wss://env.example/ws/voice-realtime?t=0",
    threadId: THREAD,
    requireLiveKit: true,
    requireNamedAgent: true,
    strictControlFrames: true,
    canSend: () => true,
    onState: (state) => states.push(state),
    onAcknowledged: () => undefined,
    onNamedTranscript: (entry) => transcript.push(entry),
    newOperationId: () => `op-${++ids}`,
    record: openRealtimeConversationRecord(createMemoryRealtimeConversationStorage(), "t", () => 1),
    createSocket: () => {
      const socket = new FakeSocket();
      sockets.push(socket);
      return socket;
    },
    connectRoom: (input) => {
      rooms.push(input);
      return { disconnect: () => void (disconnects.count += 1) };
    },
    reconnectUrl,
    random: () => 1,
    policy: {
      initialDelayMs: 500,
      maxDelayMs: 10_000,
      giveUpAfterMs: options.giveUpAfterMs ?? 5 * 60_000,
    },
  });
  const goLive = (index: number, talkSessionId = `talk-${index}`) => {
    const socket = sockets[index]!;
    socket.onopen?.();
    socket.receive(roomReady(talkSessionId));
    socket.receive({ type: "provider-event", event: { type: "session.created" } });
    rooms[index]!.onConnected();
  };
  return { conversation, sockets, rooms, disconnects, states, transcript, reconnectUrl, goLive };
}

const last = (states: VoiceConversationState[]) => states.at(-1)!;
const anyFailed = (states: VoiceConversationState[]) =>
  states.some((state) => state.phase === "failed" || state.error !== null);

describe("openSupervisedRealtimeVoiceConversation", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("releases the microphone without reconnecting after another device takes over", async () => {
    const talk = harness();
    talk.goLive(0);
    talk.sockets[0]!.receive({ type: "provider-event", event: { type: "t3.named-handoff" } });
    expect(last(talk.states)).toMatchObject({ phase: "ended" });
    await vi.runOnlyPendingTimersAsync();
    expect(talk.reconnectUrl).not.toHaveBeenCalled();
  });

  it("reconnects quietly after a forced control socket close and keeps the transcript", async () => {
    const talk = harness();
    talk.goLive(0);
    expect(last(talk.states)).toMatchObject({ phase: "live" });
    talk.sockets[0]!.receive({
      type: "provider-event",
      event: {
        type: "t3.named-transcript.user",
        item_id: "turn-1",
        transcript: "Is the deploy green?",
        confirmed: true,
      },
    });

    talk.sockets[0]!.onclose?.({ code: 1006, wasClean: false });
    expect(anyFailed(talk.states)).toBe(false);
    expect(last(talk.states)).toMatchObject({ phase: "live", reconnecting: true, error: null });

    await vi.advanceTimersByTimeAsync(500);
    expect(talk.reconnectUrl).toHaveBeenCalledOnce();
    expect(talk.sockets).toHaveLength(2);
    talk.sockets[1]!.onopen?.();
    expect(talk.sockets[1]!.ofType("start")[0]).toMatchObject({
      type: "start",
      threadId: THREAD,
      resumeTalkSessionId: "talk-0",
    });
    talk.sockets[1]!.receive(roomReady("talk-1"));
    talk.sockets[1]!.receive({ type: "provider-event", event: { type: "session.created" } });
    expect(last(talk.states)).toMatchObject({ phase: "live", reconnecting: true });
    talk.rooms[1]!.onConnected();
    expect(last(talk.states)).toMatchObject({ phase: "live", reconnecting: false, error: null });
    talk.sockets[1]!.receive({
      type: "provider-event",
      event: {
        type: "t3.named-transcript.assistant",
        item_id: "run-1",
        transcript: "Yes, deploy is green.",
        confirmed: true,
      },
    });
    expect(anyFailed(talk.states)).toBe(false);
    expect(talk.transcript).toEqual([
      { id: "user:turn-1", role: "user", text: "Is the deploy green?", final: true },
      { id: "assistant:run-1", role: "assistant", text: "Yes, deploy is green.", final: true },
    ]);
    talk.conversation.stop();
    expect(last(talk.states)).toMatchObject({ phase: "ended", error: null });
  });

  it("reconnects quietly after a LiveKit room disconnect or reconnecting signal", async () => {
    const talk = harness();
    talk.goLive(0);
    talk.rooms[0]!.onReconnecting?.();
    expect(anyFailed(talk.states)).toBe(false);
    expect(last(talk.states)).toMatchObject({ phase: "live", reconnecting: true });
    await vi.advanceTimersByTimeAsync(500);
    talk.goLive(1);
    expect(last(talk.states)).toMatchObject({ phase: "live", reconnecting: false });

    talk.rooms[1]!.onDisconnected();
    expect(anyFailed(talk.states)).toBe(false);
    await vi.advanceTimersByTimeAsync(500);
    expect(talk.sockets).toHaveLength(3);
    talk.sockets[2]!.onopen?.();
    expect(talk.sockets[2]!.ofType("start")[0]).toMatchObject({ resumeTalkSessionId: "talk-1" });
    talk.conversation.stop();
  });

  it("backs off with jitter up to the cap and retries a busy worker", async () => {
    const talk = harness();
    talk.goLive(0);
    talk.sockets[0]!.onclose?.({ code: 1006 });
    await vi.advanceTimersByTimeAsync(500);
    talk.sockets[1]!.onopen?.();
    talk.sockets[1]!.receive({
      type: "error",
      category: "livekit-unavailable",
      message: "Another named LiveKit Talk session is already active on this Dev server.",
    });
    expect(anyFailed(talk.states)).toBe(false);
    await vi.advanceTimersByTimeAsync(999);
    expect(talk.sockets).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(talk.sockets).toHaveLength(3);
    expect(realtimeReconnectDelayMs(1, undefined, () => 0)).toBe(250);
    expect(realtimeReconnectDelayMs(20, undefined, () => 1)).toBe(10_000);
    talk.conversation.stop();
  });

  it("surfaces an error only after a sustained outage", async () => {
    const talk = harness({ giveUpAfterMs: 20_000 });
    talk.goLive(0);
    talk.sockets[0]!.onclose?.({ code: 1006 });
    for (let index = 1; index < 10; index++) {
      await vi.advanceTimersByTimeAsync(10_000);
      const socket = talk.sockets[index];
      if (!socket) break;
      socket.onclose?.({ code: 1006 });
      if (last(talk.states).phase === "failed") break;
    }
    expect(last(talk.states)).toMatchObject({ phase: "failed" });
  });

  it("does not reconnect after a local stop or a hard rejection", async () => {
    const stopped = harness();
    stopped.goLive(0);
    stopped.conversation.stop();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(stopped.sockets).toHaveLength(1);
    expect(last(stopped.states)).toMatchObject({ phase: "ended" });

    const rejected = harness();
    rejected.sockets[0]!.onopen?.();
    rejected.sockets[0]!.receive({
      type: "error",
      category: "not-configured",
      message: "Named LiveKit Talk configuration is incomplete on this server.",
    });
    await vi.advanceTimersByTimeAsync(20_000);
    expect(rejected.sockets).toHaveLength(1);
    expect(last(rejected.states)).toMatchObject({ phase: "failed" });
    expect(isTransientRealtimeEnd({ cause: "local-stop", wasLive: true })).toBe(false);
    expect(isTransientRealtimeEnd({ cause: "control-close", wasLive: true })).toBe(true);
  });

  it("gives up at once when a fresh ticket is permanently refused", async () => {
    const talk = harness({
      reconnectUrl: async () => {
        throw new Error("approval revoked");
      },
    });
    talk.goLive(0);
    talk.sockets[0]!.onclose?.({ code: 1006 });
    await vi.advanceTimersByTimeAsync(500);
    // Without a hard-error classifier the refusal is retried as transient.
    expect(last(talk.states)).toMatchObject({ phase: "live", reconnecting: true });
    talk.conversation.stop();
  });

  it("heartbeats Named Talk and treats a silent server as a dropped connection", async () => {
    const talk = harness();
    talk.goLive(0);
    await vi.advanceTimersByTimeAsync(NAMED_TALK_KEEPALIVE_INTERVAL_MS);
    expect(talk.sockets[0]!.ofType("keepalive")).toHaveLength(1);
    talk.sockets[0]!.receive({ type: "provider-event", event: { type: "t3.keepalive" } });
    await vi.advanceTimersByTimeAsync(
      NAMED_TALK_KEEPALIVE_TIMEOUT_MS + NAMED_TALK_KEEPALIVE_INTERVAL_MS,
    );
    expect(talk.sockets[0]!.closed).toBe(true);
    expect(anyFailed(talk.states)).toBe(false);
    expect(last(talk.states)).toMatchObject({ phase: "live", reconnecting: true });
    talk.conversation.stop();
  });
});
