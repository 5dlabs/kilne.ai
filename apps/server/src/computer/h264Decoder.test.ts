import { describe, expect, it } from "vite-plus/test";

import { makeY4mFrameReader } from "./h264Decoder.ts";

describe("makeY4mFrameReader", () => {
  // Pixel bytes include a newline and the marker text, which must not be read as framing.
  const first = Buffer.from("\nFRAME");
  const second = Buffer.from("abcdef");
  const stream = Buffer.concat([
    Buffer.from("YUV4MPEG2 W2 H2 F60:1\nFRAME\n"),
    first,
    Buffer.from("FRAME\n"),
    second,
  ]);

  it.each([1, 5, stream.length])("finds frames in chunks of %i bytes", (size) => {
    const frames: string[] = [];
    const read = makeY4mFrameReader(6, (frame) => frames.push(Buffer.from(frame).toString()));
    for (let offset = 0; offset < stream.length; offset += size)
      read(stream.subarray(offset, offset + size));
    expect(frames).toEqual([first.toString(), second.toString()]);
  });

  it("rejects output that is not Y4M", () => {
    expect(() => makeY4mFrameReader(6, () => {})(Buffer.from("error\n"))).toThrow();
  });
});
