import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import type { ComputerSpaceAccess } from "~/state/computerSpace";

import {
  CS_ENVELOPE_HEADER_BYTES_64,
  CS_ENVELOPE_MAGIC_0,
  CS_ENVELOPE_MAGIC_1,
  CS_ENVELOPE_VERSION,
  CS_FRAME_KIND,
} from "./computerSpaceCodec";
import { createDefaultComputerSpaceTransport } from "./computerSpaceTransport";
import type {
  ComputerSpaceConnectionPhase,
  ComputerSpaceDecodedFrame,
  ComputerSpaceMetadata,
} from "./computerSpaceTypes";

class FakeWebSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;

  static instances: FakeWebSocket[] = [];

  readonly url: string;
  readonly protocols: string | string[] | undefined;
  binaryType: BinaryType = "blob";
  readyState: number = FakeWebSocket.CONNECTING;
  readonly sent: Array<string | ArrayBufferLike | Blob | ArrayBufferView> = [];
  closeCount = 0;

  onopen: ((event: Event) => void) | null = null;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  onclose: ((event: CloseEvent) => void) | null = null;

  constructor(url: string, protocols?: string | string[]) {
    this.url = url;
    this.protocols = protocols;
    FakeWebSocket.instances.push(this);
  }

  send(data: string | ArrayBufferLike | Blob | ArrayBufferView): void {
    this.sent.push(data);
  }

  close(): void {
    this.closeCount += 1;
    this.readyState = FakeWebSocket.CLOSED;
  }

  simulateOpen(): void {
    this.readyState = FakeWebSocket.OPEN;
    this.onopen?.({} as Event);
  }

  simulateMessage(data: unknown): void {
    this.onmessage?.({ data } as MessageEvent);
  }

  simulateClose(code = 1006, reason = ""): void {
    this.readyState = FakeWebSocket.CLOSED;
    this.onclose?.({ code, reason } as CloseEvent);
  }
}

class FakeImageData {
  readonly data: Uint8ClampedArray;
  readonly width: number;
  readonly height: number;

  constructor(data: Uint8ClampedArray, width: number, height: number) {
    this.data = data;
    this.width = width;
    this.height = height;
  }
}

function makeAccess(overrides: Partial<ComputerSpaceAccess> = {}): ComputerSpaceAccess {
  return {
    statusUrl: "http://127.0.0.1:5733/api/computer-space/status",
    wsBaseUrl: "ws://127.0.0.1:5733/ws/computer-space",
    mediaWsUrl: "ws://127.0.0.1:5733/ws/computer-space/media",
    query: { wsTicket: "ticket-xyz-123" },
    credentials: true,
    ...overrides,
  };
}

function makeJsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function buildRawRgbaEnvelope(width: number, height: number, fillByte: number): ArrayBuffer {
  const pixelBytes = width * height * 4;
  const bytes = new Uint8Array(CS_ENVELOPE_HEADER_BYTES_64 + pixelBytes);
  const view = new DataView(bytes.buffer);
  bytes[0] = CS_ENVELOPE_MAGIC_0;
  bytes[1] = CS_ENVELOPE_MAGIC_1;
  bytes[2] = CS_ENVELOPE_VERSION;
  view.setUint8(3, CS_FRAME_KIND.RAW_RGBA);
  view.setUint16(4, width, false);
  view.setUint16(6, height, false);
  view.setBigUint64(8, 1_700_000_000_000n, false);
  bytes.fill(fillByte, CS_ENVELOPE_HEADER_BYTES_64);
  return bytes.buffer;
}

describe("createDefaultComputerSpaceTransport", () => {
  afterEach(() => {
    FakeWebSocket.instances = [];
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("immediately emits unconfigured when access is null without calling fetch or WebSocket", () => {
    const fetchMock = vi.fn<typeof globalThis.fetch>();
    const onPhaseChange = vi.fn<(phase: ComputerSpaceConnectionPhase, detail?: string) => void>();
    const onFrame = vi.fn<(frame: ComputerSpaceDecodedFrame) => void>();

    const transport = createDefaultComputerSpaceTransport(null, {
      fetchImpl: fetchMock,
      WebSocketImpl: FakeWebSocket as unknown as typeof WebSocket,
    });

    transport.connect({ onPhaseChange, onFrame });

    expect(onPhaseChange).toHaveBeenCalledTimes(1);
    expect(onPhaseChange).toHaveBeenCalledWith(
      "unconfigured",
      expect.stringMatching(/no active environment/i),
    );
    expect(fetchMock).not.toHaveBeenCalled();
    expect(FakeWebSocket.instances).toHaveLength(0);
  });

  it.each([
    {
      label: "HTTP 404",
      response: () => makeJsonResponse(404, { message: "Computer Space endpoint not found." }),
      expectedDetail: "Computer Space endpoint not found.",
    },
    {
      label: "HTTP 501",
      response: () => makeJsonResponse(501, { message: "Computer Space is not implemented." }),
      expectedDetail: "Computer Space is not implemented.",
    },
    {
      label: 'HTTP 200 { state: "unconfigured" }',
      response: () =>
        makeJsonResponse(200, {
          state: "unconfigured",
          message: "No Cua Space is configured for this environment.",
        }),
      expectedDetail: "No Cua Space is configured for this environment.",
    },
  ])(
    "emits unconfigured with honest detail and does not open WebSocket or reconnect on $label",
    async ({ response, expectedDetail }) => {
      vi.useFakeTimers();

      const fetchMock = vi.fn<typeof globalThis.fetch>(async () => response());
      const phases: Array<{ phase: ComputerSpaceConnectionPhase; detail: string | undefined }> = [];

      const transport = createDefaultComputerSpaceTransport(makeAccess(), {
        fetchImpl: fetchMock,
        WebSocketImpl: FakeWebSocket as unknown as typeof WebSocket,
        initialBackoffMs: 100,
      });

      transport.connect({
        onPhaseChange: (phase, detail) => phases.push({ phase, detail }),
        onFrame: vi.fn(),
      });

      await vi.waitFor(() => expect(phases.at(-1)?.phase).toBe("unconfigured"));
      expect(phases.at(-1)).toEqual({ phase: "unconfigured", detail: expectedDetail });
      expect(FakeWebSocket.instances).toHaveLength(0);

      // Advancing timers must not trigger any reconnect loop
      await vi.advanceTimersByTimeAsync(30_000);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(FakeWebSocket.instances).toHaveLength(0);

      transport.disconnect();
    },
  );

  it("backs off on repeated HTTP 401, reads refreshed access, caps retries, and enters error without flashing connecting", async () => {
    vi.useFakeTimers();

    let ticketVersion = 1;
    const requestedUrls: string[] = [];
    const fetchMock = vi.fn<typeof globalThis.fetch>(async (input) => {
      requestedUrls.push(String(input));
      return makeJsonResponse(401, { error: "Unauthorized" });
    });
    const onUnauthorized = vi.fn(() => {
      ticketVersion += 1;
    });
    const phases: Array<{ phase: ComputerSpaceConnectionPhase; detail: string | undefined }> = [];

    const transport = createDefaultComputerSpaceTransport(
      () => makeAccess({ query: { wsTicket: `ticket-v${ticketVersion}` } }),
      {
        fetchImpl: fetchMock,
        WebSocketImpl: FakeWebSocket as unknown as typeof WebSocket,
        initialBackoffMs: 1_000,
        maxBackoffMs: 10_000,
        maxUnauthorizedRetries: 2,
      },
    );

    transport.connect({
      onPhaseChange: (phase, detail) => phases.push({ phase, detail }),
      onFrame: vi.fn(),
      onUnauthorized,
    });

    // Initial attempt -> 401 -> calls onUnauthorized once and schedules 1000ms retry
    await vi.advanceTimersByTimeAsync(0);
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(requestedUrls[0]).toContain("wsTicket=ticket-v1");
    expect(phases.at(-1)?.phase).toBe("reconnecting");

    // Must not retry before backoff elapses
    await vi.advanceTimersByTimeAsync(999);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Retry 1 at 1000ms picks up ticket-v2 -> 401 -> calls onUnauthorized again and schedules 2000ms retry
    await vi.advanceTimersByTimeAsync(1);
    expect(onUnauthorized).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(requestedUrls[1]).toContain("wsTicket=ticket-v2");
    expect(phases.at(-1)?.phase).toBe("reconnecting");

    // Must not retry before 2000ms backoff elapses
    await vi.advanceTimersByTimeAsync(1_999);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // Retry 2 at 2000ms picks up ticket-v3 -> 401 -> retry cap reached -> terminal error
    await vi.advanceTimersByTimeAsync(1);
    expect(phases.at(-1)?.phase).toBe("error");
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(requestedUrls[2]).toContain("wsTicket=ticket-v3");
    expect(onUnauthorized).toHaveBeenCalledTimes(2);
    expect(phases.at(-1)?.detail).toMatch(/401|unauthorized/i);

    // Only the initial attempt emitted "connecting"; retries stayed in "reconnecting"
    expect(phases.filter((entry) => entry.phase === "connecting")).toHaveLength(1);

    // Advancing timers further must not trigger additional retries
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(FakeWebSocket.instances).toHaveLength(0);

    transport.disconnect();
  });

  it("stops immediately with diagnostic error on HTTP 403 without calling onUnauthorized", async () => {
    vi.useFakeTimers();

    const fetchMock = vi.fn<typeof globalThis.fetch>(async () =>
      makeJsonResponse(403, { message: "Scope orchestration:read is required." }),
    );
    const onUnauthorized = vi.fn();
    const phases: Array<{ phase: ComputerSpaceConnectionPhase; detail: string | undefined }> = [];

    const transport = createDefaultComputerSpaceTransport(makeAccess(), {
      fetchImpl: fetchMock,
      WebSocketImpl: FakeWebSocket as unknown as typeof WebSocket,
      initialBackoffMs: 100,
    });

    transport.connect({
      onPhaseChange: (phase, detail) => phases.push({ phase, detail }),
      onFrame: vi.fn(),
      onUnauthorized,
    });

    await vi.waitFor(() => expect(phases.at(-1)?.phase).toBe("error"));
    expect(phases.at(-1)?.detail).toBe("Scope orchestration:read is required.");
    expect(onUnauthorized).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(30_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(FakeWebSocket.instances).toHaveLength(0);

    transport.disconnect();
  });

  it("caps repeated network failures at maxReconnectAttempts and surfaces error", async () => {
    vi.useFakeTimers();

    const fetchMock = vi.fn<typeof globalThis.fetch>(async () => {
      throw new Error("Connection refused");
    });
    const phases: Array<{ phase: ComputerSpaceConnectionPhase; detail: string | undefined }> = [];

    const transport = createDefaultComputerSpaceTransport(makeAccess(), {
      fetchImpl: fetchMock,
      WebSocketImpl: FakeWebSocket as unknown as typeof WebSocket,
      initialBackoffMs: 200,
      maxBackoffMs: 1_000,
      maxReconnectAttempts: 2,
    });

    transport.connect({
      onPhaseChange: (phase, detail) => phases.push({ phase, detail }),
      onFrame: vi.fn(),
    });

    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    await vi.advanceTimersByTimeAsync(200);
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    await vi.advanceTimersByTimeAsync(400);
    await vi.waitFor(() => expect(phases.at(-1)?.phase).toBe("error"));
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(phases.at(-1)?.detail).toMatch(/Connection refused.*Retry limit reached/i);

    await vi.advanceTimersByTimeAsync(30_000);
    expect(fetchMock).toHaveBeenCalledTimes(3);

    transport.disconnect();
  });

  it("streams configured space, measures RTT, reconnects on close and reconnect(), and cleans up on disconnect()", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-05T00:00:00.000Z"));
    vi.stubGlobal("ImageData", FakeImageData);

    const statusPayload = {
      health: "ok",
      canOperate: true,
      target: {
        kind: "manual",
        id: "manual",
        label: "Omarchy Space",
        origin: "https://space.example",
        displayId: "Virtual-1",
      },
    };

    const fetchMock = vi.fn<typeof globalThis.fetch>(async () =>
      makeJsonResponse(200, statusPayload),
    );
    const phases: Array<{ phase: ComputerSpaceConnectionPhase; detail: string | undefined }> = [];
    const metadataList: ComputerSpaceMetadata[] = [];
    const frames: ComputerSpaceDecodedFrame[] = [];
    const latencies: number[] = [];

    const transport = createDefaultComputerSpaceTransport(makeAccess(), {
      fetchImpl: fetchMock,
      WebSocketImpl: FakeWebSocket as unknown as typeof WebSocket,
      pingIntervalMs: 1_000,
      initialBackoffMs: 500,
      maxBackoffMs: 2_000,
    });

    transport.connect({
      onPhaseChange: (phase, detail) => phases.push({ phase, detail }),
      onMetadata: (metadata) => metadataList.push(metadata),
      onFrame: (frame) => frames.push(frame),
      onLatency: (latencyMs) => latencies.push(latencyMs),
    });

    // Wait for status check and WebSocket creation
    await vi.waitFor(() => expect(FakeWebSocket.instances).toHaveLength(1));

    // Verify metadata emission
    expect(metadataList).toEqual([
      {
        spaceId: "manual",
        name: "Omarchy Space",
      },
    ]);

    // Verify fetch URL & headers never leak CUA_ENV_TOKEN
    const [fetchUrl, fetchInit] = fetchMock.mock.calls[0] ?? [];
    expect(String(fetchUrl)).toContain("/api/computer-space/status");
    expect(String(fetchUrl)).toContain("wsTicket=ticket-xyz-123");
    expect(String(fetchUrl)).not.toContain("CUA_ENV_TOKEN");
    expect(JSON.stringify(fetchInit?.headers ?? {})).not.toContain("CUA_ENV_TOKEN");

    // Verify WebSocket URL uses /ws/computer-space/media with wsTicket and never sends CUA_ENV_TOKEN
    const ws1 = FakeWebSocket.instances[0]!;
    const parsedWsUrl = new URL(ws1.url);
    expect(parsedWsUrl.pathname).toBe("/ws/computer-space/media");
    expect(parsedWsUrl.searchParams.get("wsTicket")).toBe("ticket-xyz-123");
    expect(ws1.protocols).toBe("rcdp.v2");
    expect(ws1.url).not.toContain("CUA_ENV_TOKEN");

    // Open WebSocket -> transitions to live and sends initial request_keyframe
    ws1.simulateOpen();
    expect(phases.at(-1)?.phase).toBe("live");
    expect(ws1.sent).toHaveLength(1);
    expect(JSON.parse(String(ws1.sent[0]))).toEqual({ type: "request_keyframe", payload: {} });
    expect(String(ws1.sent[0])).not.toContain("CUA_ENV_TOKEN");

    // Incoming raw-rgba binary frame is decoded and delivered via onFrame
    ws1.simulateMessage(buildRawRgbaEnvelope(4, 2, 128));
    expect(frames).toHaveLength(1);
    expect(frames[0]).toMatchObject({
      width: 4,
      height: 2,
      codec: "raw-rgba",
    });
    expect(frames[0]?.source).toBeInstanceOf(FakeImageData);

    // Ping/pong RTT measurement
    await vi.advanceTimersByTimeAsync(1_000);
    expect(ws1.sent).toHaveLength(2);
    const pingMsg = JSON.parse(String(ws1.sent[1])) as { type: string; payload: object };
    expect(pingMsg).toEqual({ type: "get_stats", payload: {} });

    await vi.advanceTimersByTimeAsync(37);
    ws1.simulateMessage(JSON.stringify({ type: "stats", payload: { latency_ms: 37 } }));
    expect(latencies).toEqual([]);

    // Unexpected close transitions to reconnecting and schedules automatic retry
    ws1.simulateClose(1006, "Abnormal closure");
    expect(phases.at(-1)).toEqual({ phase: "reconnecting", detail: "Abnormal closure" });

    await vi.advanceTimersByTimeAsync(500);
    await vi.waitFor(() => expect(FakeWebSocket.instances).toHaveLength(2));
    const ws2 = FakeWebSocket.instances[1]!;
    ws2.simulateOpen();
    expect(phases.at(-1)?.phase).toBe("live");

    // Manual reconnect() tears down current socket, resets backoff, and connects fresh
    transport.reconnect();
    expect(ws2.closeCount).toBe(1);
    await vi.waitFor(() => expect(FakeWebSocket.instances).toHaveLength(3));
    const ws3 = FakeWebSocket.instances[2]!;
    ws3.simulateOpen();
    expect(phases.at(-1)?.phase).toBe("live");

    // disconnect() closes socket, stops pings/reconnects, and suppresses late messages
    const phaseCountBeforeDisconnect = phases.length;
    const frameCountBeforeDisconnect = frames.length;
    const fetchCountBeforeDisconnect = fetchMock.mock.calls.length;

    transport.disconnect();
    expect(ws3.closeCount).toBe(1);
    expect(transport.sendInput({ type: "request_keyframe" })).toBe(false);

    // Late messages/close or elapsed timers must not trigger callbacks or reconnects
    ws3.simulateMessage(buildRawRgbaEnvelope(4, 2, 64));
    ws3.simulateClose(1006, "Late close");
    await vi.advanceTimersByTimeAsync(30_000);

    expect(phases).toHaveLength(phaseCountBeforeDisconnect);
    expect(frames).toHaveLength(frameCountBeforeDisconnect);
    expect(fetchMock).toHaveBeenCalledTimes(fetchCountBeforeDisconnect);
  });

  const statusBody = (webrtc: boolean) => ({
    health: "ok",
    canOperate: true,
    target: { kind: "manual", id: "manual", label: "Omarchy", origin: "https://s", displayId: "1" },
    ...(webrtc ? { webrtc: true } : {}),
  });
  const sessionOpened = (policy: string) =>
    JSON.stringify({
      type: "session_opened",
      payload: { policy, geometry: { width_px: 1280, height_px: 800 } },
    });
  const click = { type: "pointer_down", x: 0, y: 0, button: "left" } as const;

  it("sends relay input only while the current connection's policy allows it", async () => {
    vi.useFakeTimers();
    const transport = createDefaultComputerSpaceTransport(makeAccess(), {
      fetchImpl: async () => makeJsonResponse(200, statusBody(false)),
      WebSocketImpl: FakeWebSocket as unknown as typeof WebSocket,
      initialBackoffMs: 100,
    });
    transport.connect({ onPhaseChange: vi.fn(), onFrame: vi.fn() });
    await vi.advanceTimersByTimeAsync(0);
    const first = FakeWebSocket.instances[0]!;
    first.simulateOpen();
    expect(transport.sendInput(click)).toBe(false);
    first.simulateMessage(sessionOpened("allow_activation"));
    expect(transport.sendInput(click)).toBe(true);

    first.simulateClose();
    await vi.advanceTimersByTimeAsync(100);
    const second = FakeWebSocket.instances[1]!;
    second.simulateOpen();
    expect(transport.sendInput(click)).toBe(false);
    second.simulateMessage(sessionOpened("view_only"));
    expect(transport.sendInput(click)).toBe(false);
    transport.disconnect();
  });

  it.each([
    { label: "does not offer WebRTC", webrtc: false, supported: true },
    { label: "offers WebRTC to a browser without it", webrtc: true, supported: false },
  ])("goes straight to the relay when the server $label", async ({ webrtc, supported }) => {
    vi.useFakeTimers();
    vi.stubGlobal("RTCPeerConnection", supported ? vi.fn() : undefined);
    const transport = createDefaultComputerSpaceTransport(makeAccess(), {
      fetchImpl: async () => makeJsonResponse(200, statusBody(webrtc)),
      WebSocketImpl: FakeWebSocket as unknown as typeof WebSocket,
    });
    transport.connect({ onPhaseChange: vi.fn(), onFrame: vi.fn() });
    await vi.advanceTimersByTimeAsync(0);
    expect(FakeWebSocket.instances.map((socket) => new URL(socket.url).pathname)).toEqual([
      "/ws/computer-space/media",
    ]);
    transport.disconnect();
  });

  it("falls back from WebRTC to the relay, stays there on retries, and tries WebRTC again on reconnect()", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("RTCPeerConnection", vi.fn());
    const transport = createDefaultComputerSpaceTransport(makeAccess(), {
      fetchImpl: async () => makeJsonResponse(200, statusBody(true)),
      WebSocketImpl: FakeWebSocket as unknown as typeof WebSocket,
      initialBackoffMs: 100,
    });
    const paths = () => FakeWebSocket.instances.map((socket) => new URL(socket.url).pathname);
    transport.connect({ onPhaseChange: vi.fn(), onFrame: vi.fn() });
    await vi.advanceTimersByTimeAsync(0);
    const webRtc = FakeWebSocket.instances[0]!;
    expect(paths()).toEqual(["/ws/computer-space/webrtc"]);
    expect(new URL(webRtc.url).searchParams.get("wsTicket")).toBe("ticket-xyz-123");

    webRtc.simulateClose(4501, "webrtc off");
    await vi.advanceTimersByTimeAsync(0);
    expect(webRtc.closeCount).toBe(1);
    expect(paths().slice(1)).toEqual(["/ws/computer-space/media"]);
    const relay = FakeWebSocket.instances[1]!;
    relay.simulateOpen();
    relay.simulateMessage(sessionOpened("allow_activation"));
    expect(transport.sendInput(click)).toBe(true);

    relay.simulateClose();
    await vi.advanceTimersByTimeAsync(100);
    expect(paths().slice(2)).toEqual(["/ws/computer-space/media"]);

    transport.reconnect();
    await vi.advanceTimersByTimeAsync(0);
    expect(paths().slice(3)).toEqual(["/ws/computer-space/webrtc"]);

    const live = FakeWebSocket.instances[3]!;
    transport.disconnect();
    expect(live.closeCount).toBe(1);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(FakeWebSocket.instances).toHaveLength(4);
  });

  it("refreshes credentials instead of falling back when a WebRTC session is revoked", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("RTCPeerConnection", vi.fn());
    const onUnauthorized = vi.fn();
    const phases: string[] = [];
    const transport = createDefaultComputerSpaceTransport(makeAccess(), {
      fetchImpl: async () => makeJsonResponse(200, statusBody(true)),
      WebSocketImpl: FakeWebSocket as unknown as typeof WebSocket,
      initialBackoffMs: 100,
      maxUnauthorizedRetries: 1,
    });
    transport.connect({
      onPhaseChange: (phase) => phases.push(phase),
      onFrame: vi.fn(),
      onUnauthorized,
    });
    await vi.advanceTimersByTimeAsync(0);
    FakeWebSocket.instances[0]!.simulateClose(4401, "revoked");
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
    expect(FakeWebSocket.instances).toHaveLength(1);

    await vi.advanceTimersByTimeAsync(100);
    expect(new URL(FakeWebSocket.instances[1]!.url).pathname).toBe("/ws/computer-space/webrtc");
    FakeWebSocket.instances[1]!.simulateClose(4401, "revoked");
    await vi.advanceTimersByTimeAsync(30_000);
    expect(phases.at(-1)).toBe("error");
    expect(FakeWebSocket.instances).toHaveLength(2);
  });
});
