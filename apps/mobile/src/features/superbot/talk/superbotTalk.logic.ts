import type { VoiceConversationState } from "@t3tools/client-runtime/voice-conversation";
import { msg } from "gt-react-native";

import { m } from "../../../i18n/messages";

export type SuperbotTalkPhase =
  | "stopped"
  | "connecting"
  | "listening"
  | "speaking"
  | "reconnecting"
  | "error";

export interface SuperbotTalkState {
  readonly phase: SuperbotTalkPhase;
  readonly error: string | null;
}

export const SUPERBOT_TALK_DEV_NOTE =
  "Unverified local development preview of hosted LiveKit Talk.";

export const SUPERBOT_TALK_STOPPED: SuperbotTalkState = { phase: "stopped", error: null };
export const SUPERBOT_TALK_CONNECTING: SuperbotTalkState = { phase: "connecting", error: null };

/**
 * The shared engine is `live` only once the provider session exists and the LiveKit room joined,
 * so listening and speaking here are never claimed before media is flowing.
 */
export function superbotTalkState(engine: VoiceConversationState): SuperbotTalkState {
  switch (engine.phase) {
    case "connecting":
      return SUPERBOT_TALK_CONNECTING;
    case "live":
      if (engine.reconnecting) return { phase: "reconnecting", error: null };
      return { phase: engine.speaking ? "speaking" : "listening", error: null };
    case "ended":
      return SUPERBOT_TALK_STOPPED;
    case "failed":
      return { phase: "error", error: engine.error?.message ?? m(msg("Voice stopped.")) };
  }
}

export interface SuperbotTalkPresentation {
  readonly status: string;
  readonly actionLabel: string;
  readonly accessibilityLabel: string;
}

export function superbotTalkStatusLabel(
  state: SuperbotTalkState,
  options?: {
    readonly micMuted?: boolean;
    readonly speakerMuted?: boolean;
  },
): string {
  switch (state.phase) {
    case "stopped":
      return m(msg("Talk off"));
    case "connecting":
      return m(msg("Connecting…"));
    case "reconnecting":
      return m(msg("Reconnecting…"));
    case "listening":
      if (options?.micMuted && options?.speakerMuted) return m(msg("Mic & speaker muted"));
      if (options?.micMuted) return m(msg("Mic muted"));
      return m(msg("Listening"));
    case "speaking":
      if (options?.speakerMuted) return m(msg("Speaking · Muted"));
      return m(msg("Speaking"));
    case "error":
      return m(msg("Connection issue"));
  }
}

export function superbotTalkPresentation(
  state: SuperbotTalkState,
  target: string,
): SuperbotTalkPresentation {
  const active = state.phase !== "stopped" && state.phase !== "error";
  const status = {
    stopped: m(msg("Stopped")),
    connecting: m(msg("Connecting…")),
    listening: m(msg("Listening")),
    speaking: m(msg("Speaking")),
    reconnecting: m(msg("Reconnecting…")),
    error: m(msg`Error: ${{ error: state.error ?? m(msg("voice stopped")) }}`),
  }[state.phase];
  return {
    status,
    actionLabel: active ? m(msg("Stop")) : m(msg("Talk")),
    accessibilityLabel: active
      ? m(msg`Stop talking to ${{ target }}. ${{ status }}`)
      : m(msg`Talk to ${{ target }}. ${{ status }}`),
  };
}

export interface SuperbotTalkAvailabilityInput {
  readonly connected: boolean;
  readonly canOperate: boolean;
  readonly canRead: boolean;
  readonly serverRealtime: boolean;
  readonly serverLiveKit: boolean;
  /** The chat's provider instance is configured and enabled on its environment. */
  readonly modelAvailable: boolean;
  readonly hasDedicatedThread?: boolean;
  readonly nativeLiveKit: boolean;
  /** Whether live Talk has been proven on a real build against a real route. */
  readonly liveVerified: boolean;
  readonly devLiveTalkOverride?: boolean;
}

/** Why Talk is off for the selected chat, or null when it can start. Most actionable first. */
export function superbotTalkBlock(input: SuperbotTalkAvailabilityInput): string | null {
  if (!input.canOperate || !input.canRead)
    return m(msg("This device can't start voice turns on that environment."));
  if (!input.connected) return m(msg("The environment is not connected."));
  if (!input.serverRealtime || !input.serverLiveKit)
    return m(msg("This environment doesn't offer hosted LiveKit voice."));
  if (input.hasDedicatedThread === false)
    return m(msg("No dedicated Kilne conversation is configured on this environment."));
  if (!input.modelAvailable) return m(msg("This chat's model isn't available on its environment."));
  if (!input.nativeLiveKit) return m(msg("Install the newer Kilne build to use Talk."));
  if (!input.liveVerified && !input.devLiveTalkOverride)
    return m(msg("Talk stays off until it's verified on a real iPhone build and voice route."));
  return null;
}
