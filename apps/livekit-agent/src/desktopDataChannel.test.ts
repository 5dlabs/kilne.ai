import { COMPUTER_SPACE_LIVEKIT_TOPICS, COMPUTER_SPACE_LOSSY_MAX_BYTES } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { createDesktopDataChannelRouter, encodeDesktopPacket } from "./desktopDataChannel.ts";

it("drops stale out-of-order lossy pointer packets and records latency samples", () => {
  const onPointer = vi.fn();
  const onLatencySample = vi.fn();
  const router = createDesktopDataChannelRouter({
    canOperate: () => true,
    now: () => 1025,
    onPointer,
    onLatencySample,
  });

  const newer = encodeDesktopPacket(COMPUTER_SPACE_LIVEKIT_TOPICS.pointer, {
    v: 1,
    seq: 10,
    t: 1010,
    x: 0.4,
    y: 0.6,
  });
  const stale = encodeDesktopPacket(COMPUTER_SPACE_LIVEKIT_TOPICS.pointer, {
    v: 1,
    seq: 9,
    t: 1005,
    x: 0.1,
    y: 0.2,
  });

  expect(router.dispatch(newer, "client-a", COMPUTER_SPACE_LIVEKIT_TOPICS.pointer)).toBe("handled");
  expect(router.dispatch(stale, "client-a", COMPUTER_SPACE_LIVEKIT_TOPICS.pointer)).toBe(
    "dropped_stale",
  );
  expect(onPointer).toHaveBeenCalledTimes(1);
  expect(onPointer).toHaveBeenCalledWith({ v: 1, seq: 10, t: 1010, x: 0.4, y: 0.6 }, "client-a");
  expect(onLatencySample).toHaveBeenCalledWith({
    topic: COMPUTER_SPACE_LIVEKIT_TOPICS.pointer,
    senderIdentity: "client-a",
    oneWayMs: 15,
  });
});

it("fails closed when a view-only participant attempts pointer, input, or action packets while still delivering desktop state", () => {
  const onPointer = vi.fn();
  const onInput = vi.fn();
  const onAction = vi.fn();
  const onState = vi.fn();
  const router = createDesktopDataChannelRouter({
    canOperate: (id) => id === "operator",
    onPointer,
    onInput,
    onAction,
    onState,
  });

  const pointer = encodeDesktopPacket(COMPUTER_SPACE_LIVEKIT_TOPICS.pointer, {
    v: 1,
    seq: 1,
    t: 100,
    x: 0.5,
    y: 0.5,
  });
  const input = encodeDesktopPacket(COMPUTER_SPACE_LIVEKIT_TOPICS.input, {
    v: 1,
    seq: 1,
    t: 100,
    events: [
      {
        kind: "pointer",
        phase: "down",
        button: "left",
        x_normalized: 0.5,
        y_normalized: 0.5,
        modifiers: [],
      },
    ],
  });
  const action = encodeDesktopPacket(COMPUTER_SPACE_LIVEKIT_TOPICS.action, {
    v: 1,
    id: "act-1",
    t: 100,
    action: { kind: "hyprctl", args: ["dispatch", "workspace", "2"] },
  });
  const state = encodeDesktopPacket(COMPUTER_SPACE_LIVEKIT_TOPICS.state, {
    v: 1,
    t: 100,
    workspace: 2,
    geometry: { width_px: 1920, height_px: 1080 },
    activeWindowId: "win-1",
    windows: [
      {
        id: "win-1",
        cls: "kitty",
        title: "Terminal",
        workspace: 2,
        focused: true,
        bounds: [0, 0, 1, 1],
      },
    ],
  });

  expect(router.dispatch(pointer, "viewer", COMPUTER_SPACE_LIVEKIT_TOPICS.pointer)).toBe("denied");
  expect(router.dispatch(input, "viewer", COMPUTER_SPACE_LIVEKIT_TOPICS.input)).toBe("denied");
  expect(router.dispatch(action, "viewer", COMPUTER_SPACE_LIVEKIT_TOPICS.action)).toBe("denied");
  expect(router.dispatch(state, "vm-pub", COMPUTER_SPACE_LIVEKIT_TOPICS.state)).toBe("handled");
  expect(router.dispatch(action, "operator", COMPUTER_SPACE_LIVEKIT_TOPICS.action)).toBe("handled");

  expect(onPointer).not.toHaveBeenCalled();
  expect(onInput).not.toHaveBeenCalled();
  expect(onAction).toHaveBeenCalledTimes(1);
  expect(onState).toHaveBeenCalledTimes(1);
});

it("rejects oversize lossy pointer payloads and malformed packets", () => {
  const router = createDesktopDataChannelRouter({
    canOperate: () => true,
  });
  const oversize = new Uint8Array(COMPUTER_SPACE_LOSSY_MAX_BYTES + 1);
  expect(router.dispatch(oversize, "client-a", COMPUTER_SPACE_LIVEKIT_TOPICS.pointer)).toBe(
    "oversize",
  );
  expect(
    router.dispatch(
      new TextEncoder().encode('{"v":1,"x":2}'),
      "client-a",
      COMPUTER_SPACE_LIVEKIT_TOPICS.pointer,
    ),
  ).toBe("invalid");
  expect(router.dispatch(new Uint8Array(4), "client-a", "other.topic")).toBe("ignored_topic");
});
