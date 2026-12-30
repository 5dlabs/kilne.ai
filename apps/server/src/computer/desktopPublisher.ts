import {
  COMPUTER_SPACE_STATE_INTERVAL_MS,
  ComputerSpaceVideoFrameHeader,
  decodeComputerSpaceVideoFrame,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { makeDesktopInputRouter, type DesktopInputRouter } from "./desktopInputRouter.ts";
import { openH264Decoder, type H264Decoder } from "./h264Decoder.ts";
import {
  openLiveKitDesktopPeer,
  type DesktopPeer,
  type OpenDesktopPeerInput,
} from "./LiveKitDesktopPeer.ts";

/** Frames in the decoder this long mean the picture is frozen. */
const DECODER_STALL_MS = 5_000;

const decodeFrameHeader = Schema.decodeUnknownOption(ComputerSpaceVideoFrameHeader);
const decodeControlMessage = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Union([
      Schema.Struct({
        type: Schema.Literal("interactive_input_acknowledgement"),
        payload: Schema.Struct({ through_sequence: Schema.Number, delivered: Schema.Boolean }),
      }),
      Schema.Struct({
        type: Schema.Literal("error"),
        payload: Schema.Struct({
          code: Schema.Literal("input_sequence_gap"),
          expected_sequence: Schema.Number,
        }),
      }),
    ]),
  ),
);

export interface DesktopPublisher {
  /** One frame from the Space's `rcdp.v2` media socket. */
  readonly receive: (frame: string | Uint8Array) => void;
  /** Synchronously releases held input and stops accepting more; resolves once the room is left. */
  readonly stop: () => Promise<void>;
}

/** Turns one Space media session into one LiveKit viewer session. */
export const openDesktopPublisher = (options: {
  readonly sessionId: string;
  /** The Space's own session id, which its messages must carry. */
  readonly mediaSessionId: string;
  readonly url: string;
  readonly token: string;
  readonly viewerIdentity: string;
  readonly canOperate: boolean;
  readonly sendUpstream: (message: string) => void;
  /** The track is published and has a picture. */
  readonly onReady: () => void;
  /** The session cannot continue. Not called after `stop`. */
  readonly onFailure: () => void;
  readonly openPeer?: (input: OpenDesktopPeerInput) => Promise<DesktopPeer>;
  readonly openDecoder?: typeof openH264Decoder;
}): DesktopPublisher => {
  const openPeer = options.openPeer ?? openLiveKitDesktopPeer;
  const openDecoder = options.openDecoder ?? openH264Decoder;
  const now = () => performance.now();
  const controller = new AbortController();
  let stopping: Promise<void> | undefined;
  let peer: DesktopPeer | undefined;
  let peerOpening: Promise<void> | undefined;
  let router: DesktopInputRouter | undefined;
  let decoder: H264Decoder | undefined;
  let source: { width: number; height: number; codecEpoch: number } | undefined;
  let latest: { frame: Uint8Array<ArrayBuffer>; width: number; height: number } | undefined;
  let publishedSinceTick = false;
  let ready = false;
  let keyframeRequested = false;
  let nextInputSequence = 0;
  const decoding: Array<{ readonly sequence: number; readonly at: number }> = [];
  /** Viewer sequences awaiting the Space's answer, by the last upstream sequence of the batch. */
  const awaitingDelivery = new Map<number, number>();

  const toUpstream = (type: string, payload: object) =>
    options.sendUpstream(
      JSON.stringify({ type, payload: { ...payload, session_id: options.mediaSessionId } }),
    );

  const fail = () => {
    if (stopping !== undefined) return;
    void stop();
    options.onFailure();
  };

  const publishLatest = () => {
    if (peer === undefined || latest === undefined) return;
    try {
      peer.publishFrame(latest.frame, latest.width, latest.height);
    } catch {
      fail();
      return;
    }
    publishedSinceTick = true;
    if (ready) return;
    ready = true;
    options.onReady();
  };

  const tick = () => {
    const oldest = decoding[0];
    if (oldest !== undefined && now() - oldest.at > DECODER_STALL_MS) {
      fail();
      return;
    }
    router?.checkHeldInput();
    // An idle desktop sends no frames, but a late or lossy viewer still needs a picture.
    if (!publishedSinceTick) publishLatest();
    publishedSinceTick = false;
    if (ready && latest !== undefined && router !== undefined) peer?.send(router.nextState());
  };
  // @effect-diagnostics-next-line globalTimers:off -- Callback-driven media peer, cleared by `stop`.
  const timer = setInterval(tick, COMPUTER_SPACE_STATE_INTERVAL_MS);

  const stop = () => {
    stopping ??= (async () => {
      router?.close();
      clearInterval(timer);
      decoder?.stop();
      controller.abort();
      await peerOpening;
      await peer?.stop();
    })();
    return stopping;
  };

  const connectPeer = (width: number, height: number) =>
    openPeer({
      url: options.url,
      token: options.token,
      viewerIdentity: options.viewerIdentity,
      width,
      height,
      signal: controller.signal,
      onData: (packet) => router?.receive(packet),
      onViewerLeft: () => router?.releaseHeld(),
      onEnd: fail,
    }).then((opened) => {
      peer = opened;
      if (stopping === undefined) publishLatest();
    }, fail);

  const startSource = (width: number, height: number, codecEpoch: number) => {
    source = { width, height, codecEpoch };
    decoder?.stop();
    latest = undefined;
    decoding.length = 0;
    const geometry = { widthPx: width, heightPx: height };
    // I420 needs even dimensions.
    const evenWidth = width - (width % 2);
    const evenHeight = height - (height % 2);
    if (router === undefined)
      router = makeDesktopInputRouter({
        sessionId: options.sessionId,
        viewerIdentity: options.viewerIdentity,
        canOperate: options.canOperate,
        geometry,
        now,
        sendInput: (events, sequence) => {
          const first = nextInputSequence;
          nextInputSequence += events.length;
          if (sequence !== undefined) awaitingDelivery.set(nextInputSequence - 1, sequence);
          toUpstream("interactive_input", { first_sequence: first, events });
        },
        reply: (message) => peer?.send(message),
      });
    else router.setGeometry(geometry);
    decoder = openDecoder({
      width: evenWidth,
      height: evenHeight,
      onFrame: (frame) => {
        const decoded = decoding.shift();
        if (decoded !== undefined) toUpstream("frame_ack", { sequence: decoded.sequence });
        latest = { frame, width: evenWidth, height: evenHeight };
        publishLatest();
      },
      onFailure: fail,
    });
    peerOpening ??= connectPeer(evenWidth, evenHeight);
  };

  const receiveVideo = (bytes: Uint8Array) => {
    const video = decodeComputerSpaceVideoFrame(bytes);
    if (video === undefined) return;
    const header = decodeFrameHeader(video.header);
    if (Option.isNone(header) || header.value.message.session_id !== options.mediaSessionId) return;
    const { width_px, height_px, codec_epoch, keyframe, sequence } = header.value.message;
    const changed =
      source === undefined ||
      source.width !== width_px ||
      source.height !== height_px ||
      source.codecEpoch !== codec_epoch;
    if (changed) {
      if (!keyframe) {
        // Unacknowledged frames would stall the Space before the keyframe arrives.
        toUpstream("frame_ack", { sequence });
        if (!keyframeRequested) toUpstream("request_keyframe", {});
        keyframeRequested = true;
        return;
      }
      keyframeRequested = false;
      startSource(width_px, height_px, codec_epoch);
    }
    if (stopping !== undefined) return;
    decoding.push({ sequence, at: now() });
    decoder?.decode(video.payload);
  };

  const receiveControl = (text: string) => {
    const message = decodeControlMessage(text);
    if (Option.isNone(message)) return;
    if (message.value.type === "error") {
      // Batches the Space refused stay unanswered, which the viewer must treat as uncertain.
      nextInputSequence = message.value.payload.expected_sequence;
      awaitingDelivery.clear();
      return;
    }
    const { through_sequence, delivered } = message.value.payload;
    const sequence = awaitingDelivery.get(through_sequence);
    if (sequence === undefined) return;
    awaitingDelivery.delete(through_sequence);
    peer?.send({
      type: "input_result",
      sessionId: options.sessionId,
      sequence,
      status: delivered ? "delivered" : "undelivered",
    });
  };

  return {
    receive: (frame) => {
      if (stopping !== undefined) return;
      if (typeof frame === "string") receiveControl(frame);
      else receiveVideo(frame);
    },
    stop,
  };
};
