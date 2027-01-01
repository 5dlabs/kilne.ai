import {
  openRealtimeVoiceConversation,
  openSupervisedRealtimeVoiceConversation,
  type RealtimeConversationRecord,
  type RealtimeLiveKitRoomInput,
  type RealtimeVoiceConversation,
  type RealtimeVoiceDiagnostic,
  type RealtimeVoiceSocket,
  type RealtimeVoiceTimeline,
  type VoiceConversationState,
  type VoicePlayback,
} from "@t3tools/client-runtime/voice-conversation";
import type { ModelSelection, ThreadId } from "@t3tools/contracts";
import { msg } from "gt-react";
import { m } from "~/i18n/messages";
import { connectLiveKitRoom, type LiveKitRoomConnection } from "./liveKitRoomTransport";
import type { SpeechBargeInGateOptions } from "./speechBargeInGate";

/**
 * Browser adapter over the shared realtime voice turn-routing engine in
 * `@t3tools/client-runtime/voice-conversation`, supplying browser `connectLiveKitRoom` +
 * `MediaStream` defaults.
 */
export function openElevenRealtimeConversation(input: {
  readonly url: string;
  readonly threadId: ThreadId;
  readonly watchedThreadId?: ThreadId | null;
  readonly modelSelection?: ModelSelection;
  readonly attemptId?: string;
  readonly requireNamedAgent?: boolean;
  readonly onDiagnostic?: (diagnostic: RealtimeVoiceDiagnostic) => void;
  readonly onTarget?: (threadId: ThreadId, title: string) => void;
  readonly onTransport?: (transport: "direct" | "livekit") => void;
  readonly onInputLevel?: (level: number) => void;
  readonly onBargeIn?: (event: {
    readonly reason: "speech-barge-in" | "manual-stop";
    readonly latencyMs: number;
  }) => void;
  readonly onRoomConnection?: (connection: LiveKitRoomConnection) => void;
  readonly playback: VoicePlayback;
  readonly microphoneStream?: MediaStream;
  readonly canSend: () => boolean;
  readonly onState: (state: VoiceConversationState) => void;
  readonly onAcknowledged: () => void;
  readonly onNamedTurnSettled?: () => void;
  readonly onReplySpeaking?: (speaking: boolean) => void;
  readonly newOperationId: () => string;
  readonly record: RealtimeConversationRecord;
  readonly timeline?: RealtimeVoiceTimeline;
  readonly bargeInOptions?: SpeechBargeInGateOptions;
  readonly createSocket?: (url: string, protocols?: string[]) => WebSocket;
  readonly connectRoom?: typeof connectLiveKitRoom;
  /**
   * Named Talk: mints a fresh one-use socket URL. When set, drops reconnect quietly in the
   * background instead of ending the session.
   */
  readonly reconnectUrl?: () => Promise<string>;
}): RealtimeVoiceConversation {
  const {
    reconnectUrl,
    microphoneStream,
    createSocket,
    connectRoom,
    onRoomConnection,
    onReplySpeaking,
    ...shared
  } = input;
  const options: Parameters<typeof openRealtimeVoiceConversation>[0] = {
    ...shared,
    ...(createSocket
      ? {
          createSocket: (url, protocols) =>
            createSocket(url, protocols) as unknown as RealtimeVoiceSocket,
        }
      : {}),
    connectRoom: (roomInput: RealtimeLiveKitRoomInput) => {
      if (!connectRoom && !microphoneStream) {
        roomInput.onError(m(msg("No microphone stream is available for LiveKit voice.")));
        return { disconnect: () => undefined };
      }
      const connector = connectRoom ?? connectLiveKitRoom;
      const connection = connector({
        ...roomInput,
        ...(onReplySpeaking ? { onReplySpeaking } : {}),
        microphoneStream: microphoneStream as MediaStream,
      });
      onRoomConnection?.(connection);
      return connection;
    },
  };
  return reconnectUrl
    ? openSupervisedRealtimeVoiceConversation({ ...options, reconnectUrl })
    : openRealtimeVoiceConversation(options);
}
