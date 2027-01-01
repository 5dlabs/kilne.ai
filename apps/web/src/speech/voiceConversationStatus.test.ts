import { INITIAL_VOICE_CONVERSATION_STATE } from "@t3tools/client-runtime/voice-conversation";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";
import type { VoiceConversationSnapshot } from "./voiceConversation";
import {
  realtimeChatVoiceBlocker,
  voiceConversationBlocker,
  voiceConversationStatus,
} from "./voiceConversationStatus";

const live: VoiceConversationSnapshot = {
  ...INITIAL_VOICE_CONVERSATION_STATE,
  phase: "live",
  environmentId: EnvironmentId.make("env-1"),
  acknowledged: false,
  heard: "fix the login",
};
const speaking = { text: "Should I merge it?", priority: "question" } as const;

it.each([
  [null, "Off", ""],
  [{ ...live, phase: "connecting" }, "Connecting", ""],
  [
    { ...live, phase: "failed", error: { reason: "no-router", message: "Choose a thread." } },
    "Stopped",
    "Choose a thread.",
  ],
  // The user talking outranks everything: that is when the bot must visibly yield.
  [{ ...live, userSpeaking: true, speaking, quiet: true }, "Hearing you", "fix the login"],
  [{ ...live, speaking }, "Asking you", "Should I merge it?"],
  [{ ...live, speaking: { ...speaking, priority: "reply" } }, "Speaking", "Should I merge it?"],
  [
    {
      ...live,
      realtimeTarget: { threadId: ThreadId.make("voice-router"), title: "Chat" },
      speaking: { text: "Build passed.", priority: "reply", recovered: true },
    },
    "Recovered reply",
    "Build passed.",
  ],
  [{ ...live, acknowledged: true }, "Heard you", "fix the login"],
  [{ ...live, quiet: true, queued: 2 }, "Quiet", "2 things waiting to be said"],
  [live, "Listening", "fix the login"],
] as const)("%# shows the right state", (snapshot, label, detail) => {
  expect(voiceConversationStatus(snapshot as VoiceConversationSnapshot | null)).toMatchObject({
    label,
    detail,
  });
});

const ready = {
  connected: true,
  elevenLabsEnabled: true,
  keySaved: true,
  voiceId: "VoiceFixture01",
  voiceThreadId: ThreadId.make("voice-router"),
  consented: true,
};

// The server refuses each of these too; the client names the first thing to fix before asking.
it.each([
  [{}, undefined],
  [{ elevenLabsEnabled: false }, "Gemini Live requires a Named Talk worker on this environment."],
  [{ consented: false }, "Allow voice conversations on this device."],
  [{ voiceThreadId: null, consented: false }, "Choose the thread that answers."],
  [{ keySaved: false, voiceId: "" }, "Add an ElevenLabs API key."],
  [{ connected: false, keySaved: false }, "This environment is not connected."],
] as const)("%# names what still blocks a start", (missing, reason) => {
  expect(voiceConversationBlocker({ ...ready, ...missing })).toBe(reason);
});

const realtimeReady = {
  realtimeSupported: true,
  connected: true,
  canRead: true,
  elevenLabsEnabled: true,
  keySaved: true,
  voiceId: "VoiceFixture01",
  zeroRetention: false,
  serverLocation: "global",
  consented: true,
};

it.each([
  [{}, undefined],
  [{ elevenLabsEnabled: false }, "Gemini Live requires a Named Talk worker on this environment."],
  [
    { realtimeSupported: false },
    "Realtime voice for this chat is not supported on this environment.",
  ],
  [{ canRead: false }, "Reading this chat is not allowed on this connection."],
  [{ zeroRetention: true }, "Turn off ElevenLabs Zero Retention to talk in this chat."],
  [{ serverLocation: "eu" }, "Set ElevenLabs server location to Global to talk in this chat."],
  [{ consented: false }, "Allow voice conversations on this device."],
  [
    {
      namedTalk: true,
      elevenLabsEnabled: false,
      keySaved: false,
      voiceId: "",
      zeroRetention: true,
      serverLocation: "eu",
    },
    undefined,
  ],
  [
    {
      namedTalk: true,
      elevenLabsEnabled: false,
      keySaved: false,
      voiceId: "",
      consented: false,
    },
    "Allow voice conversations on this device.",
  ],
] as const)(
  "%# gates active chat Realtime voice instead of substituting another route",
  (missing, reason) => {
    expect(realtimeChatVoiceBlocker({ ...realtimeReady, ...missing })).toBe(reason);
  },
);
