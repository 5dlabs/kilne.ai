import type { ThreadId } from "@t3tools/contracts";
import { msg } from "gt-react";
import { m } from "~/i18n/messages";
import type { VoiceConversationSnapshot } from "./voiceConversation";

export interface VoiceConversationStatus {
  readonly label: string;
  readonly tone: "idle" | "live" | "attention" | "error";
  /** The line under the label: what was heard or is being said. */
  readonly detail: string;
}

/** One line of state for the panel. The first matching row wins. */
export function voiceConversationStatus(
  snapshot: VoiceConversationSnapshot | null,
): VoiceConversationStatus {
  if (snapshot === null || snapshot.phase === "ended")
    return { label: m(msg("Off")), tone: "idle", detail: "" };
  if (snapshot.phase === "failed")
    return { label: m(msg("Stopped")), tone: "error", detail: snapshot.error?.message ?? "" };
  if (snapshot.phase === "connecting")
    return { label: m(msg("Connecting")), tone: "idle", detail: "" };
  if (snapshot.error)
    return { label: m(msg("Voice issue")), tone: "error", detail: snapshot.error.message };
  if (snapshot.userSpeaking)
    return { label: m(msg("Hearing you")), tone: "live", detail: snapshot.heard };
  if (snapshot.speaking)
    return {
      label: snapshot.realtimeTarget
        ? snapshot.speaking.recovered
          ? m(msg("Recovered reply"))
          : m(msg("Audio received"))
        : snapshot.speaking.priority === "question"
          ? m(msg("Asking you"))
          : m(msg("Speaking")),
      tone: snapshot.speaking.priority === "question" ? "attention" : "live",
      detail: snapshot.speaking.text,
    };
  if (snapshot.replySpeaking) return { label: m(msg("Speaking")), tone: "live", detail: "" };
  if (snapshot.acknowledged)
    return { label: m(msg("Heard you")), tone: "live", detail: snapshot.heard };
  const waiting =
    snapshot.queued > 0
      ? snapshot.queued === 1
        ? m(msg("1 thing waiting to be said"))
        : m(msg`${{ count: snapshot.queued }} things waiting to be said`)
      : snapshot.heard;
  return snapshot.quiet
    ? { label: m(msg("Quiet")), tone: "idle", detail: waiting }
    : { label: m(msg("Listening")), tone: "live", detail: waiting };
}

/** Why a conversation cannot start yet, in the order the user would fix things. */
export function voiceConversationBlocker(input: {
  readonly connected: boolean;
  readonly elevenLabsEnabled: boolean;
  readonly keySaved: boolean;
  readonly voiceId: string;
  readonly voiceThreadId: ThreadId | null;
  readonly consented: boolean;
}): string | undefined {
  if (!input.connected) return m(msg("This environment is not connected."));
  if (!input.elevenLabsEnabled)
    return m(msg("Gemini Live requires a Named Talk worker on this environment."));
  if (!input.keySaved) return m(msg("Add an ElevenLabs API key."));
  if (!input.voiceId) return m(msg("Enter an ElevenLabs voice."));
  if (input.voiceThreadId === null) return m(msg("Choose the thread that answers."));
  if (!input.consented) return m(msg("Allow voice conversations on this device."));
  return undefined;
}

/**
 * Why Realtime voice in the active chat cannot start yet.
 * Keeps chat Talk bound to the active thread instead of silently substituting the legacy voice
 * router route when Realtime prerequisites are not satisfied.
 */
export function realtimeChatVoiceBlocker(input: {
  readonly realtimeSupported: boolean;
  readonly namedTalk?: boolean;
  readonly connected: boolean;
  readonly canRead: boolean;
  readonly elevenLabsEnabled: boolean;
  readonly keySaved: boolean;
  readonly voiceId: string;
  readonly zeroRetention: boolean;
  readonly serverLocation: string;
  readonly consented: boolean;
}): string | undefined {
  if (!input.realtimeSupported)
    return m(msg("Realtime voice for this chat is not supported on this environment."));
  if (!input.connected) return m(msg("This environment is not connected."));
  if (!input.canRead) return m(msg("Reading this chat is not allowed on this connection."));
  if (!input.namedTalk) {
    if (!input.elevenLabsEnabled)
      return m(msg("Gemini Live requires a Named Talk worker on this environment."));
    if (!input.keySaved) return m(msg("Add an ElevenLabs API key."));
    if (!input.voiceId) return m(msg("Enter an ElevenLabs voice."));
    if (input.zeroRetention)
      return m(msg("Turn off ElevenLabs Zero Retention to talk in this chat."));
    if (input.serverLocation !== "global")
      return m(msg("Set ElevenLabs server location to Global to talk in this chat."));
  }
  if (!input.consented) return m(msg("Allow voice conversations on this device."));
  return undefined;
}
