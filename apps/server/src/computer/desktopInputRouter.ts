import {
  COMPUTER_SPACE_HELD_INPUT_TIMEOUT_MS,
  COMPUTER_SPACE_INPUT_TOPIC,
  COMPUTER_SPACE_MAX_DATA_MESSAGE_BYTES,
  COMPUTER_SPACE_MAX_OBSERVATION_AGE_MS,
  ComputerSpaceDataViewerMessage,
  type ComputerSpaceDataInput,
  type ComputerSpaceDataPublisherMessage,
  type ComputerSpaceDataRejection,
  type ComputerSpaceDataState,
  type ComputerSpaceInputEvent,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

type PointerEvent = Extract<ComputerSpaceInputEvent, { readonly kind: "pointer" }>;
type MouseButton = NonNullable<PointerEvent["button"]>;
type Geometry = ComputerSpaceDataState["geometry"];

const decodeViewerMessage = Schema.decodeUnknownOption(
  Schema.fromJsonString(ComputerSpaceDataViewerMessage),
);

export interface DesktopDataPacket {
  readonly identity: string | undefined;
  readonly topic: string | undefined;
  readonly payload: Uint8Array;
}

export interface DesktopInputRouter {
  readonly receive: (packet: DesktopDataPacket) => void;
  /** Issues the next `state`; input must name a recent one. */
  readonly nextState: () => ComputerSpaceDataState;
  /** Releases held input once the viewer has gone quiet. */
  readonly checkHeldInput: () => void;
  readonly setGeometry: (size: { readonly widthPx: number; readonly heightPx: number }) => void;
  readonly viewerLeft: () => void;
  /** Releases held input and refuses everything after. */
  readonly close: () => void;
}

/**
 * Decides which data-channel messages reach the desktop. LiveKit's data grant is per room, not per
 * topic, so sender, scope, session and freshness are all checked here on every packet.
 */
export const makeDesktopInputRouter = (options: {
  readonly sessionId: string;
  readonly viewerIdentity: string;
  readonly canOperate: boolean;
  readonly geometry: { readonly widthPx: number; readonly heightPx: number };
  readonly now: () => number;
  /** `sequence` is undefined for releases the router makes itself. */
  readonly sendInput: (
    events: ReadonlyArray<ComputerSpaceInputEvent>,
    sequence: number | undefined,
  ) => void;
  readonly reply: (message: ComputerSpaceDataPublisherMessage) => void;
}): DesktopInputRouter => {
  const { sessionId } = options;
  const heldKeys = new Set<string>();
  const heldButtons = new Set<MouseButton>();
  let pointer = { x_normalized: 0, y_normalized: 0 };
  let geometry: Geometry = { epoch: 0, ...options.geometry };
  let tick = 0;
  // Issue times by tick, oldest first; expired ticks are dropped.
  const issuedAt = new Map<number, number>();
  let lastSequence = -1;
  let lastHeardAt = options.now();
  let closed = false;

  const releaseHeld = () => {
    if (heldKeys.size === 0 && heldButtons.size === 0) return;
    // `cancel` rather than `up`: the Space delivers a click on `up`, so releasing would press.
    const events: ComputerSpaceInputEvent[] = [
      ...Array.from(heldButtons, (button) => ({
        kind: "pointer" as const,
        phase: "cancel" as const,
        button,
        ...pointer,
        modifiers: [],
      })),
      ...Array.from(heldKeys, (key) => ({
        kind: "key" as const,
        key,
        state: "up" as const,
        modifiers: [],
        repeat: false,
      })),
    ];
    heldKeys.clear();
    heldButtons.clear();
    options.sendInput(events, undefined);
  };

  const trackHeld = (event: ComputerSpaceInputEvent) => {
    if (event.kind === "key") {
      if (event.state === "down") heldKeys.add(event.key);
      else heldKeys.delete(event.key);
      return;
    }
    if (event.kind !== "pointer") return;
    pointer = { x_normalized: event.x_normalized, y_normalized: event.y_normalized };
    if (event.phase === "cancel") heldButtons.clear();
    else if (event.button !== null && event.phase === "down") heldButtons.add(event.button);
    else if (event.button !== null && event.phase === "up") heldButtons.delete(event.button);
  };

  const isRecent = (observedTick: number) => {
    const issued = issuedAt.get(observedTick);
    return issued !== undefined && options.now() - issued <= COMPUTER_SPACE_MAX_OBSERVATION_AGE_MS;
  };

  const rejectionFor = (input: ComputerSpaceDataInput): ComputerSpaceDataRejection | undefined => {
    if (!options.canOperate) return "view_only";
    if (input.sequence <= lastSequence) return "stale_sequence";
    lastSequence = input.sequence;
    if (input.geometryEpoch !== geometry.epoch) return "stale_geometry";
    if (!isRecent(input.observedTick)) return "stale_observation";
    return undefined;
  };

  const receiveInput = (input: ComputerSpaceDataInput) => {
    const code = rejectionFor(input);
    if (code === undefined) {
      lastHeardAt = options.now();
      input.events.forEach(trackHeld);
      options.sendInput(input.events, input.sequence);
      return;
    }
    // A refused batch may have carried the release of something held.
    if (code === "stale_observation" || code === "stale_geometry") releaseHeld();
    options.reply({
      type: "input_result",
      sessionId,
      sequence: input.sequence,
      status: "rejected",
      code,
    });
  };

  return {
    receive: ({ identity, topic, payload }) => {
      if (closed || identity !== options.viewerIdentity || topic !== COMPUTER_SPACE_INPUT_TOPIC)
        return;
      if (payload.byteLength > COMPUTER_SPACE_MAX_DATA_MESSAGE_BYTES) return;
      const decoded = decodeViewerMessage(new TextDecoder().decode(payload));
      if (Option.isNone(decoded) || decoded.value.sessionId !== sessionId) return;
      const message = decoded.value;
      switch (message.type) {
        case "input":
          receiveInput(message);
          return;
        case "heartbeat":
          if (isRecent(message.observedTick)) lastHeardAt = options.now();
          return;
        case "release_all":
          releaseHeld();
      }
    },
    nextState: () => {
      const now = options.now();
      for (const [issuedTick, at] of issuedAt) {
        if (now - at <= COMPUTER_SPACE_MAX_OBSERVATION_AGE_MS) break;
        issuedAt.delete(issuedTick);
      }
      tick += 1;
      issuedAt.set(tick, now);
      return { type: "state", sessionId, tick, geometry };
    },
    checkHeldInput: () => {
      if (options.now() - lastHeardAt > COMPUTER_SPACE_HELD_INPUT_TIMEOUT_MS) releaseHeld();
    },
    setGeometry: (size) => {
      if (size.widthPx === geometry.widthPx && size.heightPx === geometry.heightPx) return;
      issuedAt.clear();
      releaseHeld();
      geometry = { epoch: geometry.epoch + 1, widthPx: size.widthPx, heightPx: size.heightPx };
    },
    viewerLeft: () => {
      issuedAt.clear();
      releaseHeld();
    },
    close: () => {
      if (closed) return;
      closed = true;
      releaseHeld();
    },
  };
};
