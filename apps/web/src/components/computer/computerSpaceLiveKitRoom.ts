import {
  COMPUTER_SPACE_DESKTOP_TRACK,
  COMPUTER_SPACE_INPUT_TOPIC,
  COMPUTER_SPACE_STATE_TOPIC,
} from "@t3tools/contracts";
import {
  type RemoteParticipant,
  type RemoteTrack,
  type RemoteTrackPublication,
  Room,
  RoomEvent,
  Track,
} from "livekit-client";

import type { ComputerSpaceRoom, ComputerSpaceRoomInput } from "./computerSpaceWebRtcSession";

/** Joins the desktop room as a viewer. Everything but the publisher's desktop track and state is ignored. */
export function connectComputerSpaceLiveKitRoom(input: ComputerSpaceRoomInput): ComputerSpaceRoom {
  const room = new Room({ adaptiveStream: false, dynacast: false });
  let closed = false;
  let attached: { readonly track: RemoteTrack; readonly video: HTMLVideoElement } | null = null;

  const detach = () => {
    if (attached === null) return;
    const { track, video } = attached;
    attached = null;
    track.detach(video);
    video.remove();
  };

  const close = () => {
    if (closed) return;
    closed = true;
    detach();
    void room.disconnect().catch(() => undefined);
  };

  const end = (detail: string) => {
    if (closed) return;
    close();
    input.onClosed(detail);
  };

  const subscribe = (publication: RemoteTrackPublication, participant: RemoteParticipant) => {
    if (
      participant.identity === input.publisherIdentity &&
      publication.trackName === COMPUTER_SPACE_DESKTOP_TRACK &&
      publication.kind === Track.Kind.Video
    ) {
      publication.setSubscribed(true);
    }
  };

  room.on(RoomEvent.TrackPublished, subscribe);
  room.on(RoomEvent.TrackSubscribed, (track, publication, participant) => {
    if (
      closed ||
      participant.identity !== input.publisherIdentity ||
      publication.trackName !== COMPUTER_SPACE_DESKTOP_TRACK ||
      track.kind !== Track.Kind.Video
    ) {
      return;
    }
    detach();
    // requestVideoFrameCallback only runs for a video in a document that is being rendered, so it
    // must live in the viewer's own window: a popout keeps painting while the main window is hidden.
    const video = input.ownerDocument.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.setAttribute("aria-hidden", "true");
    video.style.cssText =
      "position:fixed;width:1px;height:1px;opacity:0;pointer-events:none;left:0;top:0";
    input.ownerDocument.body.append(video);
    const current = { track, video };
    attached = current;
    track.attach(video);
    void video.play().catch(() => undefined);

    const present = () => {
      if (attached !== current) return;
      if (video.videoWidth > 0 && video.videoHeight > 0) {
        input.onFrame({ source: video, width: video.videoWidth, height: video.videoHeight });
      }
      video.requestVideoFrameCallback(present);
    };
    input.onVideo();
    video.requestVideoFrameCallback(present);
  });
  room.on(RoomEvent.TrackUnsubscribed, (track) => {
    if (attached?.track === track) end("The desktop video stopped.");
  });
  room.on(RoomEvent.DataReceived, (payload, participant, _kind, topic) => {
    if (closed || topic !== COMPUTER_SPACE_STATE_TOPIC) return;
    if (participant?.identity !== input.publisherIdentity) return;
    input.onState(payload);
  });
  room.on(RoomEvent.Reconnecting, () => {
    if (!closed) input.onInterrupted();
  });
  room.on(RoomEvent.Reconnected, () => {
    if (!closed) input.onRestored();
  });
  room.on(RoomEvent.Disconnected, () => end("The desktop connection was lost."));

  void room.connect(input.url, input.token, { autoSubscribe: false }).then(
    () => {
      if (closed) {
        void room.disconnect().catch(() => undefined);
        return;
      }
      for (const participant of room.remoteParticipants.values()) {
        for (const publication of participant.trackPublications.values()) {
          subscribe(publication as RemoteTrackPublication, participant);
        }
      }
    },
    () => end("Could not join the desktop room."),
  );

  return {
    publish: (payload) =>
      room.localParticipant.publishData(payload as Uint8Array<ArrayBuffer>, {
        reliable: true,
        topic: COMPUTER_SPACE_INPUT_TOPIC,
        destinationIdentities: [input.publisherIdentity],
      }),
    close,
  };
}
