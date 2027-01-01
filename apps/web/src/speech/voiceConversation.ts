import type { PreparedConnection } from "@t3tools/client-runtime/connection";
import {
  createVoicePlayback,
  INITIAL_VOICE_CONVERSATION_STATE,
  openVoiceConversation,
  type VoiceAudioSink,
  type VoiceConversation,
  type VoiceConversationState,
} from "@t3tools/client-runtime/voice-conversation";
import { getEnvironmentMediaSocketUrl } from "@t3tools/client-runtime/voice-input";
import {
  type EnvironmentId,
  type GeminiLiveVoiceSetting,
  type ModelSelection,
  type ThreadId,
  VOICE_REALTIME_PATH,
  VOICE_REALTIME_SAMPLE_RATE,
  VOICE_SESSION_OUTPUT_SAMPLE_RATE,
  VOICE_SESSION_PATH,
  type VoiceRealtimeErrorCategory,
  type VoiceRealtimeFailureStage,
  type VoiceRealtimeTransport,
} from "@t3tools/contracts";
import { modelSelectionsEqual } from "@t3tools/shared/model";
import { msg } from "gt-react";
import { useSyncExternalStore } from "react";
import { m } from "~/i18n/messages";
import { randomUUID } from "../lib/utils";
import { openRealtimeConversationRecord } from "./realtimeConversationRecord";
import {
  createRealtimeVoiceTimeline,
  type RealtimeVoiceStartupOperation,
  type RealtimeVoiceTimeline,
} from "./realtimeVoiceTimeline";
import { openElevenRealtimeConversation } from "./elevenRealtimeConversation";
import type { LiveKitRoomConnection } from "./liveKitRoomTransport";
import workletUrl from "./pcmWorklet.ts?worker&url";
import { runEnvironmentSpeech } from "./runEnvironmentSpeech";
import { bindVoiceConversationGrant, readVoiceAcknowledgement } from "./voiceConversationConsent";

export interface VoiceTranscriptEntry {
  readonly id: string;
  readonly role: "user" | "assistant";
  readonly text: string;
  readonly final: boolean;
  readonly timestamp: number;
}

export interface VoiceRealtimeDiagnostic {
  readonly attemptId: string;
  readonly stage?: VoiceRealtimeFailureStage;
  readonly category?: VoiceRealtimeErrorCategory;
  readonly providerCode?: string;
  readonly selectedTransport?: VoiceRealtimeTransport;
  readonly effectiveTransport?: VoiceRealtimeTransport;
  readonly routeConfirmed?: boolean;
  readonly namedAgent?: true;
  readonly namedSpeechMode?: "fixture" | "google-split" | "gemini-live";
  readonly browserAudioPlaying?: true;
}

export type EnsureRealtimeThreadResult =
  | { readonly ok: true; readonly threadId: ThreadId }
  | { readonly ok: false; readonly message: string };

export interface VoiceConversationSnapshot extends VoiceConversationState {
  readonly environmentId: EnvironmentId;
  /** The last turn was handed to the voice thread and nothing has answered yet. */
  readonly acknowledged: boolean;
  /** True while the remote LiveKit Named Talk agent track is actively speaking. */
  readonly replySpeaking?: boolean;
  readonly micMuted?: boolean;
  readonly speakerMuted?: boolean;
  readonly attemptId?: string;
  readonly realtimeDiagnostic?: VoiceRealtimeDiagnostic;
  readonly realtimeTarget?: {
    readonly threadId: ThreadId;
    readonly title: string;
    readonly modelSelection?: ModelSelection;
  };
  readonly realtimeTransport?: "direct" | "livekit";
  readonly transcript?: ReadonlyArray<VoiceTranscriptEntry>;
}

export interface RealtimeVoiceModelSelectionUpdate {
  readonly modelSelection?: ModelSelection | undefined;
  readonly blockedReason?: string | undefined;
}

interface ActiveVoiceSession {
  readonly stop: () => void;
  readonly selectThread: (threadId: ThreadId, modelSelection?: ModelSelection) => void;
  readonly syncThreadModelSelection: (
    threadId: ThreadId,
    update: RealtimeVoiceModelSelectionUpdate,
  ) => void;
  readonly setMicMuted: (muted: boolean) => void;
  readonly setSpeakerMuted: (muted: boolean) => void;
  readonly setGeminiVoice: (voice: GeminiLiveVoiceSetting) => void;
  readonly interrupt: () => void;
}

let snapshot: VoiceConversationSnapshot | null = null;
let active: ActiveVoiceSession | undefined;
let liveInputLevel = 0;
let liveOutputLevel = 0;
const listeners = new Set<() => void>();
const publish = (next: VoiceConversationSnapshot | null) => {
  snapshot = next;
  for (const listener of listeners) listener();
};

const VOICE_WINDOW_LOCK_NAME = "t3.voice-conversation";
const VOICE_WINDOW_CHANNEL_NAME = "t3.voice-conversation";
const voiceWindowId = randomUUID();

export interface OtherWindowVoiceState {
  readonly ownerId: string;
  readonly environmentId: EnvironmentId;
  readonly targetTitle?: string;
}

type VoiceWindowBroadcast =
  | { readonly type: "query"; readonly senderId: string }
  | {
      readonly type: "active";
      readonly ownerId: string;
      readonly environmentId: EnvironmentId;
      readonly targetTitle?: string;
    }
  | { readonly type: "released"; readonly ownerId: string };

let otherWindowVoice: OtherWindowVoiceState | null = null;
const otherWindowVoiceListeners = new Set<() => void>();
let voiceBroadcastChannel: BroadcastChannel | null = null;

function publishOtherWindowVoice(next: OtherWindowVoiceState | null) {
  if (
    otherWindowVoice?.ownerId === next?.ownerId &&
    otherWindowVoice?.environmentId === next?.environmentId &&
    otherWindowVoice?.targetTitle === next?.targetTitle
  ) {
    return;
  }
  otherWindowVoice = next;
  for (const listener of otherWindowVoiceListeners) listener();
}

function postVoiceBroadcast(
  channel: BroadcastChannel | null | undefined,
  message: VoiceWindowBroadcast,
): void {
  // oxlint-disable-next-line unicorn/require-post-message-target-origin -- BroadcastChannel.postMessage takes no targetOrigin
  channel?.postMessage(message);
}

function getVoiceBroadcastChannel(): BroadcastChannel | null {
  if (voiceBroadcastChannel !== null) return voiceBroadcastChannel;
  if (typeof BroadcastChannel === "undefined") return null;
  try {
    const channel = new BroadcastChannel(VOICE_WINDOW_CHANNEL_NAME);
    channel.addEventListener("message", (event: MessageEvent<VoiceWindowBroadcast>) => {
      const msg = event.data;
      if (!msg || typeof msg !== "object") return;
      if (msg.type === "query") {
        if (msg.senderId !== voiceWindowId && active && snapshot) {
          postVoiceBroadcast(channel, {
            type: "active",
            ownerId: voiceWindowId,
            environmentId: snapshot.environmentId,
            ...(snapshot.realtimeTarget?.title
              ? { targetTitle: snapshot.realtimeTarget.title }
              : {}),
          });
        }
        return;
      }
      if (msg.type === "active") {
        if (msg.ownerId !== voiceWindowId) {
          publishOtherWindowVoice({
            ownerId: msg.ownerId,
            environmentId: msg.environmentId,
            ...(msg.targetTitle ? { targetTitle: msg.targetTitle } : {}),
          });
        }
        return;
      }
      if (msg.type === "released" && otherWindowVoice?.ownerId === msg.ownerId) {
        publishOtherWindowVoice(null);
      }
    });
    if (typeof window !== "undefined") {
      window.addEventListener("pagehide", () => {
        if (active) {
          postVoiceBroadcast(channel, {
            type: "released",
            ownerId: voiceWindowId,
          });
        }
      });
    }
    voiceBroadcastChannel = channel;
    return channel;
  } catch {
    return null;
  }
}

function broadcastVoiceState(
  state:
    | {
        readonly active: true;
        readonly environmentId: EnvironmentId;
        readonly targetTitle?: string;
      }
    | { readonly active: false },
) {
  const channel = getVoiceBroadcastChannel();
  if (!channel) return;
  try {
    if (state.active) {
      postVoiceBroadcast(channel, {
        type: "active",
        ownerId: voiceWindowId,
        environmentId: state.environmentId,
        ...(state.targetTitle ? { targetTitle: state.targetTitle } : {}),
      });
    } else {
      postVoiceBroadcast(channel, {
        type: "released",
        ownerId: voiceWindowId,
      });
    }
  } catch {
    // Ignore closed channel during page teardown.
  }
}

async function acquireCrossWindowVoiceLock(): Promise<(() => void) | null> {
  if (typeof navigator === "undefined" || !("locks" in navigator) || !navigator.locks?.request) {
    return () => {};
  }
  return await new Promise<(() => void) | null>((resolve) => {
    void navigator.locks
      .request(VOICE_WINDOW_LOCK_NAME, { ifAvailable: true }, (lock) => {
        if (lock === null) {
          resolve(null);
          return;
        }
        return new Promise<void>((releaseLock) => {
          resolve(releaseLock);
        });
      })
      .catch(() => {
        resolve(() => {});
      });
  });
}

/** Reports whether another same-origin window currently holds a live voice conversation. */
export function useOtherWindowVoiceActive(): OtherWindowVoiceState | null {
  return useSyncExternalStore(
    (listener) => {
      otherWindowVoiceListeners.add(listener);
      const channel = getVoiceBroadcastChannel();
      try {
        postVoiceBroadcast(channel, {
          type: "query",
          senderId: voiceWindowId,
        });
      } catch {
        // Ignore channel errors in restricted environments.
      }
      return () => {
        otherWindowVoiceListeners.delete(listener);
      };
    },
    () => otherWindowVoice,
    () => null,
  );
}

export function getVoiceConversationLevels(): {
  readonly inputLevel: number;
  readonly outputLevel: number;
} {
  return { inputLevel: liveInputLevel, outputLevel: liveOutputLevel };
}

export function getVoiceConversationSnapshot(): VoiceConversationSnapshot | null {
  return snapshot;
}

/** The one conversation this window holds, or `null` when none was started. */
export function useVoiceConversation() {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => snapshot,
    () => null,
  );
}

function audioSink(
  context: AudioContext,
  timeline?: RealtimeVoiceTimeline,
  isCurrent: () => boolean = () => true,
  initialSpeakerMuted = false,
): VoiceAudioSink & { readonly setSpeakerMuted: (muted: boolean) => void } {
  const gain = context.createGain();
  let speakerMuted = initialSpeakerMuted;
  let requestedVolume = 1;
  gain.gain.value = speakerMuted ? 0 : requestedVolume;
  gain.connect(context.destination);
  let firstScheduledAt: number | undefined;
  let observedPlaybackClock = false;
  return {
    now: () => {
      const time = context.currentTime;
      if (isCurrent() && firstScheduledAt !== undefined && time >= firstScheduledAt) {
        observedPlaybackClock = true;
        timeline?.("playback-clock-reached-start", "client");
        firstScheduledAt = undefined;
      }
      return time;
    },
    schedule: (samples, at) => {
      if (!isCurrent()) {
        return { stop: () => undefined };
      }
      const buffer = context.createBuffer(1, samples.length, VOICE_SESSION_OUTPUT_SAMPLE_RATE);
      buffer.getChannelData(0).set(samples);
      const source = context.createBufferSource();
      source.buffer = buffer;
      source.connect(gain);
      source.start(at);
      if (timeline && !observedPlaybackClock && firstScheduledAt === undefined) {
        firstScheduledAt = at;
        timeline("playback-scheduled", "client");
      }
      return {
        stop: () => {
          try {
            source.stop();
          } catch {
            // Already ended.
          }
          source.disconnect();
          if (firstScheduledAt === at) firstScheduledAt = undefined;
        },
      };
    },
    setVolume: (volume) => {
      if (!isCurrent()) return;
      requestedVolume = volume;
      gain.gain.value = speakerMuted ? 0 : requestedVolume;
    },
    setSpeakerMuted: (muted) => {
      if (!isCurrent()) return;
      speakerMuted = muted;
      gain.gain.value = speakerMuted ? 0 : requestedVolume;
    },
  };
}

/** A short, quiet tone: proof the turn was heard, well before any model answers. */
function acknowledgeAloud(context: AudioContext) {
  if (context.state === "suspended") {
    void context.resume().catch(() => undefined);
  }
  const tone = context.createOscillator();
  const gain = context.createGain();
  tone.frequency.value = 880;
  gain.gain.value = 0.04;
  tone.connect(gain).connect(context.destination);
  tone.start();
  tone.stop(context.currentTime + 0.07);
  tone.addEventListener("ended", () => gain.disconnect(), { once: true });
}

/**
 * Starts the conversation from a user gesture. The browser's echo cancellation stays on so the
 * bot's own voice from the speakers is not heard as the user interrupting.
 */
export async function startVoiceConversation(input: {
  readonly prepared: PreparedConnection;
  readonly environmentId: EnvironmentId;
  readonly grantId: string;
  readonly microphoneId: string;
  readonly realtimeThreadId?: ThreadId;
  readonly realtimeModelSelection?: ModelSelection;
  readonly realtimeThreadBlockedReason?: string;
  readonly requireNamedAgent?: boolean;
  readonly ensureRealtimeThread?: () => Promise<EnsureRealtimeThreadResult>;
}) {
  if (active) return;
  const canSend = bindVoiceConversationGrant(input.grantId, input.environmentId);
  if (!canSend()) return;
  const timeline = input.realtimeThreadId ? createRealtimeVoiceTimeline() : undefined;
  timeline?.("attempt", "client");
  let startupOperation: RealtimeVoiceStartupOperation = "audio-context";
  let stopped = false;
  let conversation:
    | (Pick<VoiceConversation, "feed" | "stop"> & {
        readonly selectThread?: (threadId: ThreadId, modelSelection?: ModelSelection) => void;
        readonly setThreadModelSelection?: (
          threadId: ThreadId,
          update: RealtimeVoiceModelSelectionUpdate,
        ) => void;
        readonly setMicMuted?: (muted: boolean) => void;
        readonly setGeminiVoice?: (voice: GeminiLiveVoiceSetting) => void;
        readonly interrupt?: (reason?: "manual-stop" | "speech-barge-in") => void;
      })
    | undefined;
  let context: AudioContext | undefined;
  let stream: MediaStream | undefined;
  let activeRoom: LiveKitRoomConnection | undefined;
  let sinkController: { readonly setSpeakerMuted: (muted: boolean) => void } | undefined;
  let micMuted = false;
  let speakerMuted = false;
  let namedReplySpeaking = false;
  let transcriptEntries: Array<VoiceTranscriptEntry> = [];
  let lastFinalHeard = "";
  let activeAssistantEntryId: string | null = null;
  const realtimeModelSelections = new Map<ThreadId, ModelSelection>();
  const realtimeBlockedReasons = new Map<ThreadId, string>();
  if (input.realtimeThreadId && input.realtimeModelSelection) {
    realtimeModelSelections.set(input.realtimeThreadId, input.realtimeModelSelection);
  }
  let realtimeTarget:
    | {
        readonly threadId: ThreadId;
        readonly title: string;
        readonly modelSelection?: ModelSelection;
      }
    | undefined =
    input.realtimeThreadId === undefined
      ? undefined
      : {
          threadId: input.realtimeThreadId,
          title: m(msg("Current chat")),
          ...(input.realtimeModelSelection ? { modelSelection: input.realtimeModelSelection } : {}),
        };
  let realtimeTransport: "direct" | "livekit" | undefined;
  let realtimeDiagnostic: VoiceRealtimeDiagnostic | undefined;
  const attemptId = timeline?.attemptId;
  const base = {
    environmentId: input.environmentId,
    acknowledged: false,
    ...(attemptId === undefined ? {} : { attemptId }),
    ...(realtimeTarget === undefined ? {} : { realtimeTarget }),
  };
  const audioOutputError =
    "Audio output could not start. Check the browser’s sound permissions and try again.";
  let sessionRef: ActiveVoiceSession | undefined;
  const isCurrent = () => !stopped && active === sessionRef;
  let releaseCrossWindowLock: (() => void) | null = null;
  let broadcastActive = false;
  const release = () => {
    const wasActive = active === sessionRef;
    stopped = true;
    activeRoom = undefined;
    sinkController = undefined;
    namedReplySpeaking = false;
    if (wasActive) {
      liveInputLevel = 0;
      liveOutputLevel = 0;
    }
    stream?.getTracks().forEach((track) => track.stop());
    void context?.close().catch(() => undefined);
    if (releaseCrossWindowLock !== null) {
      const unlock = releaseCrossWindowLock;
      releaseCrossWindowLock = null;
      unlock();
    }
    if (broadcastActive) {
      broadcastActive = false;
      broadcastVoiceState({ active: false });
    }
    if (wasActive) active = undefined;
  };
  const failed = (message: string) => {
    if (stopped || (active !== undefined && active !== sessionRef)) return;
    if (attemptId && !realtimeDiagnostic) {
      const stage =
        startupOperation === "ticket"
          ? "websocket-ticket"
          : startupOperation === "microphone"
            ? "audio-capture"
            : "local-bootstrap";
      realtimeDiagnostic = { attemptId, stage };
    }
    timeline?.("startup-error", "client", { operation: startupOperation });
    timeline?.("ended", "client", { cause: "startup-error" });
    release();
    publish({
      ...INITIAL_VOICE_CONVERSATION_STATE,
      ...base,
      micMuted,
      speakerMuted,
      transcript: transcriptEntries,
      ...(realtimeDiagnostic === undefined ? {} : { realtimeDiagnostic }),
      phase: "failed",
      error: { reason: "connection", message },
    });
  };
  const session = {
    selectThread: (threadId: ThreadId, modelSelection?: ModelSelection) => {
      if (!isCurrent()) return;
      if (modelSelection) {
        realtimeModelSelections.set(threadId, modelSelection);
        realtimeBlockedReasons.delete(threadId);
      }
      conversation?.selectThread?.(threadId, modelSelection);
    },
    syncThreadModelSelection: (threadId: ThreadId, next: RealtimeVoiceModelSelectionUpdate) => {
      if (!isCurrent()) return;
      const prevBlocked = realtimeBlockedReasons.get(threadId);
      const prevSelection = realtimeModelSelections.get(threadId);
      const nextBlocked = next.blockedReason;
      const nextSelection = next.blockedReason ? undefined : next.modelSelection;
      const blockedChanged = prevBlocked !== nextBlocked;
      const selectionChanged =
        nextSelection !== undefined &&
        (prevSelection === undefined || !modelSelectionsEqual(prevSelection, nextSelection));
      if (!blockedChanged && !selectionChanged) return;
      if (nextBlocked) {
        realtimeBlockedReasons.set(threadId, nextBlocked);
      } else {
        realtimeBlockedReasons.delete(threadId);
        if (nextSelection) {
          realtimeModelSelections.set(threadId, nextSelection);
        }
      }
      conversation?.setThreadModelSelection?.(threadId, next);
      if (
        realtimeTarget &&
        realtimeTarget.threadId === threadId &&
        nextSelection &&
        (!realtimeTarget.modelSelection ||
          !modelSelectionsEqual(realtimeTarget.modelSelection, nextSelection))
      ) {
        realtimeTarget = {
          ...realtimeTarget,
          modelSelection: nextSelection,
        };
        if (snapshot && isCurrent()) publish({ ...snapshot, realtimeTarget });
      }
    },
    setMicMuted: (muted: boolean) => {
      if (!isCurrent()) return;
      micMuted = muted;
      if (stream) {
        for (const track of stream.getAudioTracks()) track.enabled = !muted;
      }
      conversation?.setMicMuted?.(muted);
      activeRoom?.setMicMuted?.(muted);
      if (muted) liveInputLevel = 0;
      if (snapshot && isCurrent()) publish({ ...snapshot, micMuted });
    },
    setSpeakerMuted: (muted: boolean) => {
      if (!isCurrent()) return;
      speakerMuted = muted;
      sinkController?.setSpeakerMuted(muted);
      activeRoom?.setSpeakerMuted?.(muted);
      if (muted) liveOutputLevel = 0;
      else if (namedReplySpeaking) liveOutputLevel = 0.45;
      if (snapshot && isCurrent()) publish({ ...snapshot, speakerMuted });
    },
    setGeminiVoice: (voice: GeminiLiveVoiceSetting) => {
      if (!isCurrent()) return;
      conversation?.setGeminiVoice?.(voice);
    },
    interrupt: () => {
      if (!isCurrent()) return;
      conversation?.interrupt?.("manual-stop");
    },
    stop: () => {
      const activeConversation = conversation;
      if (activeConversation) {
        activeConversation.stop();
        // Ensure the slot releases synchronously even if a transport's stop() emits `ended`
        // asynchronously, so an immediate Stop → Talk in the same UI can start cleanly.
        if (!stopped) {
          release();
          publish(null);
        }
      } else {
        timeline?.("ended", "client", { cause: "local-stop" });
        release();
        publish(null);
      }
    },
  };
  sessionRef = session;
  if (input.realtimeThreadId && input.realtimeThreadBlockedReason) {
    startupOperation = "thread";
    realtimeDiagnostic = {
      attemptId: attemptId ?? "va-blocked",
      stage: "thread-resolution",
      category: "thread-not-found",
    };
    failed(input.realtimeThreadBlockedReason);
    return;
  }
  active = session;
  publish({ ...INITIAL_VOICE_CONVERSATION_STATE, ...base, micMuted, speakerMuted, transcript: [] });
  try {
    // Resume while the start click still has user activation.
    context = new AudioContext();
    const audio = context;
    const resumed = audio.resume().then(
      () => true,
      () => false,
    );
    const unlock = await acquireCrossWindowVoiceLock();
    if (stopped) {
      unlock?.();
      return release();
    }
    if (unlock === null) {
      failed("Voice is already active in another window. End it there first.");
      return;
    }
    releaseCrossWindowLock = unlock;
    broadcastActive = true;
    broadcastVoiceState({
      active: true,
      environmentId: input.environmentId,
      ...(realtimeTarget?.title ? { targetTitle: realtimeTarget.title } : {}),
    });
    startupOperation = "microphone";
    stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        ...(input.microphoneId ? { deviceId: { exact: input.microphoneId } } : {}),
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });
    if (stopped) return release();
    if (micMuted) {
      for (const track of stream.getAudioTracks()) track.enabled = false;
    }
    startupOperation = "audio-context";
    if (audio.state !== "running") {
      let deadline: ReturnType<typeof setTimeout> | undefined;
      const ready = await Promise.race([
        resumed,
        new Promise<false>((resolve) => {
          deadline = setTimeout(() => resolve(false), 1500);
        }),
      ]);
      clearTimeout(deadline);
      if (stopped) return;
      if (!ready) {
        failed(audioOutputError);
        return;
      }
    }
    timeline?.("audio-context-running", "client");
    startupOperation = "worklet";
    await audio.audioWorklet.addModule(workletUrl);
    if (stopped) return;
    let resolvedRealtimeThreadId = input.realtimeThreadId;
    if (resolvedRealtimeThreadId && input.ensureRealtimeThread) {
      startupOperation = "thread";
      const ensured = await input.ensureRealtimeThread();
      if (stopped) return release();
      if (!ensured.ok) {
        realtimeDiagnostic = {
          attemptId: attemptId ?? "va-thread-create",
          stage: "thread-resolution",
          category: "thread-not-found",
        };
        failed(ensured.message);
        return;
      }
      const syncedSelection =
        realtimeModelSelections.get(ensured.threadId) ??
        realtimeModelSelections.get(resolvedRealtimeThreadId) ??
        input.realtimeModelSelection;
      resolvedRealtimeThreadId = ensured.threadId;
      if (syncedSelection) {
        realtimeModelSelections.set(ensured.threadId, syncedSelection);
      }
      realtimeTarget = {
        threadId: ensured.threadId,
        title: realtimeTarget?.title ?? m(msg("Current chat")),
        ...(syncedSelection ? { modelSelection: syncedSelection } : {}),
      };
    }
    startupOperation = "ticket";
    timeline?.("ticket-requested", "client");
    const url = await runEnvironmentSpeech(
      getEnvironmentMediaSocketUrl(
        input.prepared,
        resolvedRealtimeThreadId ? VOICE_REALTIME_PATH : VOICE_SESSION_PATH,
      ),
    );
    if (stopped) return release();
    timeline?.("ticket-ready", "t3");
    startupOperation = "worklet";
    const node = new AudioWorkletNode(audio, "t3-pcm-capture", {
      channelCount: 1,
      processorOptions: {
        live: true,
        ...(resolvedRealtimeThreadId ? { outputSampleRate: VOICE_REALTIME_SAMPLE_RATE } : {}),
      },
    });
    const reconcileTranscript = (state: VoiceConversationState) => {
      const trimmedHeard = state.heard.trim();
      if (state.heardFinal && trimmedHeard && trimmedHeard !== lastFinalHeard) {
        lastFinalHeard = trimmedHeard;
        transcriptEntries = [
          ...transcriptEntries.slice(-49),
          {
            id: `u-${randomUUID().slice(0, 8)}`,
            role: "user",
            text: trimmedHeard,
            final: true,
            timestamp: Date.now(),
          },
        ];
      }
      const speakingText = state.speaking?.text.trim() ?? "";
      if (state.speaking) {
        liveOutputLevel = speakingText.length > 0 ? 0.55 : 0.35;
        if (speakingText) {
          if (activeAssistantEntryId === null) {
            activeAssistantEntryId = `a-${randomUUID().slice(0, 8)}`;
            transcriptEntries = [
              ...transcriptEntries.slice(-49),
              {
                id: activeAssistantEntryId,
                role: "assistant",
                text: speakingText,
                final: false,
                timestamp: Date.now(),
              },
            ];
          } else {
            transcriptEntries = transcriptEntries.map((entry) =>
              entry.id === activeAssistantEntryId ? { ...entry, text: speakingText } : entry,
            );
          }
        }
      } else {
        liveOutputLevel = namedReplySpeaking && !speakerMuted ? 0.45 : 0;
        if (activeAssistantEntryId !== null) {
          const finalId = activeAssistantEntryId;
          activeAssistantEntryId = null;
          transcriptEntries = transcriptEntries.map((entry) =>
            entry.id === finalId ? { ...entry, final: true } : entry,
          );
        }
      }
    };
    const playbackSink = audioSink(audio, timeline, isCurrent, speakerMuted);
    sinkController = playbackSink;
    const options: Parameters<typeof openVoiceConversation>[0] = {
      url,
      playback: createVoicePlayback(playbackSink),
      canSend: () => isCurrent() && canSend(),
      onAcknowledged: () => {
        if (!isCurrent()) return;
        const mode = readVoiceAcknowledgement();
        if (mode === "sound" && !speakerMuted) acknowledgeAloud(audio);
        if (mode !== "off" && snapshot) publish({ ...snapshot, acknowledged: true });
        timeline?.("acknowledged", "client", { mode });
      },
      onState: (state) => {
        if (state.phase === "ended" || state.phase === "failed") {
          namedReplySpeaking = false;
          node.disconnect();
          node.port.close();
        }
        if (!isCurrent()) return;
        reconcileTranscript(state);
        const answered = state.speaking !== null || state.userSpeaking;
        publish({
          ...state,
          environmentId: input.environmentId,
          acknowledged: answered ? false : (snapshot?.acknowledged ?? false),
          ...(namedReplySpeaking ? { replySpeaking: true } : {}),
          micMuted,
          speakerMuted,
          transcript: transcriptEntries,
          ...(attemptId === undefined ? {} : { attemptId }),
          ...(realtimeDiagnostic === undefined ? {} : { realtimeDiagnostic }),
          ...(realtimeTarget === undefined ? {} : { realtimeTarget }),
          ...(realtimeTransport === undefined ? {} : { realtimeTransport }),
        });
        if (state.phase === "ended" || state.phase === "failed") {
          release();
        }
      },
    };
    startupOperation = "control";
    if (resolvedRealtimeThreadId) {
      const initialModelSelection =
        realtimeModelSelections.get(resolvedRealtimeThreadId) ?? input.realtimeModelSelection;
      conversation = openElevenRealtimeConversation({
        ...options,
        threadId: resolvedRealtimeThreadId,
        ...(initialModelSelection ? { modelSelection: initialModelSelection } : {}),
        ...(attemptId ? { attemptId } : {}),
        ...(input.requireNamedAgent
          ? {
              requireNamedAgent: true,
              // Named Talk is one permanent session: reconnect quietly with a fresh ticket.
              reconnectUrl: () =>
                runEnvironmentSpeech(
                  getEnvironmentMediaSocketUrl(input.prepared, VOICE_REALTIME_PATH),
                ),
            }
          : {}),
        onDiagnostic: (diagnostic) => {
          if (!isCurrent()) return;
          realtimeDiagnostic = diagnostic;
          if (snapshot) publish({ ...snapshot, realtimeDiagnostic });
        },
        onNamedTurnSettled: () => {
          if (!isCurrent()) return;
          if (snapshot?.acknowledged) publish({ ...snapshot, acknowledged: false });
        },
        onReplySpeaking: (speaking) => {
          if (!isCurrent() || namedReplySpeaking === speaking) return;
          namedReplySpeaking = speaking;
          liveOutputLevel = speaking && !speakerMuted ? 0.45 : 0;
          if (snapshot) publish({ ...snapshot, replySpeaking: speaking });
        },
        microphoneStream: stream,
        onRoomConnection: (room) => {
          if (!isCurrent()) return;
          activeRoom = room;
          if (micMuted) {
            room.setMicMuted?.(true);
          }
          if (speakerMuted) {
            room.setSpeakerMuted?.(true);
          }
        },
        onInputLevel: (level) => {
          if (!isCurrent()) return;
          liveInputLevel = micMuted ? 0 : level;
        },
        onTarget: (threadId, title) => {
          if (!isCurrent()) return;
          const selection = realtimeModelSelections.get(threadId);
          realtimeTarget = {
            threadId,
            title,
            ...(selection ? { modelSelection: selection } : {}),
          };
          if (snapshot) publish({ ...snapshot, realtimeTarget });
        },
        onTransport: (transport) => {
          if (!isCurrent()) return;
          realtimeTransport = transport;
          if (snapshot) publish({ ...snapshot, realtimeTransport });
        },
        newOperationId: randomUUID,
        ...(timeline ? { timeline } : {}),
        // One record per environment, so a reply is recovered whichever chat it was asked in.
        record: openRealtimeConversationRecord(
          localStorage,
          `t3.voice-realtime.v3.${input.environmentId}`,
          Date.now,
        ),
      });
      for (const [threadId, selection] of realtimeModelSelections) {
        conversation.setThreadModelSelection?.(threadId, { modelSelection: selection });
      }
      for (const [threadId, blockedReason] of realtimeBlockedReasons) {
        conversation.setThreadModelSelection?.(threadId, { blockedReason });
      }
    } else {
      conversation = openVoiceConversation(options);
    }
    if (micMuted) conversation.setMicMuted?.(true);
    const live = conversation;
    node.port.onmessage = ({ data }: MessageEvent<Float32Array | number | string>) => {
      if (!isCurrent()) return;
      if (data instanceof Float32Array) live.feed(data);
    };
    for (const track of stream.getTracks())
      track.addEventListener(
        "ended",
        () => {
          if (!isCurrent()) return;
          live.stop();
        },
        { once: true },
      );
    audio.createMediaStreamSource(stream).connect(node);
    // The processor emits silence, keeping the graph active without microphone playback.
    node.connect(audio.destination);
    // oxlint-disable-next-line unicorn/require-post-message-target-origin -- AudioWorklet MessagePorts do not accept a target origin
    node.port.postMessage("start");
  } catch (error) {
    if (!isCurrent()) return;
    conversation?.stop();
    failed(
      error instanceof DOMException && error.name === "NotAllowedError"
        ? "Allow microphone access in your browser to start a voice conversation."
        : "Could not start the voice conversation. Check the microphone and the connection.",
    );
  }
}

export function stopVoiceConversation() {
  if (active) active.stop();
  else publish(null);
}

export function selectRealtimeVoiceThread(threadId: ThreadId, modelSelection?: ModelSelection) {
  active?.selectThread(threadId, modelSelection);
}

export function syncRealtimeVoiceModelSelection(
  threadId: ThreadId,
  update: RealtimeVoiceModelSelectionUpdate,
) {
  active?.syncThreadModelSelection(threadId, update);
}

export function setVoiceConversationMicMuted(muted: boolean) {
  active?.setMicMuted(muted);
}

export function setVoiceConversationSpeakerMuted(muted: boolean) {
  active?.setSpeakerMuted(muted);
}

export function setRealtimeVoiceGeminiVoice(voice: GeminiLiveVoiceSetting) {
  active?.setGeminiVoice(voice);
}

export function interruptVoiceConversation() {
  active?.interrupt();
}
