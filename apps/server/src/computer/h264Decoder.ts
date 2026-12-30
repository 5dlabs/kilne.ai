// @effect-diagnostics nodeBuiltinImport:off -- A long-lived binary pipe with callback framing.
import * as NodeChildProcess from "node:child_process";

const FRAME_MARKER = Buffer.from("FRAME\n");
const NEWLINE = 0x0a;

/** Splits a YUV4MPEG2 stream into I420 frames, each in its own buffer. */
export const makeY4mFrameReader = (
  frameBytes: number,
  onFrame: (frame: Uint8Array<ArrayBuffer>) => void,
) => {
  let header: Buffer<ArrayBufferLike> = Buffer.alloc(0);
  let sawStreamHeader = false;
  let frame: Uint8Array<ArrayBuffer> | undefined;
  let filled = 0;
  return (chunk: Uint8Array) => {
    let rest: Buffer<ArrayBufferLike> = Buffer.from(
      chunk.buffer,
      chunk.byteOffset,
      chunk.byteLength,
    );
    while (rest.length > 0) {
      if (frame === undefined) {
        const end = rest.indexOf(NEWLINE);
        if (end === -1) {
          header = Buffer.concat([header, rest]);
          return;
        }
        const line = Buffer.concat([header, rest.subarray(0, end + 1)]);
        header = Buffer.alloc(0);
        rest = rest.subarray(end + 1);
        if (!sawStreamHeader) {
          if (!line.toString("latin1").startsWith("YUV4MPEG2 "))
            throw new Error("not a Y4M stream");
          sawStreamHeader = true;
          continue;
        }
        if (!line.equals(FRAME_MARKER)) throw new Error("malformed Y4M frame");
        frame = new Uint8Array(frameBytes);
        filled = 0;
        continue;
      }
      const taken = rest.subarray(0, frameBytes - filled);
      frame.set(taken, filled);
      filled += taken.length;
      rest = rest.subarray(taken.length);
      if (filled === frameBytes) {
        const complete = frame;
        frame = undefined;
        onFrame(complete);
      }
    }
  };
};

const ivfStreamHeader = (width: number, height: number) => {
  const header = Buffer.alloc(32);
  header.write("DKIF", 0, "latin1");
  header.writeUInt16LE(32, 6);
  header.write("H264", 8, "latin1");
  header.writeUInt16LE(width, 12);
  header.writeUInt16LE(height, 14);
  header.writeUInt32LE(1000, 16);
  header.writeUInt32LE(1, 20);
  return header;
};

const ivfFrameHeader = (byteLength: number, index: number) => {
  const header = Buffer.alloc(12);
  header.writeUInt32LE(byteLength, 0);
  header.writeBigUInt64LE(BigInt(index) * 33n, 4);
  return header;
};

export interface H264Decoder {
  /** One Annex-B access unit; the first must be a keyframe. */
  readonly decode: (accessUnit: Uint8Array) => void;
  readonly stop: () => void;
}

/**
 * Decodes through the system ffmpeg, one frame out per frame in. A desktop that stops changing
 * sends nothing more, so no frame may wait for the next: IVF gives the parser each length, and
 * `-fflags nobuffer` must stay off because it discards the probed keyframe.
 */
export const openH264Decoder = (input: {
  /** Even, as I420 needs. */
  readonly width: number;
  readonly height: number;
  readonly onFrame: (frame: Uint8Array<ArrayBuffer>) => void;
  /** ffmpeg is missing, crashed, or produced something unreadable. Not called after `stop`. */
  readonly onFailure: () => void;
}): H264Decoder => {
  const { width, height } = input;
  let stopped = false;
  let index = 0;
  const child = NodeChildProcess.spawn(
    "ffmpeg",
    // prettier-ignore
    [
      "-nostdin", "-v", "quiet", "-threads", "1", "-flags", "low_delay",
      "-probesize", "32", "-analyzeduration", "0", "-fpsprobesize", "0",
      "-f", "ivf", "-i", "pipe:0",
      "-fps_mode", "passthrough", "-vf", `scale=${width}:${height}`,
      "-pix_fmt", "yuv420p", "-f", "yuv4mpegpipe", "pipe:1",
    ],
    { stdio: ["pipe", "pipe", "ignore"] },
  );
  const stop = () => {
    if (stopped) return;
    stopped = true;
    // ffmpeg finishes its queue on SIGTERM and can block on a pipe nobody reads.
    child.kill("SIGKILL");
  };
  const fail = () => {
    if (stopped) return;
    stop();
    input.onFailure();
  };
  child.on("error", fail);
  child.on("exit", fail);
  child.stdin.on("error", fail);
  const read = makeY4mFrameReader((width * height * 3) / 2, (frame) => {
    if (!stopped) input.onFrame(frame);
  });
  child.stdout.on("data", (chunk: Buffer) => {
    if (stopped) return;
    try {
      read(chunk);
    } catch {
      fail();
    }
  });
  child.stdin.write(ivfStreamHeader(width, height));
  return {
    decode: (accessUnit) => {
      if (stopped) return;
      child.stdin.write(Buffer.concat([ivfFrameHeader(accessUnit.byteLength, index), accessUnit]));
      index += 1;
    },
    stop,
  };
};
