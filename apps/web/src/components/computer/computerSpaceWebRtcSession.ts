import {
  COMPUTER_SPACE_MAX_OBSERVATION_AGE_MS,
  ComputerSpaceDataPublisherMessage,
  type ComputerSpaceDataState,
  type ComputerSpaceDataViewerMessage,
  ComputerSpaceWebRtcReady,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { toWireInputEvent } from "./computerSpaceRcdpInput";
import type {
  ComputerSpaceDecodedFrame,
  ComputerSpaceInputEvent,
  ComputerSpaceResolution,
} from "./computerSpaceTypes";

const DEFAULT_START_TIMEOUT_MS = 10_000;
/** Past this many unsent packets, pointer moves are dropped: only the newest position matters. */
const MAX_PENDING_PACKETS = 8;
/** Keeps a paste inside one data packet even when every character is JSON-escaped. */
const TEXT_CHUNK_LENGTH = 2_000;
/** Video may be scaled down in transit; a larger aspect difference means it predates `geometry`. */
const ASPECT_TOLERANCE = 0.02;

const decodeReady = Schema.decodeUnknownOption(Schema.fromJsonString(ComputerSpaceWebRtcReady));
const decodePublisherMessage = Schema.decodeUnknownOption(
  Schema.fromJsonString(ComputerSpaceDataPublisherMessage),
);

export interface ComputerSpaceRoomFrame {
  readonly source: HTMLVideoElement;
  readonly width: number;
  readonly height: number;
}

export interface ComputerSpaceRoomInput {
  readonly url: string;
  readonly token: string;
  readonly publisherIdentity: string;
  readonly ownerDocument: Document;
  readonly onVideo: () => void;
  readonly onFrame: (frame: ComputerSpaceRoomFrame) => void;
  readonly onState: (payload: Uint8Array) => void;
  readonly onInterrupted: () => void;
  readonly onRestored: () => void;
  readonly onClosed: (detail: string) => void;
}

export interface ComputerSpaceRoom {
  readonly publish: (payload: Uint8Array) => Promise<void>;
  readonly close: () => void;
}

export type ConnectComputerSpaceRoom = (input: ComputerSpaceRoomInput) => ComputerSpaceRoom;

export interface ComputerSpaceWebRtcSessionInput {
  readonly url: string;
  readonly WebSocketImpl: typeof globalThis.WebSocket;
  readonly loadRoom: () => Promise<ConnectComputerSpaceRoom>;
  readonly ownerDocument: () => Document;
  readonly startTimeoutMs?: number;
  readonly onLive: () => void;
  readonly onInterrupted: () => void;
  readonly onFrame: (frame: ComputerSpaceDecodedFrame) => void;
  /** Called once, after the session has released everything. `code` is set when the socket closed. */
  readonly onEnded: (end: { readonly detail: string; readonly code?: number }) => void;
}

export interface ComputerSpaceWebRtcSession {
  readonly sendInput: (event: ComputerSpaceInputEvent) => boolean;
  readonly releaseInput: () => void;
  readonly close: () => void;
}

function isRelease(event: ComputerSpaceInputEvent): boolean {
  return event.type === "pointer_up" || event.type === "key_up";
}

function chunkText(text: string): string[] {
  const chunks: string[] = [];
  for (let start = 0; start < text.length;) {
    let end = Math.min(text.length, start + TEXT_CHUNK_LENGTH);
    const last = text.charCodeAt(end - 1);
    if (end < text.length && last >= 0xd800 && last <= 0xdbff) end -= 1;
    chunks.push(text.slice(start, end));
    start = end;
  }
  return chunks;
}

/**
 * One viewer session over `COMPUTER_SPACE_WEBRTC_PATH`. Input is refused until this session has
 * shown a frame and holds a recent `state`, and is never queued or retried: a late click would
 * land on a screen the user is no longer looking at.
 */
export function openComputerSpaceWebRtcSession(
  input: ComputerSpaceWebRtcSessionInput,
): ComputerSpaceWebRtcSession {
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  let closed = false;
  let ready: ComputerSpaceWebRtcReady | null = null;
  let room: ComputerSpaceRoom | null = null;
  let canOperate = false;
  let interrupted = false;
  let lastTick = -1;
  let observed: { readonly state: ComputerSpaceDataState; readonly receivedAt: number } | null =
    null;
  let latestFrame: ComputerSpaceRoomFrame | null = null;
  /** The size the viewer was given, or null until this connection has painted a frame. */
  let shownSize: ComputerSpaceResolution | null = null;
  const unconfirmedReleases = new Set<number>();
  let sequence = 0;
  let pendingPackets = 0;

  const socket = new input.WebSocketImpl(input.url);

  const close = () => {
    if (closed) return;
    closed = true;
    clearTimeout(startTimer);
    socket.onmessage = null;
    socket.onclose = null;
    room?.close();
    room = null;
    socket.close();
  };

  const end = (detail: string, code?: number) => {
    if (closed) return;
    close();
    input.onEnded({ detail, ...(code !== undefined ? { code } : {}) });
  };

  const startTimer = setTimeout(
    () => end("The desktop video did not start in time."),
    input.startTimeoutMs ?? DEFAULT_START_TIMEOUT_MS,
  );

  const publish = (message: ComputerSpaceDataViewerMessage): boolean => {
    if (closed || room === null) return false;
    pendingPackets += 1;
    room.publish(encoder.encode(JSON.stringify(message))).then(
      () => {
        pendingPackets -= 1;
      },
      () => {
        pendingPackets -= 1;
        // Packets fail while the room reconnects; the publisher's own timeout covers that gap.
        if (!interrupted) end("The desktop stopped accepting input.");
      },
    );
    return true;
  };

  const releaseInput = () => {
    if (ready !== null && canOperate) {
      publish({ type: "release_all", sessionId: ready.sessionId });
    }
  };

  const showFrame = (frame: ComputerSpaceRoomFrame) => {
    const geometry = observed?.state.geometry;
    const matches =
      geometry !== undefined &&
      Math.abs((frame.width * geometry.heightPx) / (frame.height * geometry.widthPx) - 1) <=
        ASPECT_TOLERANCE;
    // Report the desktop's size, not the encoded size, so mapping survives bandwidth downscaling.
    const size = matches
      ? { width: geometry.widthPx, height: geometry.heightPx }
      : { width: frame.width, height: frame.height };
    shownSize = size;
    input.onFrame({ source: frame.source, ...size, codec: "webrtc" });
  };

  const handleFrame = (frame: ComputerSpaceRoomFrame) => {
    if (closed || interrupted) return;
    clearTimeout(startTimer);
    latestFrame = frame;
    showFrame(frame);
  };

  const handleState = (payload: Uint8Array) => {
    if (closed || ready === null) return;
    const message = Option.getOrNull(decodePublisherMessage(decoder.decode(payload)));
    if (message === null || message.sessionId !== ready.sessionId) return;
    if (message.type === "input_result") {
      if (message.status === "rejected" && message.code === "view_only") canOperate = false;
      // Heartbeats would keep a button or key held if its release never landed.
      if (unconfirmedReleases.delete(message.sequence) && message.status !== "delivered") {
        releaseInput();
      }
      return;
    }
    if (message.tick <= lastTick) return;
    lastTick = message.tick;
    if (interrupted) return;
    const geometryChanged = observed?.state.geometry.epoch !== message.geometry.epoch;
    observed = { state: message, receivedAt: performance.now() };
    // An unchanging desktop may send no further frame to pick up the new size.
    if (geometryChanged && latestFrame !== null) showFrame(latestFrame);
    if (canOperate && !interrupted) {
      publish({ type: "heartbeat", sessionId: ready.sessionId, observedTick: message.tick });
    }
  };

  const join = async (session: ComputerSpaceWebRtcReady) => {
    try {
      const connectRoom = await input.loadRoom();
      if (closed) return;
      room = connectRoom({
        url: session.url,
        token: session.token,
        publisherIdentity: session.publisherIdentity,
        ownerDocument: input.ownerDocument(),
        onVideo: () => {
          if (!closed && !interrupted) input.onLive();
        },
        onFrame: handleFrame,
        onState: handleState,
        onInterrupted: () => {
          if (closed || interrupted) return;
          interrupted = true;
          observed = null;
          latestFrame = null;
          shownSize = null;
          input.onInterrupted();
        },
        onRestored: () => {
          if (closed || !interrupted) return;
          interrupted = false;
          input.onLive();
        },
        onClosed: (detail) => end(detail),
      });
    } catch {
      end("Could not start the desktop video.");
    }
  };

  socket.onmessage = (event: MessageEvent) => {
    if (closed || ready !== null) return;
    const session = Option.getOrNull(decodeReady(event.data));
    if (session === null) {
      end("The desktop session sent an unexpected reply.");
      return;
    }
    ready = session;
    canOperate = session.canOperate;
    void join(session);
  };
  socket.onclose = (event: CloseEvent) =>
    end(event.reason.trim() || "The desktop session closed.", event.code);

  const sendInput = (event: ComputerSpaceInputEvent): boolean => {
    if (closed || ready === null || !canOperate || interrupted) return false;
    if (observed === null || shownSize === null) return false;
    if (performance.now() - observed.receivedAt > COMPUTER_SPACE_MAX_OBSERVATION_AGE_MS) {
      return false;
    }
    const { geometry, tick } = observed.state;
    if (
      "x" in event &&
      (shownSize.width !== geometry.widthPx || shownSize.height !== geometry.heightPx)
    ) {
      return false;
    }
    if (event.type === "pointer_move" && pendingPackets >= MAX_PENDING_PACKETS) return false;

    const wire = toWireInputEvent(event, shownSize);
    if (wire === null) return false;
    const batches =
      wire.kind === "text_commit"
        ? chunkText(wire.text).map((text) => ({ ...wire, text }))
        : [wire];
    const { sessionId } = ready;
    for (const batch of batches) {
      const sent = publish({
        type: "input",
        sessionId,
        sequence,
        observedTick: tick,
        geometryEpoch: geometry.epoch,
        events: [batch],
      });
      if (!sent) return false;
      if (isRelease(event)) unconfirmedReleases.add(sequence);
      sequence += 1;
    }
    return batches.length > 0;
  };

  return {
    sendInput(event) {
      const sent = sendInput(event);
      if (!sent && isRelease(event)) releaseInput();
      return sent;
    },
    releaseInput,
    close,
  };
}
