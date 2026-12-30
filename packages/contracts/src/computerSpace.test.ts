import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import {
  ComputerSpaceLiveKitActionPacket,
  ComputerSpaceLiveKitPointerPacket,
  decodeComputerSpaceVideoFrame,
} from "./computerSpace.ts";

const frame = (header: string, payload: Uint8Array, declaredPayload = payload.byteLength) => {
  const headerBytes = new TextEncoder().encode(header);
  const out = new Uint8Array(8 + headerBytes.byteLength + payload.byteLength);
  const view = new DataView(out.buffer);
  view.setUint32(0, headerBytes.byteLength);
  view.setUint32(4, declaredPayload);
  out.set(headerBytes, 8);
  out.set(payload, 8 + headerBytes.byteLength);
  return out;
};

describe("decodeComputerSpaceVideoFrame", () => {
  it("splits the JSON header from the Annex-B payload", () => {
    const decoded = decodeComputerSpaceVideoFrame(
      frame('{"direction":"video","message":{"keyframe":true}}', Uint8Array.of(0, 0, 0, 1, 0x67)),
    );
    expect(decoded?.header).toEqual({ direction: "video", message: { keyframe: true } });
    expect(Array.from(decoded!.payload)).toEqual([0, 0, 0, 1, 0x67]);
  });

  it("returns undefined for audio packets, bad lengths, and bad JSON", () => {
    const audio = new Uint8Array(32);
    audio.set([0x52, 0x41, 0x55, 0x32]);
    expect(decodeComputerSpaceVideoFrame(audio)).toBeUndefined();
    expect(decodeComputerSpaceVideoFrame(frame("{}", Uint8Array.of(1), 5))).toBeUndefined();
    expect(decodeComputerSpaceVideoFrame(frame("{", Uint8Array.of(1)))).toBeUndefined();
  });
});

describe("LiveKit desktop DataChannel contracts", () => {
  it("validates normalized pointer coordinates and structured desktop actions", () => {
    const decodePointer = Schema.decodeUnknownSync(ComputerSpaceLiveKitPointerPacket);
    const decodeAction = Schema.decodeUnknownSync(ComputerSpaceLiveKitActionPacket);
    expect(decodePointer({ v: 1, seq: 0, t: 1000, x: 0.25, y: 0.75 })).toEqual({
      v: 1,
      seq: 0,
      t: 1000,
      x: 0.25,
      y: 0.75,
    });
    expect(() => decodePointer({ v: 1, seq: 0, t: 1000, x: 1.5, y: 0.5 })).toThrow();
    expect(
      decodeAction({
        v: 1,
        id: "act-1",
        t: 1000,
        action: { kind: "hotkey", keys: ["super", "return"] },
      }),
    ).toEqual({
      v: 1,
      id: "act-1",
      t: 1000,
      action: { kind: "hotkey", keys: ["super", "return"] },
    });
  });
});
