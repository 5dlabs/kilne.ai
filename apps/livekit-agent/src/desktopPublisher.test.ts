import {
  COMPUTER_SPACE_LIVEKIT_TOPICS,
  type ComputerSpaceLiveKitStatePacket,
} from "@t3tools/contracts";
import { RoomEvent } from "@livekit/rtc-node";
import { expect, it, vi } from "vite-plus/test";
import { encodeDesktopPacket } from "./desktopDataChannel.ts";
import {
  createOmarchyDesktopPublisher,
  type DesktopPublisherRoom,
  type DesktopVideoSink,
} from "./desktopPublisher.ts";

type DataListener = (
  payload: Uint8Array,
  participant: { readonly identity?: string } | undefined,
  kind: unknown,
  topic?: string,
) => void;

function createFakeRoom() {
  const listeners = new Set<DataListener>();
  const publishData = vi.fn(async () => undefined);
  const publishTrack = vi.fn(async () => ({ sid: "TR_screen_1" }));
  const unpublishTrack = vi.fn(async () => undefined);

  const room: DesktopPublisherRoom = {
    localParticipant: {
      publishTrack,
      unpublishTrack,
      publishData,
    },
    on(event, listener) {
      if (event === RoomEvent.DataReceived) listeners.add(listener);
    },
    off(event, listener) {
      if (event === RoomEvent.DataReceived) listeners.delete(listener);
    },
  };

  return {
    room,
    publishData,
    emitData(payload: Uint8Array, identity: string | undefined, topic: string | undefined) {
      for (const listener of listeners) {
        listener(payload, identity !== undefined ? { identity } : undefined, undefined, topic);
      }
    },
    listenerCount: () => listeners.size,
  };
}

const makeState = (t: number, workspace = 1): ComputerSpaceLiveKitStatePacket => ({
  v: 1,
  t,
  workspace,
  geometry: { width_px: 1920, height_px: 1080 },
  activeWindowId: "0x1",
  windows: [
    {
      id: "0x1",
      cls: "kitty",
      title: "Terminal",
      workspace,
      focused: true,
      bounds: [0, 0, 1, 1],
    },
  ],
});

it("publishes one screen track, deduplicates unchanged state until heartbeat, and wires view-only/operate gating", async () => {
  let clock = 1000;
  let currentState = makeState(clock, 1);
  const fake = createFakeRoom();
  const sink: DesktopVideoSink = {
    publish: vi.fn(async () => "TR_screen_1"),
    capture: vi.fn(),
    close: vi.fn(async () => undefined),
  };
  const captureClose = vi.fn(async () => undefined);
  const applyPointer = vi.fn(async () => undefined);
  const applyInputEvents = vi.fn(async () => undefined);
  const execute = vi.fn(async () => ({ ok: true }));
  const onLatencySample = vi.fn();

  const publisher = createOmarchyDesktopPublisher({
    room: fake.room,
    videoSink: sink,
    capture: {
      width: 1920,
      height: 1080,
      captureFrame: vi.fn(async () => ({
        data: new Uint8Array(2 * 1 * 3),
        width: 2,
        height: 1,
        bufferType: 4,
      })),
      close: captureClose,
    },
    stateReader: {
      readState: vi.fn(async () => currentState),
    },
    inputAdapter: { applyPointer, applyInputEvents },
    actionExecutor: { execute },
    canOperate: (id) => id === "operator",
    fps: 10,
    statePollMs: 60_000,
    stateHeartbeatMs: 5_000,
    now: () => clock,
    onLatencySample,
  });

  await publisher.start();
  expect(sink.publish).toHaveBeenCalledTimes(1);
  expect(sink.capture).toHaveBeenCalledTimes(1);
  expect(fake.publishData).toHaveBeenCalledTimes(1);

  // Unchanged state within heartbeat is skipped.
  clock = 2000;
  currentState = makeState(clock, 1);
  expect(await publisher.publishStateOnce(false)).toBe(false);
  expect(fake.publishData).toHaveBeenCalledTimes(1);

  // Changed workspace publishes immediately.
  clock = 2500;
  currentState = makeState(clock, 2);
  expect(await publisher.publishStateOnce(false)).toBe(true);
  expect(fake.publishData).toHaveBeenCalledTimes(2);

  // Heartbeat publishes unchanged state after interval.
  clock = 8000;
  currentState = makeState(clock, 2);
  expect(await publisher.publishStateOnce(false)).toBe(true);
  expect(fake.publishData).toHaveBeenCalledTimes(3);

  // View-only and anonymous participants fail closed.
  const pointerNew = encodeDesktopPacket(COMPUTER_SPACE_LIVEKIT_TOPICS.pointer, {
    v: 1,
    seq: 5,
    t: 7980,
    x: 0.5,
    y: 0.5,
  });
  const pointerStale = encodeDesktopPacket(COMPUTER_SPACE_LIVEKIT_TOPICS.pointer, {
    v: 1,
    seq: 4,
    t: 7970,
    x: 0.1,
    y: 0.1,
  });
  const action = encodeDesktopPacket(COMPUTER_SPACE_LIVEKIT_TOPICS.action, {
    v: 1,
    id: "a1",
    t: 7990,
    action: { kind: "hyprctl", args: ["dispatch", "workspace", "3"] },
  });

  fake.emitData(pointerNew, "viewer", COMPUTER_SPACE_LIVEKIT_TOPICS.pointer);
  fake.emitData(pointerNew, undefined, COMPUTER_SPACE_LIVEKIT_TOPICS.pointer);
  fake.emitData(action, "viewer", COMPUTER_SPACE_LIVEKIT_TOPICS.action);
  expect(applyPointer).not.toHaveBeenCalled();
  expect(execute).not.toHaveBeenCalled();

  // Authorized operator goes through; stale pointer move is dropped.
  fake.emitData(pointerNew, "operator", COMPUTER_SPACE_LIVEKIT_TOPICS.pointer);
  fake.emitData(pointerStale, "operator", COMPUTER_SPACE_LIVEKIT_TOPICS.pointer);
  fake.emitData(action, "operator", COMPUTER_SPACE_LIVEKIT_TOPICS.action);
  expect(applyPointer).toHaveBeenCalledTimes(1);
  expect(execute).toHaveBeenCalledTimes(1);
  expect(onLatencySample).toHaveBeenCalledWith({
    topic: COMPUTER_SPACE_LIVEKIT_TOPICS.pointer,
    senderIdentity: "operator",
    oneWayMs: 20,
  });

  await publisher.stop();
  expect(fake.listenerCount()).toBe(0);
  expect(sink.close).toHaveBeenCalledWith("TR_screen_1");
  expect(captureClose).toHaveBeenCalledTimes(1);
});

it.each(["failed", "cancelled"])("closes resources after %s track publication", async (outcome) => {
  const pending = Promise.withResolvers<string>();
  const close = vi.fn(async () => undefined);
  const captureClose = vi.fn();
  const fake = createFakeRoom();
  const publisher = createOmarchyDesktopPublisher({
    room: fake.room,
    videoSink: {
      publish: () => pending.promise,
      capture: vi.fn(),
      close,
    },
    capture: {
      close: captureClose,
      width: 1920,
      height: 1080,
      captureFrame: vi.fn(async () => ({
        data: new Uint8Array(6),
        width: 2,
        height: 1,
        bufferType: 4,
      })),
    },
    stateReader: { readState: vi.fn(async () => makeState(1)) },
    inputAdapter: {
      applyPointer: vi.fn(async () => undefined),
      applyInputEvents: vi.fn(async () => undefined),
    },
    actionExecutor: { execute: vi.fn(async () => ({ ok: true })) },
    canOperate: () => true,
  });

  const starting = publisher.start();
  if (outcome === "failed") {
    pending.reject(new Error("publish failed"));
    await expect(starting).rejects.toThrow("publish failed");
  } else {
    const stopping = publisher.stop();
    pending.resolve("late-track");
    await Promise.all([starting, stopping]);
    expect(close).toHaveBeenCalledWith("late-track");
  }
  await publisher.stop();
  expect(close).toHaveBeenCalledTimes(1);
  expect(captureClose).toHaveBeenCalledTimes(1);
  expect(fake.publishData).not.toHaveBeenCalled();
  expect(fake.listenerCount()).toBe(0);
});
