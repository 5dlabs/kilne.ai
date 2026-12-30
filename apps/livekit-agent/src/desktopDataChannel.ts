import {
  COMPUTER_SPACE_LIVEKIT_TOPICS,
  COMPUTER_SPACE_LOSSY_MAX_BYTES,
  COMPUTER_SPACE_RELIABLE_MAX_BYTES,
  ComputerSpaceLiveKitActionPacket,
  ComputerSpaceLiveKitInputPacket,
  ComputerSpaceLiveKitPointerPacket,
  ComputerSpaceLiveKitStatePacket,
  type ComputerSpaceLiveKitTopic,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

const decodePointer = Schema.decodeUnknownSync(
  Schema.fromJsonString(ComputerSpaceLiveKitPointerPacket),
);
const decodeInput = Schema.decodeUnknownSync(
  Schema.fromJsonString(ComputerSpaceLiveKitInputPacket),
);
const decodeAction = Schema.decodeUnknownSync(
  Schema.fromJsonString(ComputerSpaceLiveKitActionPacket),
);
const decodeState = Schema.decodeUnknownSync(
  Schema.fromJsonString(ComputerSpaceLiveKitStatePacket),
);

const encodePointer = Schema.encodeUnknownSync(
  Schema.fromJsonString(ComputerSpaceLiveKitPointerPacket),
);
const encodeInput = Schema.encodeUnknownSync(
  Schema.fromJsonString(ComputerSpaceLiveKitInputPacket),
);
const encodeAction = Schema.encodeUnknownSync(
  Schema.fromJsonString(ComputerSpaceLiveKitActionPacket),
);
const encodeState = Schema.encodeUnknownSync(
  Schema.fromJsonString(ComputerSpaceLiveKitStatePacket),
);

export type DesktopPacketByTopic = {
  readonly [COMPUTER_SPACE_LIVEKIT_TOPICS.pointer]: ComputerSpaceLiveKitPointerPacket;
  readonly [COMPUTER_SPACE_LIVEKIT_TOPICS.input]: ComputerSpaceLiveKitInputPacket;
  readonly [COMPUTER_SPACE_LIVEKIT_TOPICS.action]: ComputerSpaceLiveKitActionPacket;
  readonly [COMPUTER_SPACE_LIVEKIT_TOPICS.state]: ComputerSpaceLiveKitStatePacket;
};

export function isDesktopTopic(topic: string | undefined): topic is ComputerSpaceLiveKitTopic {
  return (
    topic === COMPUTER_SPACE_LIVEKIT_TOPICS.pointer ||
    topic === COMPUTER_SPACE_LIVEKIT_TOPICS.input ||
    topic === COMPUTER_SPACE_LIVEKIT_TOPICS.action ||
    topic === COMPUTER_SPACE_LIVEKIT_TOPICS.state
  );
}

/** Validates, JSON-serializes, and enforces LiveKit MTU / reliable size limits. */
export function encodeDesktopPacket<T extends ComputerSpaceLiveKitTopic>(
  topic: T,
  packet: DesktopPacketByTopic[T],
): Uint8Array {
  let json: string;
  let maxBytes: number;
  switch (topic) {
    case COMPUTER_SPACE_LIVEKIT_TOPICS.pointer:
      json = encodePointer(packet as ComputerSpaceLiveKitPointerPacket);
      maxBytes = COMPUTER_SPACE_LOSSY_MAX_BYTES;
      break;
    case COMPUTER_SPACE_LIVEKIT_TOPICS.input:
      json = encodeInput(packet as ComputerSpaceLiveKitInputPacket);
      maxBytes = COMPUTER_SPACE_RELIABLE_MAX_BYTES;
      break;
    case COMPUTER_SPACE_LIVEKIT_TOPICS.action:
      json = encodeAction(packet as ComputerSpaceLiveKitActionPacket);
      maxBytes = COMPUTER_SPACE_RELIABLE_MAX_BYTES;
      break;
    case COMPUTER_SPACE_LIVEKIT_TOPICS.state:
      json = encodeState(packet as ComputerSpaceLiveKitStatePacket);
      maxBytes = COMPUTER_SPACE_RELIABLE_MAX_BYTES;
      break;
  }
  const bytes = textEncoder.encode(json);
  if (bytes.byteLength > maxBytes) {
    throw new Error(`Desktop packet on ${topic} exceeds ${maxBytes} bytes (${bytes.byteLength}).`);
  }
  return bytes;
}

export type DesktopDataDispatchStatus =
  | "handled"
  | "ignored_topic"
  | "denied"
  | "dropped_stale"
  | "oversize"
  | "invalid";

export interface DesktopLatencySample {
  readonly topic: ComputerSpaceLiveKitTopic;
  readonly senderIdentity: string;
  readonly oneWayMs: number;
}

export interface DesktopDataChannelHandlers {
  readonly canOperate: (senderIdentity: string) => boolean;
  readonly now?: () => number;
  readonly onPointer?: (packet: ComputerSpaceLiveKitPointerPacket, senderIdentity: string) => void;
  readonly onInput?: (packet: ComputerSpaceLiveKitInputPacket, senderIdentity: string) => void;
  readonly onAction?: (packet: ComputerSpaceLiveKitActionPacket, senderIdentity: string) => void;
  readonly onState?: (packet: ComputerSpaceLiveKitStatePacket, senderIdentity: string) => void;
  readonly onLatencySample?: (sample: DesktopLatencySample) => void;
}

/**
 * Validates, authorizes, deduplicates stale lossy pointer moves, and measures one-way latency
 * for LiveKit desktop DataChannel packets.
 */
export function createDesktopDataChannelRouter(handlers: DesktopDataChannelHandlers) {
  const lastPointerSeq = new Map<string, number>();
  const now = handlers.now ?? (() => Date.now());

  const recordLatency = (
    topic: ComputerSpaceLiveKitTopic,
    senderIdentity: string,
    sentAt: number,
  ) => {
    if (!handlers.onLatencySample) return;
    const oneWayMs = now() - sentAt;
    if (Number.isFinite(oneWayMs)) {
      handlers.onLatencySample({ topic, senderIdentity, oneWayMs });
    }
  };

  return {
    dispatch(
      payload: Uint8Array,
      senderIdentity: string,
      topic: string | undefined,
    ): DesktopDataDispatchStatus {
      if (!isDesktopTopic(topic)) return "ignored_topic";

      const isLossy = topic === COMPUTER_SPACE_LIVEKIT_TOPICS.pointer;
      const maxBytes = isLossy ? COMPUTER_SPACE_LOSSY_MAX_BYTES : COMPUTER_SPACE_RELIABLE_MAX_BYTES;
      if (payload.byteLength > maxBytes) return "oversize";

      if (topic !== COMPUTER_SPACE_LIVEKIT_TOPICS.state && !handlers.canOperate(senderIdentity)) {
        return "denied";
      }

      let raw: string;
      try {
        raw = textDecoder.decode(payload);
      } catch {
        return "invalid";
      }

      try {
        switch (topic) {
          case COMPUTER_SPACE_LIVEKIT_TOPICS.pointer: {
            const packet = decodePointer(raw);
            const previous = lastPointerSeq.get(senderIdentity);
            if (previous !== undefined && packet.seq <= previous) {
              return "dropped_stale";
            }
            lastPointerSeq.set(senderIdentity, packet.seq);
            recordLatency(topic, senderIdentity, packet.t);
            handlers.onPointer?.(packet, senderIdentity);
            return "handled";
          }
          case COMPUTER_SPACE_LIVEKIT_TOPICS.input: {
            const packet = decodeInput(raw);
            recordLatency(topic, senderIdentity, packet.t);
            handlers.onInput?.(packet, senderIdentity);
            return "handled";
          }
          case COMPUTER_SPACE_LIVEKIT_TOPICS.action: {
            const packet = decodeAction(raw);
            recordLatency(topic, senderIdentity, packet.t);
            handlers.onAction?.(packet, senderIdentity);
            return "handled";
          }
          case COMPUTER_SPACE_LIVEKIT_TOPICS.state: {
            const packet = decodeState(raw);
            recordLatency(topic, senderIdentity, packet.t);
            handlers.onState?.(packet, senderIdentity);
            return "handled";
          }
        }
      } catch {
        return "invalid";
      }
    },
    clearSender(senderIdentity: string) {
      lastPointerSeq.delete(senderIdentity);
    },
  };
}
