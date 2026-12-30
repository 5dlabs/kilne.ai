import { ComputerSpaceDataViewerMessage } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import type { ComputerSpaceDecodedFrame } from "./computerSpaceTypes";
import {
  type ComputerSpaceRoomFrame,
  type ComputerSpaceRoomInput,
  openComputerSpaceWebRtcSession,
} from "./computerSpaceWebRtcSession";

const decodeSent = Schema.decodeUnknownSync(Schema.fromJsonString(ComputerSpaceDataViewerMessage));
const SESSION = "session-1";
const source = {} as HTMLVideoElement;
const click = { type: "pointer_down", x: 1279, y: 0, button: "left" } as const;

class FakeSocket {
  onmessage: ((event: MessageEvent) => void) | null = null;
  onclose: ((event: CloseEvent) => void) | null = null;
  closeCount = 0;
  close() {
    this.closeCount += 1;
  }
}

/** Opens a session and lets the signalling reply reach the fake room. */
async function openSession(ready: Record<string, unknown> = {}) {
  const socket = new FakeSocket();
  const sent: ComputerSpaceDataViewerMessage[] = [];
  const frames: ComputerSpaceDecodedFrame[] = [];
  const phases: string[] = [];
  const ends: Array<{ detail: string; code?: number }> = [];
  const rooms: ComputerSpaceRoomInput[] = [];
  const closeRoom = vi.fn();
  let publishResult: () => Promise<void> = () => Promise.resolve();

  const session = openComputerSpaceWebRtcSession({
    url: "ws://127.0.0.1/ws/computer-space/webrtc",
    WebSocketImpl: function FakeWebSocket() {
      return socket;
    } as unknown as typeof WebSocket,
    loadRoom: async () => (input) => {
      rooms.push(input);
      return {
        publish: (payload) => {
          sent.push(decodeSent(new TextDecoder().decode(payload)));
          return publishResult();
        },
        close: closeRoom,
      };
    },
    ownerDocument: () => ({}) as Document,
    startTimeoutMs: 1_000,
    onLive: () => phases.push("live"),
    onInterrupted: () => phases.push("interrupted"),
    onFrame: (frame) => frames.push(frame),
    onEnded: (end) => ends.push(end),
  });
  socket.onmessage?.({
    data: JSON.stringify({
      type: "webrtc_ready",
      sessionId: SESSION,
      url: "wss://project.livekit.cloud",
      token: "token",
      publisherIdentity: "publisher",
      canOperate: true,
      ...ready,
    }),
  } as MessageEvent);
  await vi.advanceTimersByTimeAsync(0);

  const room = () => rooms[0]!;
  const receive = (message: object) =>
    room().onState(new TextEncoder().encode(JSON.stringify({ sessionId: SESSION, ...message })));
  return {
    session,
    socket,
    sent,
    inputs: () => sent.filter((message) => message.type === "input"),
    frames,
    phases,
    ends,
    rooms,
    closeRoom,
    room,
    receive,
    failPublishing: () => {
      publishResult = () => Promise.reject(new Error("not permitted"));
    },
    stallPublishing: () => {
      publishResult = () => new Promise(() => {});
    },
    state: (tick: number, geometry = { epoch: 0, widthPx: 1280, heightPx: 800 }) =>
      receive({ type: "state", tick, geometry }),
    frame: (width = 1280, height = 800) =>
      room().onFrame({ source, width, height } satisfies ComputerSpaceRoomFrame),
  };
}

describe("openComputerSpaceWebRtcSession", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("refuses input until this connection has both a frame and a state, then names what the user saw", async () => {
    const t = await openSession();
    t.room().onVideo();
    expect(t.phases).toEqual(["live"]);
    expect(t.session.sendInput(click)).toBe(false);
    t.frame();
    expect(t.session.sendInput(click)).toBe(false);
    t.state(7, { epoch: 3, widthPx: 1280, heightPx: 800 });

    expect(t.session.sendInput(click)).toBe(true);
    expect(t.session.sendInput({ type: "text", text: "hi" })).toBe(true);
    expect(t.inputs()).toEqual([
      {
        type: "input",
        sessionId: SESSION,
        sequence: 0,
        observedTick: 7,
        geometryEpoch: 3,
        events: [
          {
            kind: "pointer",
            phase: "down",
            button: "left",
            x_normalized: 1,
            y_normalized: 0,
            modifiers: [],
          },
        ],
      },
      expect.objectContaining({ sequence: 1, events: [{ kind: "text_commit", text: "hi" }] }),
    ]);
  });

  it("never publishes for a view-only viewer, and stops when the publisher says view_only", async () => {
    const viewer = await openSession({ canOperate: false });
    viewer.frame();
    viewer.state(1);
    expect(viewer.session.sendInput(click)).toBe(false);
    viewer.session.releaseInput();
    expect(viewer.sent).toEqual([]);

    const revoked = await openSession();
    revoked.frame();
    revoked.state(1);
    expect(revoked.session.sendInput(click)).toBe(true);
    revoked.receive({ type: "input_result", sequence: 0, status: "rejected", code: "view_only" });
    revoked.state(2);
    expect(revoked.session.sendInput(click)).toBe(false);
    expect(revoked.sent.map((message) => message.type)).toEqual(["heartbeat", "input"]);
  });

  it("maps against the desktop size when video is scaled down, and blocks the pointer across a reshape", async () => {
    const t = await openSession();
    t.frame(640, 400);
    t.state(1);
    // The state alone corrects the size: a still desktop may send no second frame.
    expect(t.frames.at(-1)).toMatchObject({ width: 1280, height: 800 });
    expect(t.session.sendInput(click)).toBe(true);

    t.state(2, { epoch: 1, widthPx: 1080, heightPx: 1920 });
    expect(t.session.sendInput(click)).toBe(false);
    t.frame(1080, 1920);
    expect(t.session.sendInput(click)).toBe(true);
    expect(t.inputs().at(-1)).toMatchObject({ geometryEpoch: 1, observedTick: 2 });
  });

  it("ignores older ticks and other sessions, heartbeats per state, and refuses input once state goes stale", async () => {
    const t = await openSession();
    t.frame();
    t.state(5);
    t.state(4);
    t.receive({
      type: "state",
      sessionId: "other",
      tick: 9,
      geometry: { epoch: 9, widthPx: 1, heightPx: 1 },
    });
    expect(t.sent).toEqual([{ type: "heartbeat", sessionId: SESSION, observedTick: 5 }]);

    await vi.advanceTimersByTimeAsync(2_501);
    expect(t.session.sendInput(click)).toBe(false);
    t.state(6);
    expect(t.session.sendInput(click)).toBe(true);
  });

  it("releases everything when a button release is refused locally or by the desktop", async () => {
    const t = await openSession();
    const up = { type: "pointer_up", x: 0, y: 0, button: "left" } as const;
    t.frame();
    t.state(1);
    t.session.sendInput(up);
    t.receive({ type: "input_result", sequence: 0, status: "delivered" });
    expect(t.sent.at(-1)?.type).toBe("input");

    t.session.sendInput(up);
    t.receive({ type: "input_result", sequence: 1, status: "rejected", code: "stale_observation" });
    expect(t.sent.at(-1)).toEqual({ type: "release_all", sessionId: SESSION });

    await vi.advanceTimersByTimeAsync(2_501);
    const before = t.sent.length;
    expect(t.session.sendInput(up)).toBe(false);
    expect(t.sent.slice(before)).toEqual([{ type: "release_all", sessionId: SESSION }]);
  });

  it("drops pointer moves but not clicks when packets back up, and splits long pastes on characters", async () => {
    const t = await openSession();
    t.frame();
    t.state(1);
    expect(t.session.sendInput({ type: "text", text: `${"a".repeat(1_999)}😀b` })).toBe(true);
    const texts = t.inputs().map((message) => message.events[0]);
    expect(texts).toEqual([
      { kind: "text_commit", text: "a".repeat(1_999) },
      { kind: "text_commit", text: "😀b" },
    ]);

    await vi.advanceTimersByTimeAsync(0);
    t.stallPublishing();
    const move = { type: "pointer_move", x: 1, y: 1 } as const;
    const accepted = Array.from({ length: 20 }, () => t.session.sendInput(move));
    expect(accepted.filter(Boolean)).toHaveLength(8);
    expect(t.session.sendInput(click)).toBe(true);
  });

  it("holds input through a room reconnect until a new frame arrives", async () => {
    const t = await openSession();
    t.room().onVideo();
    t.frame();
    t.state(1);
    t.room().onInterrupted();
    expect(t.session.sendInput(click)).toBe(false);
    t.state(2);
    t.room().onRestored();
    t.frame();
    expect(t.session.sendInput(click)).toBe(false);
    t.state(3);
    expect(t.session.sendInput(click)).toBe(true);
    t.room().onInterrupted();
    t.room().onRestored();
    t.state(4);
    expect(t.phases).toEqual(["live", "interrupted", "live", "interrupted", "live"]);
    expect(t.session.sendInput(click)).toBe(false);
    t.frame();
    expect(t.session.sendInput(click)).toBe(true);
  });

  it.each([
    {
      label: "the socket closes",
      act: async (t: Awaited<ReturnType<typeof openSession>>) => {
        t.socket.onclose?.({ code: 4401, reason: "revoked" } as CloseEvent);
      },
      end: { detail: "revoked", code: 4401 },
    },
    {
      label: "the room is lost",
      act: async (t: Awaited<ReturnType<typeof openSession>>) => t.room().onClosed("lost"),
      end: { detail: "lost" },
    },
    {
      label: "no frame arrives in time",
      act: async () => {
        await vi.advanceTimersByTimeAsync(1_000);
      },
      end: { detail: "The desktop video did not start in time." },
    },
    {
      label: "publishing is refused",
      act: async (t: Awaited<ReturnType<typeof openSession>>) => {
        t.frame();
        t.failPublishing();
        t.state(1);
        await vi.advanceTimersByTimeAsync(0);
      },
      end: { detail: "The desktop stopped accepting input." },
    },
  ])("closes the socket and room and ends once when $label", async ({ act, end }) => {
    const t = await openSession();
    await act(t);
    expect(t.ends).toEqual([end]);
    expect(t.socket.closeCount).toBe(1);
    expect(t.closeRoom).toHaveBeenCalledTimes(1);

    const frameCount = t.frames.length;
    t.frame();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(t.frames).toHaveLength(frameCount);
    expect(t.session.sendInput(click)).toBe(false);
    expect(t.ends).toHaveLength(1);
  });

  it("ends without joining a room when the signalling reply is malformed", async () => {
    const t = await openSession({ url: "wss://evil.example" });
    expect(t.rooms).toHaveLength(0);
    expect(t.ends).toHaveLength(1);
  });
});
