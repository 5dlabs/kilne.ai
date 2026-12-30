import {
  LocalVideoTrack,
  Room,
  RoomEvent,
  TrackPublishOptions,
  TrackSource,
  VideoBufferType,
  VideoFrame,
  VideoSource,
} from "@livekit/rtc-node";
import {
  COMPUTER_SPACE_DESKTOP_TRACK,
  COMPUTER_SPACE_STATE_TOPIC,
  type ComputerSpaceDataPublisherMessage,
} from "@t3tools/contracts";

import type { DesktopDataPacket } from "./desktopInputRouter.ts";

export interface DesktopPeer {
  readonly publishFrame: (frame: Uint8Array<ArrayBuffer>, width: number, height: number) => void;
  readonly send: (message: ComputerSpaceDataPublisherMessage) => void;
  readonly stop: () => Promise<void>;
}

export interface OpenDesktopPeerInput {
  readonly url: string;
  readonly token: string;
  readonly viewerIdentity: string;
  readonly width: number;
  readonly height: number;
  readonly signal: AbortSignal;
  readonly onData: (packet: DesktopDataPacket) => void;
  readonly onViewerLeft: () => void;
  readonly onEnd: () => void;
}

/** Joins the session's room and publishes the desktop track. Rejects if `signal` aborts first. */
export const openLiveKitDesktopPeer = async (input: OpenDesktopPeerInput): Promise<DesktopPeer> => {
  input.signal.throwIfAborted();
  const room = new Room();
  const source = new VideoSource(input.width, input.height);
  const track = LocalVideoTrack.createVideoTrack(COMPUTER_SPACE_DESKTOP_TRACK, source);
  const aborted = Promise.withResolvers<never>();
  // Only the races below observe it; after they settle an abort is handled by `stop`.
  aborted.promise.catch(() => undefined);
  let stopping: Promise<void> | undefined;

  const stop = () => {
    stopping ??= (async () => {
      input.signal.removeEventListener("abort", abort);
      await room.disconnect().catch(() => undefined);
      await track.close().catch(() => undefined);
    })();
    return stopping;
  };
  const abort = () => {
    aborted.reject(new Error("desktop peer aborted"));
    void stop();
  };
  input.signal.addEventListener("abort", abort, { once: true });

  room.on(RoomEvent.Disconnected, () => {
    if (stopping === undefined) input.onEnd();
  });
  room.on(RoomEvent.ParticipantDisconnected, (participant) => {
    if (participant.identity === input.viewerIdentity) input.onViewerLeft();
  });
  room.on(RoomEvent.DataReceived, (payload, participant, _kind, topic) => {
    if (stopping === undefined) input.onData({ identity: participant?.identity, topic, payload });
  });

  const connecting = room.connect(input.url, input.token, {
    autoSubscribe: false,
    dynacast: false,
  });
  try {
    await Promise.race([connecting, aborted.promise]);
    const options = new TrackPublishOptions();
    options.source = TrackSource.SOURCE_SCREENSHARE;
    options.simulcast = false;
    await Promise.race([room.localParticipant!.publishTrack(track, options), aborted.promise]);
  } catch (error) {
    // `disconnect` ignores a room still connecting, so leave again if that join completes late.
    void connecting.then(
      () => room.disconnect(),
      () => undefined,
    );
    await stop();
    throw error;
  }

  return {
    publishFrame: (frame, width, height) => {
      if (stopping === undefined)
        source.captureFrame(new VideoFrame(frame, width, height, VideoBufferType.I420));
    },
    send: (message) => {
      if (stopping !== undefined) return;
      room.localParticipant
        ?.publishData(new TextEncoder().encode(JSON.stringify(message)), {
          topic: COMPUTER_SPACE_STATE_TOPIC,
          reliable: message.type !== "state",
          destination_identities: [input.viewerIdentity],
        })
        // A lost connection ends the peer through `Disconnected`.
        .catch(() => undefined);
    },
    stop,
  };
};
