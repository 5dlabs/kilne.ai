import {
  createMemoryRealtimeConversationStorage,
  openRealtimeConversationRecord,
  type RealtimeConversationRecord,
  type RealtimeLiveKitRoomConnection,
  type RealtimeLiveKitRoomInput,
  type RealtimeVoiceDiagnostic,
  type RealtimeVoiceSocket,
} from "@t3tools/client-runtime/voice-conversation";
import {
  EnvironmentId,
  type ModelSelection,
  ProviderInstanceId,
  ThreadId,
} from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";

import type { SuperbotTalkState } from "./superbotTalk.logic";
import {
  startSuperbotTalk,
  type SuperbotTalkPorts,
  type SuperbotTalkTranscriptEntry,
} from "./superbotTalkConversation";

const ENV = EnvironmentId.make("env-mini");
const OTHER_ENV = EnvironmentId.make("env-other");
const THREAD = ThreadId.make("thread-superbot");
const OTHER_THREAD = ThreadId.make("thread-elsewhere");
const MODEL = {
  instanceId: ProviderInstanceId.make("codex"),
  model: "gpt-6.2-sol",
} as ModelSelection;
const NEXT_MODEL = {
  instanceId: ProviderInstanceId.make("claudeAgent"),
  model: "claude-haiku-5-5",
} as ModelSelection;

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

const ATTEMPT = "mt-id-1";
const roomReady = (patch: Record<string, unknown> = {}) => ({
  type: "room-ready",
  url: "wss://superbot-fixture.livekit.cloud",
  token: "room-scoped.fixture.jwt",
  threadId: THREAD,
  inputTrack: "t3-voice-input",
  outputTrack: "t3-voice-output",
  attemptId: ATTEMPT,
  selectedTransport: "livekit",
  effectiveTransport: "livekit",
  ...patch,
});
const providerEvent = (event: Record<string, unknown>) => ({ type: "provider-event", event });

/**
 * Synthetic providers only: a fake `/ws/voice-realtime` socket and a fake LiveKit room, driven
 * through the real shared engine. No network, microphone, ElevenLabs or LiveKit is touched.
 */
function synthetic(
  options: {
    readonly microphone?: boolean;
    readonly ticket?: "ok" | "fail";
    readonly mediaSocketUrl?: () => Promise<string>;
    readonly portsEnvironment?: EnvironmentId;
    readonly requireNamedAgent?: true;
    readonly record?: RealtimeConversationRecord;
  } = {},
) {
  let ids = 0;
  const sockets: FakeSocket[] = [];
  const states: SuperbotTalkState[] = [];
  const diagnostics: RealtimeVoiceDiagnostic[] = [];
  const transcript: SuperbotTalkTranscriptEntry[] = [];
  const room = {
    input: null as RealtimeLiveKitRoomInput | null,
    disconnects: 0,
    fences: 0,
    unfences: 0,
    resolve: (_connection: RealtimeLiveKitRoomConnection) => {},
  };
  const connection: RealtimeLiveKitRoomConnection = {
    disconnect: () => void (room.disconnects += 1),
    fenceOutput: () => void (room.fences += 1),
    unfenceOutput: () => void (room.unfences += 1),
    setMicMuted: () => undefined,
  };
  const ports = {
    environmentId: options.portsEnvironment ?? ENV,
    ...(options.requireNamedAgent ? { requireNamedAgent: true } : {}),
    requestMicrophone: vi.fn(async () => options.microphone ?? true),
    mediaSocketUrl:
      options.mediaSocketUrl ??
      vi.fn(async () => {
        if (options.ticket === "fail") throw new Error("ticket refused");
        return "wss://env.example/ws/voice-realtime?wsTicket=one-use";
      }),
    createSocket: vi.fn(() => {
      const socket = new FakeSocket();
      sockets.push(socket);
      return socket;
    }),
    connectRoom: vi.fn(
      (input: RealtimeLiveKitRoomInput, _signal: AbortSignal) =>
        new Promise<RealtimeLiveKitRoomConnection>((resolve) => {
          room.input = input;
          room.resolve = resolve;
        }),
    ),
    record:
      options.record ??
      openRealtimeConversationRecord(createMemoryRealtimeConversationStorage(), "t", () => 1),
    newId: () => `id-${++ids}`,
  } satisfies SuperbotTalkPorts;
  const session = startSuperbotTalk({
    target: { environmentId: ENV, threadId: THREAD, modelSelection: MODEL },
    ports,
    onState: (state) => states.push(state),
    onDiagnostic: (diagnostic) => diagnostics.push(diagnostic),
    onTranscript: (entry) => transcript.push(entry),
    reconnectPolicy: { initialDelayMs: 5, maxDelayMs: 5 },
  });
  return {
    ports,
    session,
    sockets,
    transcript,
    states,
    diagnostics,
    room,
    connection,
    socket: () => sockets[0]!,
    phase: () => states.at(-1)?.phase,
  };
}

/** Socket open, room granted and joined, provider session up: the engine is live. */
async function live(talk: ReturnType<typeof synthetic>) {
  await vi.waitFor(() => expect(talk.ports.createSocket).toHaveBeenCalled());
  talk.socket().onopen?.();
  talk.socket().receive(roomReady());
  talk.room.resolve(talk.connection);
  talk.socket().receive(providerEvent({ type: "session.created" }));
  talk.room.input?.onConnected();
  await vi.waitFor(() => expect(talk.phase()).toBe("listening"));
}

function speakTurn(socket: FakeSocket, itemId: string, transcript: string) {
  socket.receive(providerEvent({ type: "input_audio_buffer.committed", item_id: itemId }));
  socket.receive(
    providerEvent({
      type: "conversation.item.input_audio_transcription.completed",
      item_id: itemId,
      transcript,
    }),
  );
}

function reply(socket: FakeSocket, operationId: string, runId: string) {
  socket.receive({ type: "receipt", operationId, runId, status: "running", threadId: THREAD });
  socket.receive({
    type: "result",
    operationId,
    sourceRunId: runId,
    resultId: `voice-result:${runId}`,
    threadId: THREAD,
    threadTitle: "Kilne",
    status: "completed",
    text: "Deploy is green.",
  });
}

function startSpeaking(socket: FakeSocket, runId: string) {
  socket.receive(
    providerEvent({
      type: "response.created",
      response: { id: "resp-1", metadata: { t3: "say", t3ResultId: `voice-result:${runId}` } },
    }),
  );
  socket.receive(
    providerEvent({ type: "t3.audio.accepted", response_id: "resp-1", item_id: "a-1" }),
  );
  socket.receive(
    providerEvent({
      type: "response.audio_transcript.delta",
      response_id: "resp-1",
      item_id: "a-1",
      delta: "Deploy is green.",
    }),
  );
}

describe("startSuperbotTalk over the shared realtime engine", () => {
  it("binds the selected chat and model, then submits, replies, speaks and stops cleanly", async () => {
    const talk = synthetic();
    await vi.waitFor(() => expect(talk.ports.createSocket).toHaveBeenCalled());
    talk.socket().onopen?.();
    expect(talk.socket().sent).toEqual([
      {
        type: "start",
        threadId: THREAD,
        attemptId: ATTEMPT,
        modelSelection: MODEL,
        requiredTransport: "livekit",
      },
    ]);

    talk.socket().receive(roomReady());
    expect(talk.room.input).toMatchObject({
      url: "wss://superbot-fixture.livekit.cloud",
      token: "room-scoped.fixture.jwt",
      inputTrack: "t3-voice-input",
      outputTrack: "t3-voice-output",
    });
    talk.room.resolve(talk.connection);
    talk.socket().receive(providerEvent({ type: "session.created" }));
    // Provider session alone is not media proof: the room has not reported connected yet.
    expect(talk.phase()).toBe("connecting");
    talk.room.input?.onConnected();
    await vi.waitFor(() => expect(talk.phase()).toBe("listening"));

    speakTurn(talk.socket(), "u-1", "Check the deploy status.");
    expect(talk.socket().ofType("submit")).toEqual([
      {
        type: "submit",
        operationId: "mo-id-2",
        threadId: THREAD,
        text: "Check the deploy status.",
        modelSelection: MODEL,
      },
    ]);

    reply(talk.socket(), "mo-id-2", "run:1");
    expect(talk.socket().ofType("speak")).toEqual([
      { type: "speak", resultId: "voice-result:run:1", text: "Deploy is green." },
    ]);
    startSpeaking(talk.socket(), "run:1");
    expect(talk.phase()).toBe("speaking");
    talk
      .socket()
      .receive(
        providerEvent({ type: "response.done", response: { id: "resp-1", status: "completed" } }),
      );
    talk
      .socket()
      .receive(
        providerEvent({ type: "t3.playback.drained", response_id: "resp-1", confirmed: false }),
      );
    expect(talk.phase()).toBe("listening");

    talk.room.input?.onReconnecting?.();
    expect(talk.phase()).toBe("reconnecting");
    talk.room.input?.onReconnected?.();
    expect(talk.phase()).toBe("listening");

    talk.session.stop();
    talk.session.stop();
    expect(talk.socket().ofType("stop")).toHaveLength(1);
    expect(talk.socket().ofType("interrupt")).toEqual([]);
    expect(talk.room.disconnects).toBe(1);
    expect(talk.socket().closed).toBe(true);
    expect(talk.phase()).toBe("stopped");
  });

  it("sends a later spoken turn with the chat's newly selected model", async () => {
    const talk = synthetic();
    await live(talk);
    talk.session.setModelSelection(NEXT_MODEL);
    speakTurn(talk.socket(), "u-2", "Run the tests.");
    expect(talk.socket().ofType("submit").at(-1)).toMatchObject({ modelSelection: NEXT_MODEL });
    talk.session.stop();
  });

  it("interrupts a reply that is playing when the user stops, and fences its audio", async () => {
    const talk = synthetic();
    await live(talk);
    speakTurn(talk.socket(), "u-1", "Summarize the PR.");
    reply(talk.socket(), "mo-id-2", "run:1");
    startSpeaking(talk.socket(), "run:1");
    talk.session.stop();
    expect(talk.socket().ofType("interrupt")).toEqual([
      { type: "interrupt", reason: "manual-stop", responseId: "resp-1" },
    ]);
    expect(talk.room.fences).toBe(1);
    expect(talk.socket().ofType("stop")).toHaveLength(1);
  });

  it("ignores a reply from a run the chat never acknowledged, so nothing is spoken", async () => {
    const talk = synthetic();
    await live(talk);
    speakTurn(talk.socket(), "u-1", "What changed?");
    talk.socket().receive({
      type: "receipt",
      operationId: "mo-id-2",
      runId: "run:1",
      status: "running",
      threadId: THREAD,
    });
    talk.socket().receive({
      type: "result",
      operationId: "mo-id-2",
      sourceRunId: "run:someone-else",
      resultId: "voice-result:x",
      threadId: THREAD,
      threadTitle: "Kilne",
      status: "completed",
      text: "Not for you.",
    });
    expect(talk.socket().ofType("speak")).toEqual([]);
    talk.session.stop();
  });

  it("recovers a turn's reply in the next session for the same chat", async () => {
    const record = openRealtimeConversationRecord(
      createMemoryRealtimeConversationStorage(),
      "superbot-talk.env-mini",
      () => 1,
    );
    const first = synthetic({ record });
    await live(first);
    speakTurn(first.socket(), "u-1", "Run the unit tests.");
    first.socket().receive({
      type: "receipt",
      operationId: "mo-id-2",
      runId: "run:1",
      status: "running",
      threadId: THREAD,
    });
    first.session.stop();
    expect(record.pending()).toEqual(["mo-id-2"]);

    const second = synthetic({ record });
    await live(second);
    expect(second.socket().ofType("recover")).toEqual([
      { type: "recover", operationId: "mo-id-2", threadId: THREAD },
    ]);
    second.session.stop();
  });

  it("recovers nothing when no turn is pending", async () => {
    const talk = synthetic();
    await live(talk);
    expect(talk.socket().ofType("recover")).toEqual([]);
    talk.session.stop();
  });

  it.each([
    ["a direct ElevenLabs ready", { type: "ready", value: "provider-secret", threadId: THREAD }],
    ["a room for another chat", roomReady({ threadId: OTHER_THREAD })],
    ["a room from another attempt", roomReady({ attemptId: "mt-other" })],
    ["a room on a direct transport", roomReady({ effectiveTransport: "direct-elevenlabs" })],
  ])(
    "fails closed on %s without joining a room or opening a provider socket",
    async (_name, frame) => {
      const talk = synthetic();
      await vi.waitFor(() => expect(talk.ports.createSocket).toHaveBeenCalled());
      talk.socket().onopen?.();
      talk.socket().receive(frame);
      expect(talk.phase()).toBe("error");
      expect(talk.ports.connectRoom).not.toHaveBeenCalled();
      expect(talk.ports.createSocket).toHaveBeenCalledTimes(1);
      expect(talk.socket().closed).toBe(true);
    },
  );

  it("fails closed on an undecodable control frame", async () => {
    const talk = synthetic();
    await vi.waitFor(() => expect(talk.ports.createSocket).toHaveBeenCalled());
    talk.socket().onopen?.();
    talk.socket().onmessage?.({ data: "{not json" });
    expect(talk.phase()).toBe("error");
  });

  it("ends with an error when the server moves the session to another chat", async () => {
    const talk = synthetic();
    await live(talk);
    talk.socket().receive({ type: "target", threadId: OTHER_THREAD, title: "Elsewhere" });
    expect(talk.states.at(-1)).toEqual({
      phase: "error",
      error: "The voice session moved to a different chat.",
    });
    expect(talk.socket().ofType("stop")).toHaveLength(1);
    expect(talk.room.disconnects).toBe(1);
  });

  it("refuses ports for another environment before asking for the microphone", async () => {
    const talk = synthetic({ portsEnvironment: OTHER_ENV });
    await vi.waitFor(() => expect(talk.phase()).toBe("error"));
    expect(talk.ports.requestMicrophone).not.toHaveBeenCalled();
    expect(talk.ports.mediaSocketUrl).not.toHaveBeenCalled();
  });

  it("asks for no ticket when the microphone is refused", async () => {
    const talk = synthetic({ microphone: false });
    await vi.waitFor(() => expect(talk.phase()).toBe("error"));
    expect(talk.ports.mediaSocketUrl).not.toHaveBeenCalled();
  });

  it("opens no socket when the ticket is refused", async () => {
    const talk = synthetic({ ticket: "fail" });
    await vi.waitFor(() => expect(talk.phase()).toBe("error"));
    expect(talk.ports.createSocket).not.toHaveBeenCalled();
  });

  it("releases a room that finishes joining after the user stopped", async () => {
    const talk = synthetic();
    await vi.waitFor(() => expect(talk.ports.createSocket).toHaveBeenCalled());
    talk.socket().onopen?.();
    talk.socket().receive(roomReady());
    const [, signal] = talk.ports.connectRoom.mock.calls[0]!;
    talk.session.stop();
    expect(signal.aborted).toBe(true);
    talk.room.resolve(talk.connection);
    await vi.waitFor(() => expect(talk.room.disconnects).toBe(1));
    expect(talk.phase()).toBe("stopped");
  });

  it("stops before the socket exists without sending anything", async () => {
    const talk = synthetic();
    talk.session.stop();
    await Promise.resolve();
    expect(talk.ports.createSocket).not.toHaveBeenCalled();
    expect(talk.phase()).toBe("stopped");
  });

  it("ends with an error when the room drops mid-conversation", async () => {
    const talk = synthetic();
    await live(talk);
    talk.room.input?.onDisconnected();
    expect(talk.phase()).toBe("error");
    expect(talk.socket().closed).toBe(true);
  });

  it("supports Named LiveKit Talk with gemini-live diagnostics, audio playing, and skips recover", async () => {
    const record = openRealtimeConversationRecord(
      createMemoryRealtimeConversationStorage(),
      "superbot-talk.env-mini",
      () => 1,
    );
    record.remember("mo-pending", THREAD);
    const talk = synthetic({ record, requireNamedAgent: true });
    await vi.waitFor(() => expect(talk.ports.createSocket).toHaveBeenCalled());
    talk.socket().onopen?.();
    expect(talk.socket().ofType("start")[0]).toMatchObject({
      requiredTransport: "livekit",
      requireNamedAgent: true,
    });
    talk.socket().receive(
      roomReady({
        outputTrack: "roomio_audio",
        namedAgent: true,
        namedSpeechMode: "gemini-live",
      }),
    );
    expect(talk.room.input).toMatchObject({ outputTrack: "roomio_audio" });
    talk.room.resolve(talk.connection);
    talk.socket().receive(providerEvent({ type: "session.created" }));
    talk.room.input?.onConnected();
    await vi.waitFor(() => expect(talk.phase()).toBe("listening"));

    expect(talk.socket().ofType("recover")).toEqual([]);
    talk.room.input?.onAudioPlaying?.();
    expect(talk.diagnostics).toContainEqual(
      expect.objectContaining({
        effectiveTransport: "livekit",
        routeConfirmed: true,
        namedAgent: true,
        namedSpeechMode: "gemini-live",
        browserAudioPlaying: true,
      }),
    );

    talk.socket().receive(providerEvent({ type: "t3.named-ack" }));
    expect(talk.room.unfences).toBe(1);
    talk.session.stop();
  });

  it.each([
    ["legacy", roomReady()],
    ["fixture", roomReady({ namedAgent: true, namedSpeechMode: "fixture" })],
  ])("rejects %s room grants when Named Talk is required", async (_mode, grant) => {
    const talk = synthetic({ requireNamedAgent: true });
    await vi.waitFor(() => expect(talk.ports.createSocket).toHaveBeenCalled());
    talk.socket().onopen?.();
    talk.socket().receive(grant);
    expect(talk.ports.connectRoom).not.toHaveBeenCalled();
    expect(talk.states.at(-1)).toMatchObject({
      phase: "error",
      error: expect.stringContaining("Gemini Live"),
    });
  });

  it("fails closed on room reconnecting during Named LiveKit Talk", async () => {
    const talk = synthetic();
    await vi.waitFor(() => expect(talk.ports.createSocket).toHaveBeenCalled());
    talk.socket().onopen?.();
    talk.socket().receive(
      roomReady({
        outputTrack: "roomio_audio",
        namedAgent: true,
        namedSpeechMode: "google-split",
      }),
    );
    talk.room.resolve(talk.connection);
    talk.socket().receive(providerEvent({ type: "session.created" }));
    talk.room.input?.onConnected();
    await vi.waitFor(() => expect(talk.phase()).toBe("listening"));

    talk.room.input?.onReconnecting?.();
    expect(talk.room.fences).toBe(1);
    expect(talk.states.at(-1)).toEqual({
      phase: "error",
      error: "Named Talk disconnected. Start a new Talk session.",
    });
    expect(talk.socket().closed).toBe(true);
  });

  it("surfaces the owner-approval verification code and secure proof-key fallback messages from mediaSocketUrl", async () => {
    const approvalError = Object.assign(
      new Error(
        "Approve Named Talk for this device on your Mac in Settings → Connections (code ABCD-EFGH).",
      ),
      { _tag: "NamedTalkOwnerApprovalRequiredError", name: "NamedTalkOwnerApprovalRequiredError" },
    );
    const approvalTalk = synthetic({
      mediaSocketUrl: vi.fn(async () => {
        throw approvalError;
      }),
    });
    await vi.waitFor(() =>
      expect(approvalTalk.states.at(-1)).toEqual({
        phase: "error",
        error:
          "Approve Named Talk for this device on your Mac in Settings → Connections (code ABCD-EFGH).",
      }),
    );

    const unavailableError = Object.assign(
      new Error("This device cannot create a hardware-backed proof key for paired Named Talk."),
      { _tag: "NamedTalkProofKeyUnavailableError", name: "NamedTalkProofKeyUnavailableError" },
    );
    const fallbackTalk = synthetic({
      mediaSocketUrl: vi.fn(async () => {
        throw unavailableError;
      }),
    });
    await vi.waitFor(() =>
      expect(fallbackTalk.states.at(-1)).toEqual({
        phase: "error",
        error: "This device cannot create a hardware-backed proof key for paired Named Talk.",
      }),
    );
  });

  describe("Named Talk as one permanent session", () => {
    const namedGrant = (talkSessionId: string) =>
      roomReady({
        outputTrack: "roomio_audio",
        namedAgent: true,
        namedSpeechMode: "gemini-live",
        talkSessionId,
      });
    async function namedLive(talk: ReturnType<typeof synthetic>, index: number) {
      await vi.waitFor(() => expect(talk.sockets.length).toBeGreaterThan(index));
      const socket = talk.sockets[index]!;
      socket.onopen?.();
      socket.receive(namedGrant(`talk-${index}`));
      talk.room.resolve(talk.connection);
      socket.receive(providerEvent({ type: "session.created" }));
      talk.room.input?.onConnected();
    }
    const neverErrored = (talk: ReturnType<typeof synthetic>) =>
      talk.states.every((state) => state.phase !== "error" && state.error === null);

    it("forwards named transcript lines to the phone", async () => {
      const talk = synthetic({ requireNamedAgent: true });
      await namedLive(talk, 0);
      await vi.waitFor(() => expect(talk.phase()).toBe("listening"));
      talk.sockets[0]!.receive(
        providerEvent({
          type: "t3.named-transcript.user",
          item_id: "turn-1",
          transcript: "Is the deploy green?",
          confirmed: true,
        }),
      );
      talk.sockets[0]!.receive(
        providerEvent({
          type: "t3.named-transcript.assistant",
          item_id: "run-1",
          transcript: "Yes, deploy is green.",
          confirmed: true,
        }),
      );
      expect(talk.transcript).toEqual([
        { id: "user:turn-1", role: "user", text: "Is the deploy green?", final: true },
        { id: "assistant:run-1", role: "assistant", text: "Yes, deploy is green.", final: true },
      ]);
      talk.session.stop();
    });

    it("reconnects with a fresh ticket after a forced socket close, without an error", async () => {
      const talk = synthetic({ requireNamedAgent: true });
      await namedLive(talk, 0);
      await vi.waitFor(() => expect(talk.phase()).toBe("listening"));
      talk.sockets[0]!.onclose?.({ code: 1006, wasClean: false });
      expect(talk.phase()).toBe("reconnecting");
      await namedLive(talk, 1);
      await vi.waitFor(() => expect(talk.phase()).toBe("listening"));
      expect(talk.ports.mediaSocketUrl).toHaveBeenCalledTimes(2);
      expect(talk.sockets[1]!.ofType("start")[0]).toMatchObject({ resumeTalkSessionId: "talk-0" });
      expect(neverErrored(talk)).toBe(true);
      talk.session.stop();
      expect(talk.phase()).toBe("stopped");
    });

    it("reconnects after a LiveKit room drop, without an error", async () => {
      const talk = synthetic({ requireNamedAgent: true });
      await namedLive(talk, 0);
      await vi.waitFor(() => expect(talk.phase()).toBe("listening"));
      talk.room.input?.onDisconnected();
      expect(talk.phase()).toBe("reconnecting");
      await namedLive(talk, 1);
      await vi.waitFor(() => expect(talk.phase()).toBe("listening"));
      expect(neverErrored(talk)).toBe(true);
      talk.session.stop();
    });

    it("surfaces a permanent ticket refusal during reconnect", async () => {
      let calls = 0;
      const talk = synthetic({
        requireNamedAgent: true,
        mediaSocketUrl: vi.fn(async () => {
          calls += 1;
          if (calls === 1) return "wss://env.example/ws/voice-realtime?wsTicket=one-use";
          throw Object.assign(new Error("Approve Named Talk for this device on your Mac."), {
            name: "NamedTalkOwnerApprovalRequiredError",
          });
        }),
      });
      await namedLive(talk, 0);
      await vi.waitFor(() => expect(talk.phase()).toBe("listening"));
      talk.sockets[0]!.onclose?.({ code: 1006 });
      await vi.waitFor(() =>
        expect(talk.states.at(-1)).toEqual({
          phase: "error",
          error: "Approve Named Talk for this device on your Mac.",
        }),
      );
    });
  });
});
