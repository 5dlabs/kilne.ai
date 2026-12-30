import {
  COMPUTER_SPACE_INPUT_TOPIC,
  COMPUTER_SPACE_STATE_INTERVAL_MS,
  type ComputerSpaceDataPublisherMessage,
} from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";

import type { DesktopPeer, OpenDesktopPeerInput } from "./LiveKitDesktopPeer.ts";
import { openDesktopPublisher } from "./desktopPublisher.ts";
import type { openH264Decoder } from "./h264Decoder.ts";

const videoFrame = (sequence: number, overrides: object = {}) => {
  const header = Buffer.from(
    JSON.stringify({
      direction: "video",
      message: {
        session_id: "media-1",
        sequence,
        geometry_epoch: 0,
        codec_epoch: 0,
        width_px: 4,
        height_px: 2,
        capture_timestamp_us: 0,
        codec: "h264",
        keyframe: true,
        ...overrides,
      },
    }),
  );
  const lengths = Buffer.alloc(8);
  lengths.writeUInt32BE(header.length, 0);
  lengths.writeUInt32BE(1, 4);
  return new Uint8Array(Buffer.concat([lengths, header, Buffer.of(sequence)]));
};

const setup = () => {
  vi.useFakeTimers();
  const timers = {
    [Symbol.dispose]: () => {
      vi.useRealTimers();
    },
  };
  const upstream: Array<{ type: string; payload: Record<string, unknown> }> = [];
  const sent: ComputerSpaceDataPublisherMessage[] = [];
  const published: Array<[number, number, number]> = [];
  const decoders: Array<Parameters<typeof openH264Decoder>[0] & { stopped: boolean }> = [];
  const joined = Promise.withResolvers<DesktopPeer>();
  let peerInput: OpenDesktopPeerInput | undefined;
  const onReady = vi.fn();
  const onFailure = vi.fn();
  const leaveRoom = vi.fn(async () => {});
  const publisher = openDesktopPublisher({
    sessionId: "session-1",
    mediaSessionId: "media-1",
    url: "wss://fixture.livekit.cloud",
    token: "token",
    viewerIdentity: "viewer-1",
    canOperate: true,
    sendUpstream: (message) => upstream.push(JSON.parse(message)),
    onReady,
    onFailure,
    openPeer: (input) => {
      peerInput = input;
      return joined.promise;
    },
    openDecoder: (input) => {
      const decoder = { ...input, stopped: false };
      decoders.push(decoder);
      return { decode: () => {}, stop: () => void (decoder.stopped = true) };
    },
  });
  const join = async () => {
    joined.resolve({
      publishFrame: (frame, width, height) => published.push([frame[0]!, width, height]),
      send: (message) => sent.push(message),
      stop: leaveRoom,
    });
    await vi.advanceTimersByTimeAsync(0);
  };
  return {
    timers,
    upstream,
    sent,
    published,
    decoders,
    publisher,
    join,
    onReady,
    onFailure,
    leaveRoom,
    peerInput: () => peerInput!,
    viewerSends: (message: object) =>
      peerInput!.onData({
        identity: "viewer-1",
        topic: COMPUTER_SPACE_INPUT_TOPIC,
        payload: new TextEncoder().encode(JSON.stringify({ sessionId: "session-1", ...message })),
      }),
  };
};

const holdKey = (sequence: number) => ({
  type: "input",
  sequence,
  observedTick: 1,
  geometryEpoch: 0,
  events: [{ kind: "key", key: "shift", state: "down", modifiers: [], repeat: false }],
});

/** Joined, with one picture shown and one `state` sent. */
const goLive = async (harness: ReturnType<typeof setup>) => {
  harness.publisher.receive(videoFrame(1));
  harness.decoders[0]!.onFrame(Uint8Array.of(1));
  await harness.join();
  await vi.advanceTimersByTimeAsync(COMPUTER_SPACE_STATE_INTERVAL_MS);
  harness.upstream.length = 0;
};

describe("desktop publisher", () => {
  it("becomes ready only once joined with a picture, and repeats it while the desktop is idle", async () => {
    const harness = setup();
    using _timers = harness.timers;
    harness.publisher.receive(videoFrame(0, { session_id: "previous" }));
    expect(harness.decoders).toHaveLength(0);
    harness.publisher.receive(videoFrame(1, { keyframe: false }));
    expect(harness.upstream.map(({ type }) => type)).toEqual(["frame_ack", "request_keyframe"]);
    harness.publisher.receive(videoFrame(2));
    harness.decoders[0]!.onFrame(Uint8Array.of(7));
    expect(harness.upstream.at(-1)).toEqual({
      type: "frame_ack",
      payload: { sequence: 2, session_id: "media-1" },
    });
    expect(harness.onReady).not.toHaveBeenCalled();
    await harness.join();
    expect(harness.onReady).toHaveBeenCalledOnce();
    expect(harness.published).toEqual([[7, 4, 2]]);
    await vi.advanceTimersByTimeAsync(COMPUTER_SPACE_STATE_INTERVAL_MS * 2);
    expect(harness.published).toEqual([
      [7, 4, 2],
      [7, 4, 2],
    ]);
    expect(harness.sent.map((message) => message.type)).toEqual(["state", "state"]);
    await harness.publisher.stop();
  });

  it("numbers upstream input itself and reports the Space's answer per viewer batch", async () => {
    const harness = setup();
    using _timers = harness.timers;
    await goLive(harness);
    harness.viewerSends(holdKey(40));
    expect(harness.upstream[0]).toMatchObject({
      type: "interactive_input",
      payload: { first_sequence: 0, session_id: "media-1" },
    });
    harness.publisher.receive(
      JSON.stringify({
        type: "interactive_input_acknowledgement",
        payload: { through_sequence: 0, delivered: false },
      }),
    );
    expect(harness.sent.at(-1)).toEqual({
      type: "input_result",
      sessionId: "session-1",
      sequence: 40,
      status: "undelivered",
    });
    await harness.publisher.stop();
  });

  it("releases held input before leaving, and forwards nothing afterwards", async () => {
    const harness = setup();
    using _timers = harness.timers;
    await goLive(harness);
    harness.viewerSends(holdKey(0));
    harness.upstream.length = 0;
    const stopped = harness.publisher.stop();
    // Synchronous: revocation must not wait for the room to close.
    expect(harness.upstream).toMatchObject([
      { type: "interactive_input", payload: { events: [{ key: "shift", state: "up" }] } },
    ]);
    harness.viewerSends(holdKey(1));
    await stopped;
    expect(harness.upstream).toHaveLength(1);
    expect(harness.leaveRoom).toHaveBeenCalledOnce();
    expect(harness.onFailure).not.toHaveBeenCalled();
  });

  it("releases the departing viewer’s keys and rejects delayed input until a new state", async () => {
    const harness = setup();
    using _timers = harness.timers;
    await goLive(harness);
    harness.viewerSends(holdKey(0));
    harness.peerInput().onViewerLeft();
    harness.viewerSends(holdKey(1));
    expect(harness.upstream).toHaveLength(2);
    expect(harness.upstream[1]).toMatchObject({ payload: { events: [{ state: "up" }] } });
    expect(harness.sent.at(-1)).toMatchObject({ status: "rejected", code: "stale_observation" });
    await vi.advanceTimersByTimeAsync(COMPUTER_SPACE_STATE_INTERVAL_MS);
    harness.viewerSends({ ...holdKey(2), observedTick: 2 });
    expect(harness.upstream).toHaveLength(3);
    await harness.publisher.stop();
  });

  it("restarts decoding and moves the geometry epoch when the display changes size", async () => {
    const harness = setup();
    using _timers = harness.timers;
    await goLive(harness);
    harness.publisher.receive(videoFrame(2, { width_px: 7, height_px: 5 }));
    expect(harness.decoders.map(({ width, height, stopped }) => [width, height, stopped])).toEqual([
      [4, 2, true],
      [6, 4, false],
    ]);
    await vi.advanceTimersByTimeAsync(COMPUTER_SPACE_STATE_INTERVAL_MS * 2);
    expect(harness.published).toHaveLength(1);
    expect(harness.sent).toHaveLength(1);
    harness.decoders[1]!.onFrame(Uint8Array.of(2));
    await vi.advanceTimersByTimeAsync(COMPUTER_SPACE_STATE_INTERVAL_MS);
    expect(harness.sent.at(-1)).toMatchObject({
      geometry: { epoch: 1, widthPx: 7, heightPx: 5 },
    });
    await harness.publisher.stop();
  });

  it.each([
    ["the decoder fails", (harness: ReturnType<typeof setup>) => harness.decoders[0]!.onFailure()],
    ["the room ends", (harness: ReturnType<typeof setup>) => harness.peerInput().onEnd()],
    [
      "the picture freezes in the decoder",
      async (harness: ReturnType<typeof setup>) => {
        harness.publisher.receive(videoFrame(2));
        await vi.advanceTimersByTimeAsync(6_000);
      },
    ],
  ])("fails once and lets go of input when %s", async (_name, breakIt) => {
    const harness = setup();
    using _timers = harness.timers;
    await goLive(harness);
    harness.viewerSends(holdKey(0));
    await breakIt(harness);
    harness.peerInput().onEnd();
    expect(harness.onFailure).toHaveBeenCalledOnce();
    expect(harness.upstream.at(-1)).toMatchObject({
      payload: { events: [{ key: "shift", state: "up" }] },
    });
  });
});
