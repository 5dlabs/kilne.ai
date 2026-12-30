import * as Schema from "effect/Schema";

/**
 * Computer Space: a remote desktop (a cua-spacesd "Space") streamed through this server.
 *
 * The media socket is an `rcdp.v2` relay. The server opens the upstream media session with
 * its own credential, then forwards every upstream frame to the client unchanged and only
 * the client messages in `ComputerSpaceClientMessage`, with `session_id` filled in.
 */
export const COMPUTER_SPACE_STATUS_PATH = "/api/computer-space/status";
/** Authenticate with a `media` WebSocket ticket (`?wsTicket=`) or the session cookie. */
export const COMPUTER_SPACE_MEDIA_PATH = "/ws/computer-space/media";

/** No Space is configured, or the Space refused or failed to open a media session. */
export const COMPUTER_SPACE_UNAVAILABLE_CLOSE_CODE = 4503;
/** The viewer fell too far behind the stream; reconnect. */
export const COMPUTER_SPACE_SLOW_VIEWER_CLOSE_CODE = 4509;

export const ComputerSpaceManualTarget = Schema.Struct({
  kind: Schema.Literal("manual"),
  id: Schema.String,
  label: Schema.String,
  origin: Schema.String,
  displayId: Schema.String,
});
export type ComputerSpaceManualTarget = typeof ComputerSpaceManualTarget.Type;

/** Reserved for Spaces a cluster operator provisions on demand. */
export const ComputerSpaceOperatorTarget = Schema.Struct({
  kind: Schema.Literal("operator"),
  id: Schema.String,
  label: Schema.String,
  origin: Schema.String,
  displayId: Schema.String,
  namespace: Schema.String,
  spaceName: Schema.String,
});
export type ComputerSpaceOperatorTarget = typeof ComputerSpaceOperatorTarget.Type;

/** Where a Space is. Credentials never appear here: the server holds them. */
export const ComputerSpaceTarget = Schema.Union([
  ComputerSpaceManualTarget,
  ComputerSpaceOperatorTarget,
]);
export type ComputerSpaceTarget = typeof ComputerSpaceTarget.Type;

export const ComputerSpaceHealth = Schema.Literals([
  "ok",
  "not-configured",
  "unreachable",
  "unauthorized",
]);
export type ComputerSpaceHealth = typeof ComputerSpaceHealth.Type;

/** `GET COMPUTER_SPACE_STATUS_PATH` (orchestration:read). */
export const ComputerSpaceStatus = Schema.Struct({
  health: ComputerSpaceHealth,
  target: Schema.NullOr(ComputerSpaceTarget),
  /** Whether this session's scopes allow sending input (orchestration:operate). */
  canOperate: Schema.Boolean,
  /** True when `COMPUTER_SPACE_WEBRTC_PATH` is worth trying before the media relay. */
  webrtc: Schema.optionalKey(Schema.Boolean),
});
export type ComputerSpaceStatus = typeof ComputerSpaceStatus.Type;

// Input events (rcdp.v2 `InteractiveInputEvent`).

export const ComputerSpaceModifier = Schema.Literals(["shift", "control", "option", "command"]);
export type ComputerSpaceModifier = typeof ComputerSpaceModifier.Type;

const Normalized = Schema.Number.check(Schema.isBetween({ minimum: 0, maximum: 1 }));

export const ComputerSpacePointerEvent = Schema.Struct({
  kind: Schema.Literal("pointer"),
  phase: Schema.Literals(["move", "down", "up", "cancel"]),
  /** `null` for moves. */
  button: Schema.NullOr(Schema.Literals(["left", "middle", "right"])),
  x_normalized: Normalized,
  y_normalized: Normalized,
  modifiers: Schema.Array(ComputerSpaceModifier),
});

export const ComputerSpaceScrollEvent = Schema.Struct({
  kind: Schema.Literal("scroll"),
  x_normalized: Normalized,
  y_normalized: Normalized,
  delta_x: Schema.Finite,
  delta_y: Schema.Finite,
  phase: Schema.Literal("none"),
  momentum_phase: Schema.Literal("none"),
  /** True for pixel deltas (`WheelEvent.deltaMode === 0`). */
  precise: Schema.Boolean,
});

/** Printable text without ctrl/alt/meta, sent on keydown only. */
export const ComputerSpaceTextEvent = Schema.Struct({
  kind: Schema.Literal("text_commit"),
  text: Schema.String.check(Schema.isMaxLength(4096)),
});

export const ComputerSpaceKeyEvent = Schema.Struct({
  kind: Schema.Literal("key"),
  /** `KeyboardEvent.key` lowercased, with `" "` sent as `"space"` (`"enter"`, `"arrowleft"`, `"control"`). */
  key: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(32)),
  state: Schema.Literals(["down", "up"]),
  modifiers: Schema.Array(ComputerSpaceModifier),
  repeat: Schema.Boolean,
});

export const ComputerSpaceInputEvent = Schema.Union([
  ComputerSpacePointerEvent,
  ComputerSpaceScrollEvent,
  ComputerSpaceTextEvent,
  ComputerSpaceKeyEvent,
]);
export type ComputerSpaceInputEvent = typeof ComputerSpaceInputEvent.Type;

const COMPUTER_SPACE_MAX_INPUT_BATCH = 256;

// Client -> server text messages. `session_id` is omitted: the server owns it.

/**
 * Sequences are per socket: the first batch may start anywhere, later batches must start at
 * the previous `first_sequence + events.length`. On `input_sequence_gap`, resume from
 * `expected_sequence`.
 */
export const ComputerSpaceInteractiveInput = Schema.Struct({
  type: Schema.Literal("interactive_input"),
  payload: Schema.Struct({
    first_sequence: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
    events: Schema.Array(ComputerSpaceInputEvent).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(COMPUTER_SPACE_MAX_INPUT_BATCH),
    ),
  }),
});

/** Send after each decoded video frame; upstream keeps only the newest frame until acked. */
export const ComputerSpaceFrameAck = Schema.Struct({
  type: Schema.Literal("frame_ack"),
  payload: Schema.Struct({
    sequence: Schema.Number,
    decode_queue: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  }),
});

export const ComputerSpaceRequestKeyframe = Schema.Struct({
  type: Schema.Literal("request_keyframe"),
  payload: Schema.optionalKey(Schema.Struct({})),
});

export const ComputerSpaceGetStats = Schema.Struct({
  type: Schema.Literal("get_stats"),
  payload: Schema.optionalKey(Schema.Struct({})),
});

export const ComputerSpaceClientMessage = Schema.Union([
  ComputerSpaceInteractiveInput,
  ComputerSpaceFrameAck,
  ComputerSpaceRequestKeyframe,
  ComputerSpaceGetStats,
]);
export type ComputerSpaceClientMessage = typeof ComputerSpaceClientMessage.Type;

export const COMPUTER_SPACE_MAX_CLIENT_MESSAGE_BYTES = 256 * 1024;

// Server -> client. Text frames are rcdp.v2 JSON `{ type, payload }`, relayed unchanged:
// `hello`, `session_opened`, `lifecycle`, `interactive_input_acknowledgement`,
// `keyframe_requested`, `stats`, `audio_config`, and `error` ({ code, message, expected_sequence? }).
// Binary frames are video (below) or `RAU2` audio packets.

export const ComputerSpaceGeometry = Schema.Struct({
  width_px: Schema.Number,
  height_px: Schema.Number,
  scale_factor: Schema.optionalKey(Schema.Number),
});
export type ComputerSpaceGeometry = typeof ComputerSpaceGeometry.Type;

export const ComputerSpaceSessionOpened = Schema.Struct({
  type: Schema.Literal("session_opened"),
  payload: Schema.Struct({
    session_id: Schema.String,
    geometry: ComputerSpaceGeometry,
    codec: Schema.String,
    capabilities: Schema.Array(Schema.String),
    /** `allow_activation` when input is allowed, `view_only` otherwise. */
    policy: Schema.String,
  }),
});
export type ComputerSpaceSessionOpened = typeof ComputerSpaceSessionOpened.Type;

export const ComputerSpaceVideoFrameHeader = Schema.Struct({
  direction: Schema.Literal("video"),
  message: Schema.Struct({
    session_id: Schema.String,
    sequence: Schema.Number,
    geometry_epoch: Schema.Number,
    /** A change means reconfigure the decoder from the next keyframe. */
    codec_epoch: Schema.Number,
    width_px: Schema.Number,
    height_px: Schema.Number,
    capture_timestamp_us: Schema.Number,
    codec: Schema.String,
    keyframe: Schema.Boolean,
  }),
});
export type ComputerSpaceVideoFrameHeader = typeof ComputerSpaceVideoFrameHeader.Type;

export interface ComputerSpaceVideoFrame {
  readonly header: unknown;
  /** One H.264 Annex-B access unit; keyframes carry SPS/PPS in band. */
  readonly payload: Uint8Array;
}

const AUDIO_MAGIC = [0x52, 0x41, 0x55, 0x32]; // "RAU2"

/**
 * Splits a binary media frame: u32be header length, u32be payload length, UTF-8 JSON header,
 * payload. Returns undefined for audio packets and malformed frames.
 */
export const decodeComputerSpaceVideoFrame = (
  bytes: Uint8Array,
): ComputerSpaceVideoFrame | undefined => {
  if (bytes.byteLength < 8) return undefined;
  if (AUDIO_MAGIC.every((byte, index) => bytes[index] === byte)) return undefined;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const headerLength = view.getUint32(0);
  const payloadLength = view.getUint32(4);
  if (8 + headerLength + payloadLength !== bytes.byteLength) return undefined;
  let header: unknown;
  try {
    header = JSON.parse(new TextDecoder().decode(bytes.subarray(8, 8 + headerLength)));
  } catch {
    return undefined;
  }
  return { header, payload: bytes.subarray(8 + headerLength) };
};
