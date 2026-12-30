import {
  COMPUTER_SPACE_HELD_INPUT_TIMEOUT_MS,
  COMPUTER_SPACE_INPUT_TOPIC,
  COMPUTER_SPACE_MAX_DATA_MESSAGE_BYTES,
  COMPUTER_SPACE_MAX_OBSERVATION_AGE_MS,
  type ComputerSpaceDataPublisherMessage,
  type ComputerSpaceInputEvent,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { makeDesktopInputRouter } from "./desktopInputRouter.ts";

const SESSION = "session-1";
const VIEWER = "viewer-1";

const key = (name: string, state: "down" | "up"): ComputerSpaceInputEvent => ({
  kind: "key",
  key: name,
  state,
  modifiers: [],
  repeat: false,
});
const pointer = (phase: "down" | "up" | "cancel", x = 0.25): ComputerSpaceInputEvent => ({
  kind: "pointer",
  phase,
  button: "left",
  x_normalized: x,
  y_normalized: 0.5,
  modifiers: [],
});

const setup = (options: { readonly canOperate?: boolean } = {}) => {
  let clock = 0;
  const sent: Array<{
    readonly events: ReadonlyArray<ComputerSpaceInputEvent>;
    readonly sequence: number | undefined;
  }> = [];
  const replies: ComputerSpaceDataPublisherMessage[] = [];
  const router = makeDesktopInputRouter({
    sessionId: SESSION,
    viewerIdentity: VIEWER,
    canOperate: options.canOperate ?? true,
    geometry: { widthPx: 1280, heightPx: 800 },
    now: () => clock,
    sendInput: (events, sequence) => sent.push({ events, sequence }),
    reply: (message) => replies.push(message),
  });
  const packet = (message: object, from: { identity?: string; topic?: string } = {}) =>
    router.receive({
      identity: VIEWER,
      topic: COMPUTER_SPACE_INPUT_TOPIC,
      payload: new TextEncoder().encode(JSON.stringify({ sessionId: SESSION, ...message })),
      ...from,
    });
  const input = (
    sequence: number,
    events: ReadonlyArray<ComputerSpaceInputEvent>,
    overrides: object = {},
  ) => ({ type: "input", sequence, observedTick: 1, geometryEpoch: 0, events, ...overrides });
  router.nextState();
  return { router, sent, replies, packet, input, advance: (ms: number) => (clock += ms) };
};

const codes = (replies: ReadonlyArray<ComputerSpaceDataPublisherMessage>) =>
  replies.map((reply) =>
    reply.type === "input_result" && reply.status === "rejected" ? reply.code : reply.type,
  );

describe("desktop input router", () => {
  it("forwards current input from the session's viewer", () => {
    const { sent, replies, packet, input } = setup();
    packet(input(0, [key("a", "down"), key("a", "up")]));
    expect(sent).toEqual([{ events: [key("a", "down"), key("a", "up")], sequence: 0 }]);
    expect(replies).toEqual([]);
  });

  it("refuses all input from a view-only session", () => {
    const { sent, replies, packet, input } = setup({ canOperate: false });
    packet(input(0, [key("a", "down")]));
    packet({ type: "release_all" });
    expect(sent).toEqual([]);
    expect(codes(replies)).toEqual(["view_only"]);
  });

  it("ignores other participants, topics, sessions, and malformed or oversized packets", () => {
    const { router, sent, replies, packet, input } = setup();
    const valid = input(0, [key("a", "down")]);
    packet(valid, { identity: "someone-else" });
    packet(valid, { topic: "chat" });
    packet({ ...valid, sessionId: "session-0" });
    packet(input(0, [pointer("down", 1.5)]));
    packet({ type: "unknown" });
    const padded = JSON.stringify({ sessionId: SESSION, ...valid }).padEnd(
      COMPUTER_SPACE_MAX_DATA_MESSAGE_BYTES + 1,
    );
    router.receive({
      identity: VIEWER,
      topic: COMPUTER_SPACE_INPUT_TOPIC,
      payload: new TextEncoder().encode(padded),
    });
    expect(sent).toEqual([]);
    expect(replies).toEqual([]);
  });

  it("refuses replayed, out-of-date, unissued, and wrong-geometry input", () => {
    const { router, sent, replies, packet, input, advance } = setup();
    packet(input(5, [key("a", "up")]));
    packet(input(5, [key("a", "up")]));
    packet(input(4, [key("a", "up")]));
    packet(input(6, [key("a", "up")], { observedTick: 99 }));
    router.setGeometry({ widthPx: 1920, heightPx: 1080 });
    packet(input(7, [key("a", "up")]));
    packet(input(8, [key("a", "up")], { geometryEpoch: 1 }));
    router.nextState();
    advance(COMPUTER_SPACE_MAX_OBSERVATION_AGE_MS + 1);
    packet(input(9, [key("a", "up")], { geometryEpoch: 1, observedTick: 2 }));
    router.nextState();
    packet(input(10, [key("a", "up")], { geometryEpoch: 1, observedTick: 3 }));
    expect(sent.map(({ sequence }) => sequence)).toEqual([5, 10]);
    expect(codes(replies)).toEqual([
      "stale_sequence",
      "stale_sequence",
      "stale_observation",
      "stale_geometry",
      "stale_observation",
      "stale_observation",
    ]);
  });

  const release = [
    { ...pointer("cancel"), kind: "pointer" },
    { ...key("shift", "up"), kind: "key" },
  ];
  it.each([
    ["the viewer asks", ({ packet }: ReturnType<typeof setup>) => packet({ type: "release_all" })],
    ["the viewer leaves", ({ router }: ReturnType<typeof setup>) => router.viewerLeft()],
    ["the session closes", ({ router }: ReturnType<typeof setup>) => router.close()],
    [
      "the display changes size",
      ({ router }: ReturnType<typeof setup>) => router.setGeometry({ widthPx: 800, heightPx: 600 }),
    ],
    [
      "the viewer goes quiet",
      ({ router, advance }: ReturnType<typeof setup>) => {
        advance(COMPUTER_SPACE_HELD_INPUT_TIMEOUT_MS + 1);
        router.checkHeldInput();
      },
    ],
    [
      "the batch carrying the release is stale",
      ({ packet, input, advance }: ReturnType<typeof setup>) => {
        advance(COMPUTER_SPACE_MAX_OBSERVATION_AGE_MS + 1);
        packet(input(1, [key("shift", "up"), pointer("up")]));
      },
    ],
  ])("releases held input without clicking when %s", (_name, act) => {
    const harness = setup();
    harness.packet(harness.input(0, [key("shift", "down"), pointer("down")]));
    harness.sent.length = 0;
    act(harness);
    harness.router.viewerLeft();
    expect(harness.sent).toEqual([{ events: release, sequence: undefined }]);
  });

  it("keeps input held while heartbeats stay current, and accepts nothing once closed", () => {
    const { router, sent, packet, input, advance } = setup();
    packet(input(0, [pointer("down")]));
    for (let tick = 2; tick < 10; tick += 1) {
      advance(COMPUTER_SPACE_HELD_INPUT_TIMEOUT_MS / 2);
      router.nextState();
      packet({ type: "heartbeat", observedTick: tick });
      router.checkHeldInput();
    }
    expect(sent).toHaveLength(1);
    router.close();
    packet(input(1, [key("a", "down")], { observedTick: 9 }));
    expect(sent).toHaveLength(2);
  });
});
