// @effect-diagnostics globalDate:off - synthetic clock values in unit tests.
import { ThreadId, type VoiceRealtimeEvent } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import {
  createMemoryRealtimeConversationStorage,
  createRealtimeVoiceTimeline,
  openRealtimeConversationRecord,
  openRealtimeVoiceConversation,
  type RealtimeLiveKitRoomConnection,
  type RealtimeLiveKitRoomInput,
  type RealtimeVoiceSocket,
  type VoiceConversationState,
} from "./index.ts";

class FakeRealtimeSocket implements RealtimeVoiceSocket {
  readyState = 1;
  bufferedAmount = 0;
  onopen: ((event?: unknown) => void) | null = null;
  onmessage: ((event: { readonly data: unknown }) => void) | null = null;
  onerror: ((event?: unknown) => void) | null = null;
  onclose: ((event: { readonly code?: number; readonly wasClean?: boolean }) => void) | null = null;
  readonly sent: Array<unknown> = [];
  closed = false;

  send(data: string) {
    this.sent.push(JSON.parse(data));
  }

  close() {
    this.closed = true;
    this.readyState = 3;
  }

  receive(frame: VoiceRealtimeEvent | Record<string, unknown>) {
    this.onmessage?.({ data: JSON.stringify(frame) });
  }

  receiveRaw(data: string) {
    this.onmessage?.({ data });
  }
}

describe("openRealtimeVoiceConversation (shared platform-neutral engine)", () => {
  const threadId = ThreadId.make("thread-mobile-superbot");

  it("drives full LiveKit-only mobile turn-routing lifecycle without playback or DOM globals", async () => {
    const control = new FakeRealtimeSocket();
    const createSocket = vi.fn(() => control);
    const states: Array<VoiceConversationState> = [];
    const acknowledged = vi.fn();
    const transportSeen = vi.fn();
    const targetSeen = vi.fn();
    const diagnosticSeen = vi.fn();
    const timelineEvents: Array<Record<string, unknown>> = [];
    const timeline = createRealtimeVoiceTimeline(() => 1000, "attempt-mobile-1", {
      log: (entry) => timelineEvents.push(entry),
    });

    const disconnect = vi.fn(async () => undefined);
    const fenceOutput = vi.fn();
    const unfenceOutput = vi.fn();
    const setMicMuted = vi.fn(async () => undefined);
    let capturedRoomInput: RealtimeLiveKitRoomInput | undefined;
    const roomReadyDeferred = Promise.withResolvers<RealtimeLiveKitRoomConnection>();

    const record = openRealtimeConversationRecord(
      createMemoryRealtimeConversationStorage(),
      "mobile-talk-test",
      () => 10_000,
    );

    const session = openRealtimeVoiceConversation({
      url: "wss://t3.invalid/ws/voice-realtime?ticket=test",
      threadId,
      attemptId: "attempt-mobile-1",
      requireLiveKit: true,
      strictControlFrames: true,
      canSend: () => true,
      onState: (state) => states.push(state),
      onAcknowledged: acknowledged,
      onTransport: transportSeen,
      onTarget: targetSeen,
      onDiagnostic: diagnosticSeen,
      newOperationId: () => "op-mobile-1",
      record,
      timeline,
      createSocket,
      connectRoom: (roomInput) => {
        capturedRoomInput = roomInput;
        return roomReadyDeferred.promise;
      },
    });

    control.onopen?.();
    expect(control.sent).toEqual([
      { type: "start", threadId, attemptId: "attempt-mobile-1", requiredTransport: "livekit" },
    ]);

    // Server provisions LiveKit room + bound target thread.
    control.receive({
      type: "room-ready",
      url: "wss://fixture.livekit.cloud",
      token: "lk.fixture.jwt",
      threadId,
      inputTrack: "t3-voice-input",
      outputTrack: "t3-voice-output",
      attemptId: "attempt-mobile-1",
      selectedTransport: "livekit",
      effectiveTransport: "livekit",
      sdkReady: true,
      bridgeReady: true,
    });
    control.receive({ type: "target", threadId, title: "Superbot" });

    expect(transportSeen).toHaveBeenCalledWith("livekit");
    expect(targetSeen).toHaveBeenCalledWith(threadId, "Superbot");
    expect(diagnosticSeen).toHaveBeenCalledWith({
      attemptId: "attempt-mobile-1",
      selectedTransport: "livekit",
      effectiveTransport: "livekit",
      routeConfirmed: true,
    });
    expect(capturedRoomInput?.url).toBe("wss://fixture.livekit.cloud");
    expect(capturedRoomInput?.token).toBe("lk.fixture.jwt");

    // Mute toggled before async connectRoom resolves must be applied upon resolution.
    session.setMicMuted(true);

    // Provider session.created alone does not go live until LiveKit room connects.
    control.receive({ type: "provider-event", event: { type: "session.created" } });
    expect(states.at(-1)?.phase ?? "connecting").toBe("connecting");

    roomReadyDeferred.resolve({ disconnect, fenceOutput, unfenceOutput, setMicMuted });
    await Promise.resolve();
    await Promise.resolve();
    expect(setMicMuted).toHaveBeenCalledWith(true);

    capturedRoomInput!.onConnected();
    expect(states.at(-1)?.phase).toBe("live");

    // Spoken turn -> submit -> receipt -> result -> speak -> audio accepted -> drained.
    control.receive({
      type: "provider-event",
      event: { type: "input_audio_buffer.speech_started", item_id: "item-u1" },
    });
    expect(states.at(-1)?.userSpeaking).toBe(true);

    control.receive({
      type: "provider-event",
      event: { type: "input_audio_buffer.committed", item_id: "item-u1" },
    });
    control.receive({
      type: "provider-event",
      event: {
        type: "conversation.item.input_audio_transcription.completed",
        item_id: "item-u1",
        transcript: "Check the deploy status.",
      },
    });
    expect(control.sent).toContainEqual({
      type: "submit",
      operationId: "op-mobile-1",
      threadId,
      text: "Check the deploy status.",
    });

    control.receive({
      type: "receipt",
      operationId: "op-mobile-1",
      runId: "run:mobile:1",
      status: "running",
      threadId,
    });
    expect(acknowledged).toHaveBeenCalledTimes(1);

    control.receive({
      type: "result",
      operationId: "op-mobile-1",
      sourceRunId: "run:mobile:1",
      resultId: "voice-result:run:mobile:1",
      threadId,
      threadTitle: "Superbot",
      status: "completed",
      text: "Deploy is green.",
    });
    expect(unfenceOutput).toHaveBeenCalledTimes(1);
    expect(control.sent).toContainEqual({
      type: "speak",
      resultId: "voice-result:run:mobile:1",
      text: "Deploy is green.",
    });

    control.receive({
      type: "provider-event",
      event: {
        type: "response.created",
        response: {
          id: "resp-m1",
          metadata: { t3: "say", t3ResultId: "voice-result:run:mobile:1" },
        },
      },
    });
    control.receive({
      type: "provider-event",
      event: {
        type: "t3.audio.accepted",
        response_id: "resp-m1",
        item_id: "item-a1",
        content_index: 0,
      },
    });
    control.receive({
      type: "provider-event",
      event: {
        type: "response.audio_transcript.delta",
        response_id: "resp-m1",
        item_id: "item-a1",
        delta: "Deploy is green.",
      },
    });
    expect(states.at(-1)?.speaking).toEqual({
      text: "Deploy is green.",
      priority: "reply",
      recovered: false,
    });

    control.receive({
      type: "provider-event",
      event: { type: "response.done", response: { id: "resp-m1", status: "completed" } },
    });
    control.receive({
      type: "provider-event",
      event: { type: "t3.playback.drained", response_id: "resp-m1", confirmed: false },
    });
    expect(states.at(-1)?.speaking).toBeNull();

    // Reconnecting/reconnected truthfulness.
    capturedRoomInput!.onReconnecting?.();
    expect(states.at(-1)).toMatchObject({ phase: "live", reconnecting: true });
    capturedRoomInput!.onReconnected?.();
    expect(states.at(-1)).toMatchObject({ phase: "live", reconnecting: false });

    // Clean, idempotent stop.
    session.stop();
    session.stop();
    expect(fenceOutput).toHaveBeenCalledTimes(1);
    expect(disconnect).toHaveBeenCalledTimes(1);
    expect(control.closed).toBe(true);
    expect(control.sent.filter((cmd) => (cmd as { type?: string }).type === "stop")).toHaveLength(
      1,
    );
    expect(states.at(-1)).toMatchObject({ phase: "ended", error: null, speaking: null });
    expect(createSocket).toHaveBeenCalledTimes(1);
    expect(timelineEvents.some((entry) => entry.stage === "room-reconnecting")).toBe(true);
    expect(timelineEvents.some((entry) => entry.stage === "room-reconnected")).toBe(true);
  });

  it("supports LiveKit interrupt and turn-ledger recovery across reconnect", () => {
    const storage = createMemoryRealtimeConversationStorage();
    let now = 20_000;
    const record1 = openRealtimeConversationRecord(storage, "mobile-recover", () => now);
    const control1 = new FakeRealtimeSocket();
    const fenceOutput = vi.fn();
    let roomInput1: RealtimeLiveKitRoomInput | undefined;

    const session1 = openRealtimeVoiceConversation({
      url: "wss://t3.invalid/ws/voice-realtime?ticket=1",
      threadId,
      requireLiveKit: true,
      canSend: () => true,
      onState: () => undefined,
      onAcknowledged: () => undefined,
      newOperationId: () => "op-pending-1",
      record: record1,
      createSocket: () => control1,
      connectRoom: (input) => {
        roomInput1 = input;
        return { disconnect: vi.fn(), fenceOutput, unfenceOutput: vi.fn() };
      },
    });

    control1.onopen?.();
    control1.receive({
      type: "room-ready",
      url: "wss://fixture.livekit.cloud",
      token: "lk.jwt.1",
      threadId,
      inputTrack: "t3-voice-input",
      outputTrack: "t3-voice-output",
      effectiveTransport: "livekit",
    });
    control1.receive({ type: "provider-event", event: { type: "session.created" } });
    roomInput1!.onConnected();

    // User speaks a turn; connection drops before reply arrives.
    control1.receive({
      type: "provider-event",
      event: { type: "input_audio_buffer.committed", item_id: "u1" },
    });
    control1.receive({
      type: "provider-event",
      event: {
        type: "conversation.item.input_audio_transcription.completed",
        item_id: "u1",
        transcript: "Run the unit tests.",
      },
    });
    control1.receive({
      type: "receipt",
      operationId: "op-pending-1",
      runId: "run:r1",
      status: "running",
      threadId,
    });
    session1.stop();
    expect(record1.pending()).toEqual(["op-pending-1"]);

    // Second session reconnects and recovers the pending operation automatically.
    now += 5_000;
    const record2 = openRealtimeConversationRecord(storage, "mobile-recover", () => now);
    const control2 = new FakeRealtimeSocket();
    const states2: Array<VoiceConversationState> = [];
    const fence2 = vi.fn();
    let roomInput2: RealtimeLiveKitRoomInput | undefined;

    const session2 = openRealtimeVoiceConversation({
      url: "wss://t3.invalid/ws/voice-realtime?ticket=2",
      threadId,
      requireLiveKit: true,
      canSend: () => true,
      onState: (state) => states2.push(state),
      onAcknowledged: () => undefined,
      newOperationId: () => "op-next",
      record: record2,
      createSocket: () => control2,
      connectRoom: (input) => {
        roomInput2 = input;
        return { disconnect: vi.fn(), fenceOutput: fence2, unfenceOutput: vi.fn() };
      },
    });

    control2.onopen?.();
    control2.receive({
      type: "room-ready",
      url: "wss://fixture.livekit.cloud",
      token: "lk.jwt.2",
      threadId,
      inputTrack: "t3-voice-input",
      outputTrack: "t3-voice-output",
      effectiveTransport: "livekit",
    });
    control2.receive({ type: "provider-event", event: { type: "session.created" } });
    roomInput2!.onConnected();

    expect(control2.sent).toContainEqual({
      type: "recover",
      operationId: "op-pending-1",
      threadId,
    });

    control2.receive({
      type: "receipt",
      operationId: "op-pending-1",
      runId: "run:r1",
      status: "completed",
      threadId,
    });
    control2.receive({
      type: "result",
      operationId: "op-pending-1",
      sourceRunId: "run:r1",
      resultId: "voice-result:run:r1",
      threadId,
      threadTitle: "Superbot",
      status: "completed",
      text: "All unit tests passed.",
    });
    control2.receive({
      type: "provider-event",
      event: {
        type: "response.created",
        response: {
          id: "resp-rec-1",
          metadata: { t3: "say", t3ResultId: "voice-result:run:r1" },
        },
      },
    });
    control2.receive({
      type: "provider-event",
      event: {
        type: "t3.audio.accepted",
        response_id: "resp-rec-1",
        item_id: "item-rec-1",
      },
    });
    expect(states2.at(-1)?.speaking).toEqual({
      text: "",
      priority: "reply",
      recovered: true,
    });

    // Interrupting while speaking fences output and sends `{ type: "interrupt" }`.
    session2.interrupt("manual-stop");
    expect(fence2).toHaveBeenCalledTimes(1);
    expect(control2.sent).toContainEqual({
      type: "interrupt",
      reason: "manual-stop",
      responseId: "resp-rec-1",
    });
    expect(states2.at(-1)?.speaking).toBeNull();
    // Cut-off reply is marked manual and never stays pending for replay.
    expect(record2.pending()).toEqual([]);

    session2.stop();
  });

  it("fails closed on direct ElevenLabs ready, mismatched attemptId/threadId, non-livekit transport, and strict undecodable frames", () => {
    const runFailCase = (
      frame: Record<string, unknown> | string,
      options?: { readonly strictControlFrames?: boolean; readonly attemptId?: string },
    ) => {
      const control = new FakeRealtimeSocket();
      const createSocket = vi.fn(() => control);
      const states: Array<VoiceConversationState> = [];
      const connectRoom = vi.fn();

      openRealtimeVoiceConversation({
        url: "wss://t3.invalid/ws/voice-realtime",
        threadId,
        attemptId: options?.attemptId ?? "attempt-expected",
        requireLiveKit: true,
        strictControlFrames: options?.strictControlFrames ?? true,
        canSend: () => true,
        onState: (state) => states.push(state),
        onAcknowledged: () => undefined,
        newOperationId: () => "op-1",
        record: openRealtimeConversationRecord(
          createMemoryRealtimeConversationStorage(),
          "fail-closed",
          () => 10_000,
        ),
        createSocket,
        connectRoom,
      });

      control.onopen?.();
      if (typeof frame === "string") control.receiveRaw(frame);
      else control.receive(frame);

      expect(connectRoom).not.toHaveBeenCalled();
      expect(createSocket).toHaveBeenCalledTimes(1);
      expect(control.closed).toBe(true);
      return states.at(-1);
    };

    // 1. Direct ElevenLabs `ready` rejected when `requireLiveKit: true`.
    expect(
      runFailCase({
        type: "ready",
        value: "ek_direct",
        threadId,
        attemptId: "attempt-expected",
        effectiveTransport: "direct-elevenlabs",
      }),
    ).toMatchObject({
      phase: "failed",
      error: { message: "Realtime voice requires LiveKit transport." },
    });

    // 2. Mismatched attemptId on `room-ready`.
    expect(
      runFailCase({
        type: "room-ready",
        url: "wss://fixture.livekit.cloud",
        token: "lk.jwt",
        threadId,
        inputTrack: "t3-voice-input",
        outputTrack: "t3-voice-output",
        attemptId: "attempt-different",
        effectiveTransport: "livekit",
      }),
    ).toMatchObject({
      phase: "failed",
      error: { message: "The voice session answered for a different attempt." },
    });

    // 3. Mismatched threadId on `room-ready`.
    expect(
      runFailCase({
        type: "room-ready",
        url: "wss://fixture.livekit.cloud",
        token: "lk.jwt",
        threadId: ThreadId.make("thread-other"),
        inputTrack: "t3-voice-input",
        outputTrack: "t3-voice-output",
        attemptId: "attempt-expected",
        effectiveTransport: "livekit",
      }),
    ).toMatchObject({
      phase: "failed",
      error: { message: "The voice thread changed." },
    });

    // 4. Non-livekit effectiveTransport on `room-ready`.
    expect(
      runFailCase({
        type: "room-ready",
        url: "wss://fixture.livekit.cloud",
        token: "lk.jwt",
        threadId,
        inputTrack: "t3-voice-input",
        outputTrack: "t3-voice-output",
        attemptId: "attempt-expected",
        effectiveTransport: "direct-elevenlabs",
      }),
    ).toMatchObject({
      phase: "failed",
      error: { message: "Realtime voice requires LiveKit transport." },
    });

    // 5. Undecodable control frame with `strictControlFrames: true`.
    expect(runFailCase("not-valid-json", { strictControlFrames: true })).toMatchObject({
      phase: "failed",
      error: { message: "The voice conversation sent an unrecognized control frame." },
    });
  });

  it("disconnects a late-resolving async LiveKit room if stopped before connectRoom settles, and fails on rejection", async () => {
    // Case A: stop() wins race against pending connectRoom promise.
    const controlA = new FakeRealtimeSocket();
    const deferredA = Promise.withResolvers<RealtimeLiveKitRoomConnection>();
    const lateDisconnect = vi.fn(async () => undefined);
    const statesA: Array<VoiceConversationState> = [];

    const sessionA = openRealtimeVoiceConversation({
      url: "wss://t3.invalid/ws/voice-realtime",
      threadId,
      requireLiveKit: true,
      canSend: () => true,
      onState: (state) => statesA.push(state),
      onAcknowledged: () => undefined,
      newOperationId: () => "op-a",
      record: openRealtimeConversationRecord(
        createMemoryRealtimeConversationStorage(),
        "race-a",
        () => 10_000,
      ),
      createSocket: () => controlA,
      connectRoom: () => deferredA.promise,
    });

    controlA.onopen?.();
    controlA.receive({
      type: "room-ready",
      url: "wss://fixture.livekit.cloud",
      token: "lk.jwt",
      threadId,
      inputTrack: "t3-voice-input",
      outputTrack: "t3-voice-output",
      effectiveTransport: "livekit",
    });

    sessionA.stop();
    expect(statesA.at(-1)?.phase).toBe("ended");

    deferredA.resolve({ disconnect: lateDisconnect });
    await Promise.resolve();
    await Promise.resolve();
    expect(lateDisconnect).toHaveBeenCalledTimes(1);

    // Case B: connectRoom promise rejects.
    const controlB = new FakeRealtimeSocket();
    const statesB: Array<VoiceConversationState> = [];

    openRealtimeVoiceConversation({
      url: "wss://t3.invalid/ws/voice-realtime",
      threadId,
      requireLiveKit: true,
      canSend: () => true,
      onState: (state) => statesB.push(state),
      onAcknowledged: () => undefined,
      newOperationId: () => "op-b",
      record: openRealtimeConversationRecord(
        createMemoryRealtimeConversationStorage(),
        "race-b",
        () => 10_000,
      ),
      createSocket: () => controlB,
      connectRoom: async () => {
        throw new Error("Native audio session failed.");
      },
    });

    controlB.onopen?.();
    controlB.receive({
      type: "room-ready",
      url: "wss://fixture.livekit.cloud",
      token: "lk.jwt",
      threadId,
      inputTrack: "t3-voice-input",
      outputTrack: "t3-voice-output",
      effectiveTransport: "livekit",
    });

    await Promise.resolve();
    await Promise.resolve();
    expect(statesB.at(-1)).toMatchObject({
      phase: "failed",
      error: { message: "Native audio session failed." },
    });
    expect(controlB.closed).toBe(true);
  });
});
