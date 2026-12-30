import * as Schema from "effect/Schema";

import { ComputerSpaceInputEvent } from "./computerSpace.ts";
import { LiveKitProjectUrl } from "./voiceSession.ts";

/**
 * Opt-in alternative to the `rcdp.v2` relay, with the same credentials. The server sends one
 * `ComputerSpaceWebRtcReady`; the viewer then joins that LiveKit room. This socket is the session:
 * closing it, from either side, stops the video and releases held input.
 */
export const COMPUTER_SPACE_WEBRTC_PATH = "/ws/computer-space/webrtc";

/** The viewer's session was revoked or expired. Do not fall back without new credentials. */
export const COMPUTER_SPACE_REVOKED_CLOSE_CODE = 4401;
/** WebRTC is off, unconfigured, or failed here; use the `rcdp.v2` relay. */
export const COMPUTER_SPACE_WEBRTC_FALLBACK_CLOSE_CODE = 4501;

export const COMPUTER_SPACE_DESKTOP_TRACK = "t3-desktop-video";
/** Viewer -> publisher, reliable: `ComputerSpaceDataViewerMessage`. */
export const COMPUTER_SPACE_INPUT_TOPIC = "t3.desktop.input.v1";
/** Publisher -> viewer: `ComputerSpaceDataPublisherMessage`. */
export const COMPUTER_SPACE_STATE_TOPIC = "t3.desktop.state.v1";

/** LiveKit drops larger reliable packets. Counts UTF-8 bytes. */
export const COMPUTER_SPACE_MAX_DATA_MESSAGE_BYTES = 15_000;
/** How often the publisher sends `state`. */
export const COMPUTER_SPACE_STATE_INTERVAL_MS = 500;
/** Input based on a `state` older than this is refused as `stale_observation`. */
export const COMPUTER_SPACE_MAX_OBSERVATION_AGE_MS = 2_500;
/** With input held, this long without a viewer message releases it. */
export const COMPUTER_SPACE_HELD_INPUT_TIMEOUT_MS = 3_000;

const SessionId = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(64));
const Counter = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));

/** The only message on the signalling socket, sent once the publisher has live video. */
export const ComputerSpaceWebRtcReady = Schema.Struct({
  type: Schema.Literal("webrtc_ready"),
  sessionId: SessionId,
  url: LiveKitProjectUrl,
  /** Joins only this room. It can publish data only when `canOperate`, and never media. */
  token: Schema.String.check(Schema.isMinLength(1)),
  /** Ignore tracks and data from any other participant. */
  publisherIdentity: Schema.String.check(Schema.isMinLength(1)),
  canOperate: Schema.Boolean,
});
export type ComputerSpaceWebRtcReady = typeof ComputerSpaceWebRtcReady.Type;

export const ComputerSpaceDataInput = Schema.Struct({
  type: Schema.Literal("input"),
  sessionId: SessionId,
  /** Per batch, strictly increasing within a session. A refused sequence is spent. */
  sequence: Counter,
  /** `tick` of the newest `state` the viewer had when the user acted. */
  observedTick: Counter,
  /** `geometry.epoch` the coordinates were normalized against. */
  geometryEpoch: Counter,
  events: Schema.Array(ComputerSpaceInputEvent).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(64),
  ),
});
export type ComputerSpaceDataInput = typeof ComputerSpaceDataInput.Type;

/** Send one per received `state` while operating, so input held without events stays held. */
export const ComputerSpaceDataHeartbeat = Schema.Struct({
  type: Schema.Literal("heartbeat"),
  sessionId: SessionId,
  observedTick: Counter,
});

/** Send when the viewer loses focus or hides. */
export const ComputerSpaceDataReleaseAll = Schema.Struct({
  type: Schema.Literal("release_all"),
  sessionId: SessionId,
});

export const ComputerSpaceDataViewerMessage = Schema.Union([
  ComputerSpaceDataInput,
  ComputerSpaceDataHeartbeat,
  ComputerSpaceDataReleaseAll,
]);
export type ComputerSpaceDataViewerMessage = typeof ComputerSpaceDataViewerMessage.Type;

/** Sent unreliably: keep the highest `tick`. */
export const ComputerSpaceDataState = Schema.Struct({
  type: Schema.Literal("state"),
  sessionId: SessionId,
  tick: Counter,
  geometry: Schema.Struct({
    epoch: Counter,
    widthPx: Schema.Int.check(Schema.isGreaterThan(0)),
    heightPx: Schema.Int.check(Schema.isGreaterThan(0)),
  }),
});
export type ComputerSpaceDataState = typeof ComputerSpaceDataState.Type;

export const ComputerSpaceDataRejection = Schema.Literals([
  "view_only",
  "stale_sequence",
  "stale_observation",
  "stale_geometry",
]);
export type ComputerSpaceDataRejection = typeof ComputerSpaceDataRejection.Type;

/**
 * What became of an `input` batch. `rejected` never reached the desktop; `delivered` and
 * `undelivered` are the Space's own answer. After a disconnect a batch without a result is
 * uncertain: look again before repeating it.
 */
export const ComputerSpaceDataInputResult = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("input_result"),
    sessionId: SessionId,
    sequence: Counter,
    status: Schema.Literal("rejected"),
    code: ComputerSpaceDataRejection,
  }),
  Schema.Struct({
    type: Schema.Literal("input_result"),
    sessionId: SessionId,
    sequence: Counter,
    status: Schema.Literals(["delivered", "undelivered"]),
  }),
]);
export type ComputerSpaceDataInputResult = typeof ComputerSpaceDataInputResult.Type;

export const ComputerSpaceDataPublisherMessage = Schema.Union([
  ComputerSpaceDataState,
  ComputerSpaceDataInputResult,
]);
export type ComputerSpaceDataPublisherMessage = typeof ComputerSpaceDataPublisherMessage.Type;
