// oxlint-disable effecttsgo/global-timers -- the reconnect supervisor owns one imperative backoff timer around imperative WebSocket sessions.
import { mSource, msg } from "gt-i18n";
import type {
  GeminiLiveVoiceSetting,
  ModelSelection,
  ThreadId,
  VoiceRealtimeErrorCategory,
} from "@t3tools/contracts";

import {
  openRealtimeVoiceConversation,
  type RealtimeVoiceConversation,
  type RealtimeVoiceConversationOptions,
  type RealtimeVoiceEnd,
} from "./realtimeSession.ts";
import type { RealtimeVoiceEndingCause } from "./realtimeTimeline.ts";
import { INITIAL_VOICE_CONVERSATION_STATE, type VoiceConversationState } from "./session.ts";

export interface RealtimeReconnectPolicy {
  /** First retry delay. */
  readonly initialDelayMs: number;
  /** Cap on the exponential delay. */
  readonly maxDelayMs: number;
  /** A continuous outage longer than this becomes a visible error. */
  readonly giveUpAfterMs: number;
}

const DEFAULT_REALTIME_RECONNECT_POLICY: RealtimeReconnectPolicy = {
  initialDelayMs: 500,
  maxDelayMs: 10_000,
  giveUpAfterMs: 5 * 60_000,
};

/** Exponential backoff with jitter: the nth retry waits 50–100% of min(max, initial·2ⁿ⁻¹). */
export function realtimeReconnectDelayMs(
  attempt: number,
  policy: RealtimeReconnectPolicy = DEFAULT_REALTIME_RECONNECT_POLICY,
  random: () => number = Math.random,
): number {
  const exponent = Math.min(30, Math.max(0, attempt - 1));
  const base = Math.min(policy.maxDelayMs, policy.initialDelayMs * 2 ** exponent);
  return Math.round(base * (0.5 + Math.min(1, Math.max(0, random())) * 0.5));
}

const HARD_CAUSES = new Set<RealtimeVoiceEndingCause>([
  "local-stop",
  "consent-revoked",
  "provider-rejected",
  "provider-construction",
]);

const TRANSIENT_CATEGORIES = new Set<VoiceRealtimeErrorCategory>([
  "livekit-unavailable",
  "provider-unavailable",
  "router-unavailable",
  "internal-error",
  "room-closed",
  "session-idle-timeout",
  "rate-limit",
  "input-backpressure",
]);

/**
 * Whether an ended conversation should be replaced silently. Dropped sockets, rooms, timeouts and
 * busy workers are transient; the user stopping, revoked consent, configuration and contract
 * rejections are not.
 */
export function isTransientRealtimeEnd(end: RealtimeVoiceEnd): boolean {
  if (HARD_CAUSES.has(end.cause)) return false;
  if (end.cause === "control-rejected") {
    return end.category !== undefined && TRANSIENT_CATEGORIES.has(end.category);
  }
  return true;
}

export interface SupervisedRealtimeVoiceConversationOptions extends Omit<
  RealtimeVoiceConversationOptions,
  "onEnded" | "onTalkSession" | "resumeTalkSessionId"
> {
  /** Mints a fresh one-use authenticated URL for each reconnect attempt. */
  readonly reconnectUrl: () => Promise<string>;
  /** A user-facing message when a `reconnectUrl` failure is permanent (e.g. approval revoked). */
  readonly hardUrlErrorMessage?: (error: unknown) => string | null;
  readonly policy?: Partial<RealtimeReconnectPolicy>;
  readonly random?: () => number;
  readonly now?: () => number;
  readonly onReconnect?: (event: {
    readonly attempt: number;
    readonly delayMs: number;
    readonly cause: RealtimeVoiceEndingCause;
  }) => void;
  /** Test seam. */
  readonly open?: typeof openRealtimeVoiceConversation;
}

/**
 * One permanent Talk session over many connections: a transient drop stays `live` with
 * `reconnecting: true` while a fresh ticket resumes the server session. Only a non-transient end
 * or an outage longer than `giveUpAfterMs` surfaces as `failed`.
 */
export function openSupervisedRealtimeVoiceConversation(
  input: SupervisedRealtimeVoiceConversationOptions,
): RealtimeVoiceConversation {
  const {
    reconnectUrl,
    hardUrlErrorMessage,
    policy: policyPatch,
    random,
    now: nowOption,
    onReconnect,
    open: openOption,
    onState,
    ...base
  } = input;
  const policy = { ...DEFAULT_REALTIME_RECONNECT_POLICY, ...policyPatch };
  const now = nowOption ?? Date.now;
  const open = openOption ?? openRealtimeVoiceConversation;
  let current: RealtimeVoiceConversation | null = null;
  let generation = 0;
  let stopped = false;
  let everLive = false;
  let failures = 0;
  let outageStartedAt: number | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let talkSessionId: string | undefined;
  let lastState: VoiceConversationState = INITIAL_VOICE_CONVERSATION_STATE;
  let micMuted = false;
  let geminiVoice: GeminiLiveVoiceSetting | undefined;
  const modelSelections = new Map<ThreadId, ModelSelection>();
  if (base.modelSelection) modelSelections.set(base.threadId, base.modelSelection);

  const emit = (state: VoiceConversationState) => {
    lastState = state;
    onState(state);
  };
  const emitReconnecting = () => {
    emit(
      everLive
        ? {
            ...lastState,
            phase: "live",
            reconnecting: true,
            speaking: null,
            userSpeaking: false,
            error: null,
          }
        : { ...INITIAL_VOICE_CONVERSATION_STATE },
    );
  };
  const giveUp = (message: string) => {
    current = null;
    emit({
      ...lastState,
      phase: "failed",
      reconnecting: false,
      speaking: null,
      userSpeaking: false,
      error: { reason: "connection", message },
    });
  };

  const scheduleReconnect = (end: RealtimeVoiceEnd) => {
    current = null;
    if (stopped) return;
    outageStartedAt ??= now();
    if (now() - outageStartedAt > policy.giveUpAfterMs) {
      giveUp(end.message ?? "Voice lost its connection to Kilne.");
      return;
    }
    failures += 1;
    const delayMs = realtimeReconnectDelayMs(failures, policy, random);
    onReconnect?.({ attempt: failures, delayMs, cause: end.cause });
    emitReconnecting();
    clearTimeout(timer);
    timer = setTimeout(() => {
      timer = undefined;
      if (stopped) return;
      void reconnectUrl().then(
        (url) => {
          if (!stopped) openAttempt(url);
        },
        (error: unknown) => {
          if (stopped) return;
          const hard = hardUrlErrorMessage?.(error) ?? null;
          if (hard !== null) return giveUp(hard);
          scheduleReconnect({
            cause: "control-error",
            message: mSource(msg("Couldn't authorize a voice connection to this environment.")),
            wasLive: false,
          });
        },
      );
    }, delayMs);
  };

  const openAttempt = (url: string) => {
    const attempt = ++generation;
    let end: RealtimeVoiceEnd | undefined;
    const modelSelection = modelSelections.get(base.threadId);
    const conversation = open({
      ...base,
      url,
      ...(modelSelection ? { modelSelection } : {}),
      ...(talkSessionId ? { resumeTalkSessionId: talkSessionId } : {}),
      onTalkSession: (id) => {
        talkSessionId = id;
      },
      onEnded: (ended) => {
        end = ended;
      },
      onState: (state) => {
        if (attempt !== generation) return;
        if (state.phase === "ended" || state.phase === "failed") {
          if (!stopped && end !== undefined && isTransientRealtimeEnd(end)) {
            scheduleReconnect(end);
            return;
          }
          current = null;
          emit(state);
          return;
        }
        if (state.phase === "live") {
          if (!state.reconnecting) {
            everLive = true;
            failures = 0;
            outageStartedAt = undefined;
          }
          // A fresh connection never set `reconnecting`; clear the supervisor's own flag.
          emit(
            lastState.reconnecting && state.reconnecting === undefined
              ? { ...state, reconnecting: false }
              : state,
          );
          return;
        }
        // A replacement connection still connecting reads as the same session reconnecting.
        if (failures > 0) emitReconnecting();
        else emit(state);
      },
    });
    current = conversation;
    if (micMuted) conversation.setMicMuted(true);
    if (geminiVoice !== undefined) conversation.setGeminiVoice(geminiVoice);
  };

  openAttempt(base.url);

  return {
    selectThread(threadId, modelSelection) {
      if (modelSelection) modelSelections.set(threadId, modelSelection);
      current?.selectThread(threadId, modelSelection);
    },
    setThreadModelSelection(threadId, next) {
      if (next.modelSelection) modelSelections.set(threadId, next.modelSelection);
      current?.setThreadModelSelection(threadId, next);
    },
    setMicMuted(muted) {
      micMuted = muted;
      current?.setMicMuted(muted);
    },
    setGeminiVoice(voice) {
      geminiVoice = voice;
      current?.setGeminiVoice(voice);
    },
    interrupt(reason) {
      current?.interrupt(reason);
    },
    feed(samples, playbackRef) {
      current?.feed(samples, playbackRef);
    },
    stop: () => {
      if (stopped) return;
      stopped = true;
      clearTimeout(timer);
      timer = undefined;
      const active = current;
      current = null;
      if (active) {
        active.stop();
        return;
      }
      emit({
        ...lastState,
        phase: "ended",
        reconnecting: false,
        speaking: null,
        userSpeaking: false,
        error: null,
      });
    },
  };
}
