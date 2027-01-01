import {
  Room,
  RoomEvent,
  Track,
  type LocalTrackPublication,
  type RemoteAudioTrack,
} from "livekit-client";
import { msg } from "gt-react";
import { m } from "~/i18n/messages";

export interface LiveKitRoomConnection {
  readonly disconnect: () => void;
  /** Immediately silences attached remote audio elements so delayed in-flight RTP stays silent after Stop/interrupt. */
  readonly fenceOutput?: () => void;
  /** Re-enables attached remote audio elements when a new authorized assistant response begins. */
  readonly unfenceOutput?: () => void;
  /** Mutes or unmutes the published microphone track without disconnecting the room. */
  readonly setMicMuted?: (muted: boolean) => void;
  /** Locally mutes or unmutes attached remote speaker audio without interrupting or ending Talk. */
  readonly setSpeakerMuted?: (muted: boolean) => void;
}

export interface ConnectLiveKitRoomInput {
  readonly url: string;
  readonly token: string;
  readonly inputTrack: string;
  readonly outputTrack: string;
  readonly microphoneStream: MediaStream;
  readonly onConnected: () => void;
  readonly onDisconnected: () => void;
  readonly onReconnecting?: () => void;
  readonly onReconnected?: () => void;
  readonly onAudioPlaying?: () => void;
  readonly onReplySpeaking?: (speaking: boolean) => void;
  readonly onError: (message: string) => void;
  readonly onAutoplayBlocked?: () => void;
}

/**
 * Joins one ephemeral LiveKit room for Realtime voice: publishes the user's microphone track and
 * attaches the server peer's return audio track to an off-screen audio element.
 */
export function connectLiveKitRoom(input: ConnectLiveKitRoomInput): LiveKitRoomConnection {
  const room = new Room({ adaptiveStream: false, dynacast: false });
  let closed = false;
  let outputFenced = false;
  let micMuted = false;
  let speakerMuted = false;
  let replySpeaking = false;
  let publishedTrack: MediaStreamTrack | undefined;
  let publishedPublication: LocalTrackPublication | undefined;
  const attached = new Set<{ track: RemoteAudioTrack; element: HTMLMediaElement }>();

  const setReplySpeaking = (speaking: boolean) => {
    if (replySpeaking === speaking) return;
    replySpeaking = speaking;
    input.onReplySpeaking?.(speaking);
  };

  const applyOutputFence = (element: HTMLMediaElement) => {
    element.muted = outputFenced || speakerMuted;
    if (outputFenced) {
      try {
        element.pause();
      } catch {
        // Ignore pause failures on detached media elements.
      }
    } else {
      void element.play().catch((error: unknown) => {
        if (!closed && error instanceof DOMException && error.name === "NotAllowedError") {
          input.onAutoplayBlocked?.();
        }
      });
    }
  };

  const fenceOutput = () => {
    outputFenced = true;
    setReplySpeaking(false);
    for (const entry of attached) {
      applyOutputFence(entry.element);
    }
  };

  const unfenceOutput = () => {
    outputFenced = false;
    for (const entry of attached) {
      applyOutputFence(entry.element);
    }
  };

  const setMicMuted = (muted: boolean) => {
    micMuted = muted;
    if (publishedTrack) {
      publishedTrack.enabled = !muted;
    }
    if (publishedPublication) {
      const toggle = muted ? publishedPublication.mute() : publishedPublication.unmute();
      void Promise.resolve(toggle).catch(() => undefined);
    }
  };

  const setSpeakerMuted = (muted: boolean) => {
    speakerMuted = muted;
    for (const entry of attached) {
      applyOutputFence(entry.element);
    }
  };

  const detachAll = () => {
    for (const entry of attached) {
      entry.element.muted = true;
      try {
        entry.element.pause();
      } catch {
        // Already stopped.
      }
      entry.track.detach(entry.element);
      entry.element.remove();
    }
    attached.clear();
  };

  const disconnect = () => {
    if (closed) return;
    closed = true;
    outputFenced = true;
    setReplySpeaking(false);
    detachAll();
    if (publishedTrack) {
      publishedTrack.stop();
      publishedTrack = undefined;
    }
    publishedPublication = undefined;
    void room.disconnect().catch(() => undefined);
  };

  const attachRemoteAudio = (track: RemoteAudioTrack) => {
    if (closed) return;
    const element = track.attach();
    element.autoplay = true;
    let lastAudioCheck = -1;
    let checkingAudio = false;
    const verifyAudio = () => {
      if (
        !input.onAudioPlaying ||
        closed ||
        outputFenced ||
        element.muted ||
        checkingAudio ||
        element.currentTime - lastAudioCheck < 0.5
      )
        return;
      lastAudioCheck = element.currentTime;
      checkingAudio = true;
      void track
        .getRTCStatsReport()
        .then((stats) => {
          if (closed || outputFenced || element.muted || !stats) return;
          for (const stat of stats.values()) {
            if (
              stat.type === "inbound-rtp" &&
              stat.totalSamplesReceived > 0 &&
              stat.totalAudioEnergy > 0
            ) {
              input.onAudioPlaying?.();
              element.removeEventListener("timeupdate", verifyAudio);
              break;
            }
          }
        })
        .catch(() => undefined)
        .finally(() => {
          checkingAudio = false;
        });
    };
    if (input.onAudioPlaying) element.addEventListener("timeupdate", verifyAudio);
    element.setAttribute("playsinline", "true");
    attached.add({ track, element });
    applyOutputFence(element);
    void room.startAudio().catch((error: unknown) => {
      if (!closed && error instanceof DOMException && error.name === "NotAllowedError") {
        input.onAutoplayBlocked?.();
      }
    });
  };

  room.on(RoomEvent.TrackSubscribed, (track, publication) => {
    if (closed) return;
    if (track.kind !== Track.Kind.Audio || publication.trackName !== input.outputTrack) return;
    attachRemoteAudio(track as RemoteAudioTrack);
  });

  room.on(RoomEvent.TrackUnsubscribed, (track) => {
    for (const entry of attached) {
      if (entry.track === track) {
        entry.element.muted = true;
        entry.track.detach(entry.element);
        entry.element.remove();
        attached.delete(entry);
      }
    }
    if (attached.size === 0) {
      setReplySpeaking(false);
    }
  });

  if (input.onReplySpeaking) {
    room.on(RoomEvent.ActiveSpeakersChanged, (speakers) => {
      setReplySpeaking(
        !closed &&
          !outputFenced &&
          attached.size > 0 &&
          speakers.some(
            (speaker) =>
              speaker !== room.localParticipant &&
              [...speaker.audioTrackPublications.values()].some(
                (publication) =>
                  publication.trackName === input.outputTrack &&
                  publication.track !== undefined &&
                  [...attached].some((entry) => entry.track === publication.track),
              ),
          ),
      );
    });
  }

  room.on(RoomEvent.Reconnecting, () => input.onReconnecting?.());
  room.on(RoomEvent.Reconnected, () => input.onReconnected?.());
  room.on(RoomEvent.Disconnected, () => {
    if (closed) return;
    disconnect();
    input.onDisconnected();
  });

  void (async () => {
    try {
      const sourceTrack = input.microphoneStream.getAudioTracks()[0];
      if (!sourceTrack) {
        throw new Error("No microphone audio track is available.");
      }
      await room.connect(input.url, input.token, { autoSubscribe: true });
      if (closed) {
        void room.disconnect().catch(() => undefined);
        return;
      }
      // Clone so LiveKit owns its WebRTC track lifecycle without stopping the caller's stream prematurely.
      publishedTrack = sourceTrack.clone();
      publishedTrack.enabled = !micMuted;
      publishedPublication = await room.localParticipant.publishTrack(publishedTrack, {
        name: input.inputTrack,
        source: Track.Source.Microphone,
      });
      if (micMuted) {
        void Promise.resolve(publishedPublication.mute()).catch(() => undefined);
      }
      if (closed) {
        disconnect();
        return;
      }
      await room.startAudio().catch((error: unknown) => {
        if (!closed && error instanceof DOMException && error.name === "NotAllowedError") {
          input.onAutoplayBlocked?.();
        }
      });
      input.onConnected();
    } catch {
      if (closed) return;
      disconnect();
      input.onError(m(msg("Could not connect to the LiveKit voice room.")));
    }
  })();

  return { disconnect, fenceOutput, unfenceOutput, setMicMuted, setSpeakerMuted };
}
