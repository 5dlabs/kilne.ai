import type {
  RealtimeLiveKitRoomConnection,
  RealtimeLiveKitRoomInput,
} from "@t3tools/client-runtime/voice-conversation";
import { NativeModules } from "react-native";

import {
  acquireAudioSession,
  activateAudioSession,
  releaseAudioSession,
} from "../../../lib/audioSession";

/**
 * Both LiveKit native modules ship only in builds made after these packages were added. Importing
 * the SDK in an older dev client reaches them at load time and throws, so check before importing.
 */
export function liveKitTalkAvailable(): boolean {
  return Boolean(NativeModules.LivekitReactNativeModule && NativeModules.WebRTCModule);
}

export interface MobileLiveKitRoomInput extends RealtimeLiveKitRoomInput {
  readonly onReplySpeaking?: (speaking: boolean) => void;
}

export interface MobileLiveKitRoomConnection extends RealtimeLiveKitRoomConnection {
  /** Independently mutes or unmutes playback of the remote reply track without affecting barge-in fencing or mic capture. */
  readonly setSpeakerMuted?: (muted: boolean) => void;
}

let globalsRegistered = false;

/**
 * Joins the room with the server-minted, room-scoped token, publishes only the named microphone
 * track and plays only the server's named reply track. `onConnected` means both are in place.
 */
export async function connectLiveKitTalkRoom(
  input: MobileLiveKitRoomInput,
  signal: AbortSignal,
): Promise<MobileLiveKitRoomConnection> {
  const { AudioSession, registerGlobals } = await import("@livekit/react-native");
  const { Room, RoomEvent, Track, createLocalAudioTrack } = await import("livekit-client");
  if (signal.aborted) throw new Error("The voice room closed while joining.");
  if (!globalsRegistered) {
    registerGlobals();
    globalsRegistered = true;
  }

  const room = new Room({ adaptiveStream: false, dynacast: false });
  let closed = false;
  let audioSessionStarted = false;
  let audioSessionToken: ReturnType<typeof acquireAudioSession> | null = null;
  let micOpening: Promise<unknown> | null = null;
  let outputFenced = false;
  let speakerMuted = false;
  let audioPlayingReported = false;
  let audioCheckTimer: ReturnType<typeof setInterval> | null = null;
  let checkingAudio = false;
  let replyTrack: {
    readonly mediaStreamTrack: { enabled: boolean };
    readonly getRTCStatsReport?: () => Promise<Map<string, Record<string, unknown>> | undefined>;
  } | null = null;
  let replySpeaking = false;
  let microphone: Awaited<ReturnType<typeof createLocalAudioTrack>> | null = null;

  const stopAudioCheck = () => {
    if (audioCheckTimer !== null) {
      clearInterval(audioCheckTimer);
      audioCheckTimer = null;
    }
    checkingAudio = false;
  };

  const isOutputAudible = () => !outputFenced && !speakerMuted;

  const startAudioCheck = () => {
    if (
      !input.onAudioPlaying ||
      closed ||
      !isOutputAudible() ||
      audioPlayingReported ||
      !replyTrack
    )
      return;
    if (audioCheckTimer !== null) return;
    audioCheckTimer = setInterval(() => {
      if (
        !input.onAudioPlaying ||
        closed ||
        !isOutputAudible() ||
        audioPlayingReported ||
        !replyTrack ||
        checkingAudio
      ) {
        return;
      }
      if (!replyTrack.getRTCStatsReport) return;
      checkingAudio = true;
      void replyTrack
        .getRTCStatsReport()
        .then((stats) => {
          if (closed || !isOutputAudible() || audioPlayingReported || !stats) return;
          for (const stat of stats.values()) {
            if (
              stat.type === "inbound-rtp" &&
              typeof stat.totalSamplesReceived === "number" &&
              stat.totalSamplesReceived > 0 &&
              typeof stat.totalAudioEnergy === "number" &&
              stat.totalAudioEnergy > 0
            ) {
              audioPlayingReported = true;
              stopAudioCheck();
              input.onAudioPlaying?.();
              break;
            }
          }
        })
        .catch(() => undefined)
        .finally(() => {
          checkingAudio = false;
        });
    }, 500);
  };

  const setReplySpeaking = (speaking: boolean) => {
    if (replySpeaking === speaking) return;
    replySpeaking = speaking;
    input.onReplySpeaking?.(speaking);
  };

  const applyOutputFence = () => {
    const audible = isOutputAudible();
    for (const participant of room.remoteParticipants.values())
      for (const publication of participant.audioTrackPublications.values())
        if (publication.trackName === input.outputTrack && publication.track)
          publication.track.mediaStreamTrack.enabled = audible;
    if (!audible) {
      if (outputFenced) setReplySpeaking(false);
      stopAudioCheck();
    } else {
      startAudioCheck();
    }
  };

  const disconnect = () => {
    if (closed) return;
    closed = true;
    outputFenced = true;
    replyTrack = null;
    stopAudioCheck();
    signal.removeEventListener("abort", disconnect);
    room.removeAllListeners();
    microphone?.stop();
    microphone = null;
    const disconnected = room.disconnect();
    if (audioSessionToken) {
      void releaseAudioSession(audioSessionToken, async () => {
        await Promise.allSettled([disconnected, micOpening]);
        if (audioSessionStarted) await AudioSession.stopAudioSession().catch(() => undefined);
      }).catch(() => undefined);
    }
  };

  room.on(RoomEvent.TrackSubscribed, (track, publication) => {
    if (track.kind !== Track.Kind.Audio || publication.trackName !== input.outputTrack) {
      publication.setSubscribed(false);
      return;
    }
    replyTrack = track as typeof replyTrack;
    audioPlayingReported = false;
    applyOutputFence();
  });
  room.on(RoomEvent.TrackUnsubscribed, (track) => {
    if (track === replyTrack) {
      replyTrack = null;
      setReplySpeaking(false);
      audioPlayingReported = false;
      stopAudioCheck();
    }
  });
  if (input.onReplySpeaking) {
    room.on(RoomEvent.ActiveSpeakersChanged, (speakers) => {
      setReplySpeaking(
        !closed &&
          !outputFenced &&
          replyTrack !== null &&
          speakers.some(
            (speaker) =>
              speaker !== room.localParticipant &&
              [...speaker.audioTrackPublications.values()].some(
                (publication) =>
                  publication.trackName === input.outputTrack && publication.track === replyTrack,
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

  try {
    signal.addEventListener("abort", disconnect, { once: true });
    audioSessionToken = acquireAudioSession("recording", () => {
      disconnect();
      input.onDisconnected();
    });
    const activated = await activateAudioSession(audioSessionToken, {
      activateNative: async () => {
        await AudioSession.startAudioSession();
        audioSessionStarted = true;
      },
    });
    if (!activated || closed) throw new Error("The voice room closed while joining.");
    await room.connect(input.url, input.token, { autoSubscribe: true });
    if (closed) throw new Error("The voice room closed while joining.");
    const opening = createLocalAudioTrack({ echoCancellation: true, noiseSuppression: true }).then(
      (track) => {
        if (closed) {
          track.stop();
          throw new Error("The voice room closed while joining.");
        }
        microphone = track;
        return track;
      },
    );
    micOpening = opening;
    const track = await opening;
    if (closed) throw new Error("The voice room closed while joining.");
    await room.localParticipant.publishTrack(track, {
      name: input.inputTrack,
      source: Track.Source.Microphone,
    });
  } catch (error) {
    disconnect();
    throw error;
  }
  if (closed) throw new Error("The voice room closed while joining.");
  input.onConnected();
  return {
    disconnect,
    fenceOutput: () => {
      outputFenced = true;
      applyOutputFence();
    },
    unfenceOutput: () => {
      outputFenced = false;
      audioPlayingReported = false;
      applyOutputFence();
    },
    setSpeakerMuted: (muted) => {
      speakerMuted = muted;
      applyOutputFence();
    },
    setMicMuted: async (muted) => {
      if (muted) await microphone?.mute();
      else await microphone?.unmute();
    },
  };
}
