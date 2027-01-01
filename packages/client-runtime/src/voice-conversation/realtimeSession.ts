// oxlint-disable effecttsgo/global-timers, effecttsgo/global-date -- imperative WebSocket and LiveKit callbacks own and clear their connect, response and heartbeat deadlines.
import { mSource, msg } from "gt-i18n";
import {
  VoiceRealtimeEvent,
  type GeminiLiveVoiceSetting,
  type ModelSelection,
  type ThreadId,
  type VoiceRealtimeCommand,
  type VoiceRealtimeErrorCategory,
  type VoiceRealtimeFailureStage,
  type VoiceRealtimeProviderEndCause,
  type VoiceRealtimeTransport,
} from "@t3tools/contracts";
import { modelSelectionsEqual } from "@t3tools/shared/model";
import {
  createSpeechBargeInGate,
  type SpeechBargeInGateOptions,
} from "@t3tools/shared/speechBargeInGate";
import * as Base64 from "effect/encoding/Base64";
import * as Schema from "effect/Schema";
import type { VoicePlayback } from "./playback.ts";
import type { RealtimeConversationRecord } from "./realtimeRecord.ts";
import {
  createRealtimeVoiceTimeline,
  type RealtimeVoiceEndingCause,
  type RealtimeVoiceTimeline,
} from "./realtimeTimeline.ts";
import { INITIAL_VOICE_CONVERSATION_STATE, type VoiceConversationState } from "./session.ts";

const PROVIDER_URL = "wss://api.elevenlabs.io/v1/convai/realtime";
const decode = Schema.decodeUnknownOption(Schema.fromJsonString(VoiceRealtimeEvent));
const ProviderEvent = Schema.Struct({
  type: Schema.String,
  event_id: Schema.optional(Schema.String),
  response_id: Schema.optional(Schema.String),
  error: Schema.optional(Schema.Unknown),
  response: Schema.optional(
    Schema.Struct({
      id: Schema.optional(Schema.String),
      status: Schema.optional(Schema.String),
      metadata: Schema.optional(
        Schema.NullOr(
          Schema.Struct({
            t3: Schema.optional(Schema.String),
            t3ResultId: Schema.optional(Schema.String),
          }),
        ),
      ),
    }),
  ),
  item_id: Schema.optional(Schema.String),
  item: Schema.optional(Schema.Struct({ id: Schema.optional(Schema.String) })),
  content_index: Schema.optional(Schema.Number),
  delta: Schema.optional(Schema.String),
  transcript: Schema.optional(Schema.String),
  confirmed: Schema.optional(Schema.Boolean),
});
const isIdleTimeout = Schema.is(Schema.Struct({ code: Schema.Literal("session_idle_timeout") }));
const decodeProvider = Schema.decodeUnknownOption(Schema.fromJsonString(ProviderEvent));
type Reply = Extract<VoiceRealtimeEvent, { type: "result" }> & { readonly recovered: boolean };
const RESPONSE_IDLE_MS = 20_000;
const RESPONSE_LIMIT_MS = 90_000;
const PRE_ROLL_MAX_FRAMES = 8;
const UNCONFIRMED_REPLY = "Voice could not confirm delivery. Read the reply in its chat.";

const PROVIDER_ERROR_CODE_PATTERN = /^[a-z0-9_.-]{1,64}$/;
const RECOVERABLE_MID_SESSION_CODES = new Set([
  "response_cancel_not_active",
  "conversation_already_has_active_response",
  "item_truncate_failed",
  "invalid_audio_end_ms",
  "audio_end_ms_out_of_bounds",
]);

export interface RealtimeVoiceCloseEvent {
  readonly code?: number;
  readonly wasClean?: boolean;
}

export interface RealtimeVoiceSocket {
  readonly readyState: number;
  readonly bufferedAmount: number;
  onopen: ((event?: unknown) => void) | null;
  onmessage: ((event: { readonly data: unknown }) => void) | null;
  onerror: ((event?: unknown) => void) | null;
  onclose: ((event: RealtimeVoiceCloseEvent) => void) | null;
  send: (data: string) => void;
  close: (code?: number, reason?: string) => void;
}

export interface RealtimeLiveKitRoomConnection {
  readonly disconnect: () => void | Promise<void>;
  /** Immediately silences attached remote audio so delayed in-flight RTP stays silent after Stop/interrupt. */
  readonly fenceOutput?: () => void;
  /** Re-enables attached remote audio when a new authorized assistant response begins. */
  readonly unfenceOutput?: () => void;
  /** Mutes or unmutes the published microphone track without disconnecting the room. */
  readonly setMicMuted?: (muted: boolean) => void | Promise<void>;
}

export interface RealtimeLiveKitRoomInput {
  readonly url: string;
  readonly token: string;
  readonly inputTrack: string;
  readonly outputTrack: string;
  readonly onConnected: () => void;
  readonly onReconnecting?: () => void;
  readonly onReconnected?: () => void;
  readonly onDisconnected: () => void;
  readonly onError: (message: string) => void;
  readonly onAutoplayBlocked?: () => void;
  readonly onAudioPlaying?: () => void;
}

export interface RealtimeVoiceDiagnostic {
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

/** How one conversation ended; a supervisor uses it to decide whether to reconnect quietly. */
export interface RealtimeVoiceEnd {
  readonly cause: RealtimeVoiceEndingCause;
  readonly message?: string;
  /** The server's error category, when a control rejection carried one. */
  readonly category?: VoiceRealtimeErrorCategory;
  /** True once the conversation went live at least once. */
  readonly wasLive: boolean;
}

/** One final line of Named Talk transcript, forwarded by the server as it happens. */
export interface RealtimeNamedTranscriptEntry {
  readonly id: string;
  readonly role: "user" | "assistant";
  readonly text: string;
  readonly final: boolean;
}

/** Named Talk heartbeat: a keepalive goes out this often while the session is open. */
export const NAMED_TALK_KEEPALIVE_INTERVAL_MS = 15_000;
/** Named Talk heartbeat: no server frame for this long means the connection is dead. */
export const NAMED_TALK_KEEPALIVE_TIMEOUT_MS = 45_000;

export interface RealtimeVoiceConversationOptions {
  readonly url: string;
  readonly threadId: ThreadId;
  readonly modelSelection?: ModelSelection;
  readonly attemptId?: string;
  /** When true, fail closed unless the server provisions LiveKit transport. */
  readonly requireLiveKit?: boolean;
  /** When true, fail closed unless the server provisions a named LiveKit Talk agent (no ElevenLabs fallback). */
  readonly requireNamedAgent?: boolean;
  /** When true, fail closed on undecodable `/ws/voice-realtime` control frames. */
  readonly strictControlFrames?: boolean;
  readonly onDiagnostic?: (diagnostic: RealtimeVoiceDiagnostic) => void;
  readonly onTarget?: (threadId: ThreadId, title: string) => void;
  readonly onTransport?: (transport: "direct" | "livekit") => void;
  readonly onInputLevel?: (level: number) => void;
  readonly onBargeIn?: (event: {
    readonly reason: "speech-barge-in" | "manual-stop";
    readonly latencyMs: number;
  }) => void;
  /** Required for direct ElevenLabs PCM playback; unused in LiveKit-only mode. */
  readonly playback?: VoicePlayback;
  readonly canSend: () => boolean;
  readonly onState: (state: VoiceConversationState) => void;
  readonly onAcknowledged: () => void;
  readonly onNamedTurnSettled?: () => void;
  /** Named Talk: final transcript lines (user heard, assistant reply) as the server sends them. */
  readonly onNamedTranscript?: (entry: RealtimeNamedTranscriptEntry) => void;
  /** Named Talk: the server's resume token for this session. */
  readonly onTalkSession?: (talkSessionId: string) => void;
  /** Named Talk: the previous session this connection replaces after a drop. */
  readonly resumeTalkSessionId?: string;
  /** Called once, just before the final `ended`/`failed` state, with why it ended. */
  readonly onEnded?: (end: RealtimeVoiceEnd) => void;
  readonly newOperationId: () => string;
  readonly record: RealtimeConversationRecord;
  readonly timeline?: RealtimeVoiceTimeline;
  readonly bargeInOptions?: SpeechBargeInGateOptions;
  readonly createSocket?: (url: string, protocols?: string[]) => RealtimeVoiceSocket;
  readonly connectRoom?: (
    input: RealtimeLiveKitRoomInput,
  ) => RealtimeLiveKitRoomConnection | Promise<RealtimeLiveKitRoomConnection>;
}

function isPromiseLike<T>(value: unknown): value is PromiseLike<T> {
  return (
    typeof value === "object" &&
    value !== null &&
    "then" in value &&
    typeof (value as { then?: unknown }).then === "function"
  );
}

function sanitizeDirectProviderErrorCode(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null) return undefined;
  const rawCode =
    "code" in error && typeof (error as { code?: unknown }).code === "string"
      ? (error as { code: string }).code.trim().toLowerCase()
      : "";
  if (PROVIDER_ERROR_CODE_PATTERN.test(rawCode)) return rawCode;
  const rawType =
    "type" in error && typeof (error as { type?: unknown }).type === "string"
      ? (error as { type: string }).type.trim().toLowerCase()
      : "";
  if (PROVIDER_ERROR_CODE_PATTERN.test(rawType)) return rawType;
  return undefined;
}

function classifyDirectProviderError(
  error: unknown,
  options?: { readonly sessionCreated?: boolean },
): {
  readonly category: VoiceRealtimeErrorCategory;
  readonly providerCode?: string;
  readonly recoverable: boolean;
  readonly message: string;
} {
  const sessionCreated = options?.sessionCreated === true;
  const providerCode = sanitizeDirectProviderErrorCode(error);
  if (isIdleTimeout(error)) {
    return {
      category: "session-idle-timeout",
      ...(providerCode ? { providerCode } : {}),
      recoverable: false,
      message: mSource(
        msg("ElevenLabs ended the idle voice session. Start Realtime again in this chat."),
      ),
    };
  }
  if (typeof error === "object" && error !== null) {
    const code =
      "code" in error && typeof (error as { code?: unknown }).code === "string"
        ? (error as { code: string }).code.trim().toLowerCase()
        : "";
    const type =
      "type" in error && typeof (error as { type?: unknown }).type === "string"
        ? (error as { type: string }).type.trim().toLowerCase()
        : "";
    if (
      sessionCreated &&
      (RECOVERABLE_MID_SESSION_CODES.has(code) ||
        code.includes("cancel_not_active") ||
        code.includes("already_has_active_response") ||
        code.includes("truncate"))
    ) {
      return {
        category: "provider-rejected",
        ...(providerCode ? { providerCode } : {}),
        recoverable: true,
        message: mSource(msg("ElevenLabs ignored an out-of-date voice command.")),
      };
    }
    if (code.includes("quota") || code.includes("insufficient_quota")) {
      return {
        category: "quota-exceeded",
        ...(providerCode ? { providerCode } : {}),
        recoverable: false,
        message: mSource(
          msg(
            "ElevenLabs Realtime quota was reached. Check your ElevenLabs billing or try again later.",
          ),
        ),
      };
    }
    if (code.includes("rate_limit") || type.includes("rate_limit")) {
      return {
        category: "rate-limit",
        ...(providerCode ? { providerCode } : {}),
        recoverable: false,
        message: mSource(
          msg("ElevenLabs Realtime rate limit reached. Wait a moment and try again."),
        ),
      };
    }
    if (
      code.includes("auth") ||
      code.includes("unauthorized") ||
      code.includes("invalid_api_key")
    ) {
      return {
        category: "rejected-key",
        ...(providerCode ? { providerCode } : {}),
        recoverable: false,
        message: mSource(
          msg("ElevenLabs rejected the Realtime session key. Check Settings → Voice."),
        ),
      };
    }
    if (code.includes("audio") || code.includes("pcm") || code.includes("sample_rate")) {
      return {
        category: "invalid-audio-format",
        ...(providerCode ? { providerCode } : {}),
        recoverable: false,
        message: mSource(
          msg("ElevenLabs rejected the voice audio stream format. Start Realtime again."),
        ),
      };
    }
    if (
      code.includes("config") ||
      code.includes("voice") ||
      code.includes("model") ||
      (!sessionCreated && (code.includes("session") || type === "invalid_request_error"))
    ) {
      return {
        category: "invalid-session-config",
        ...(providerCode ? { providerCode } : {}),
        recoverable: false,
        message: mSource(
          msg("ElevenLabs rejected the Realtime session configuration. Check your voice settings."),
        ),
      };
    }
    if (type === "invalid_request_error") {
      return {
        category: "provider-rejected",
        ...(providerCode ? { providerCode } : {}),
        recoverable: false,
        message: mSource(
          msg("ElevenLabs rejected a realtime voice request. Start Realtime again."),
        ),
      };
    }
  }
  return {
    category: "unknown",
    ...(providerCode ? { providerCode } : {}),
    recoverable: false,
    message: mSource(msg("ElevenLabs rejected the realtime conversation.")),
  };
}

function providerEndDetails(
  cause: VoiceRealtimeProviderEndCause,
  category?: VoiceRealtimeErrorCategory,
  stage?: VoiceRealtimeFailureStage,
): {
  readonly endingCause: RealtimeVoiceEndingCause;
  readonly message: string;
} {
  if (category === "quota-exceeded") {
    return {
      endingCause: "provider-error",
      message: mSource(
        msg(
          "ElevenLabs Realtime quota was reached. Check your ElevenLabs billing or try again later.",
        ),
      ),
    };
  }
  if (category === "rate-limit") {
    return {
      endingCause: "provider-error",
      message: mSource(msg("ElevenLabs Realtime rate limit reached. Wait a moment and try again.")),
    };
  }
  if (category === "rejected-key") {
    return {
      endingCause: "provider-rejected",
      message: mSource(
        msg("ElevenLabs rejected the Realtime session key. Check Settings → Voice."),
      ),
    };
  }
  if (category === "invalid-session-config") {
    return {
      endingCause: "provider-rejected",
      message: mSource(
        msg("ElevenLabs rejected the Realtime session configuration. Check your voice settings."),
      ),
    };
  }
  if (category === "invalid-audio-format") {
    return {
      endingCause: "provider-error",
      message: mSource(
        msg("ElevenLabs rejected the voice audio stream format. Start Realtime again."),
      ),
    };
  }
  switch (cause) {
    case "provider-idle-timeout":
      return {
        endingCause: "provider-idle-timeout",
        message: mSource(
          msg("ElevenLabs ended the idle voice session. Start Realtime again in this chat."),
        ),
      };
    case "provider-error":
      return {
        endingCause: "provider-error",
        message:
          stage === "livekit-bridge"
            ? mSource(msg("The LiveKit voice bridge encountered an error. Start Realtime again."))
            : mSource(msg("The ElevenLabs realtime connection encountered an error.")),
      };
    case "provider-close":
      return {
        endingCause: "provider-close",
        message: mSource(msg("The ElevenLabs realtime connection closed.")),
      };
    case "invalid-event":
      return {
        endingCause: "invalid-provider-event",
        message: mSource(msg("Invalid realtime audio or event.")),
      };
    case "input-backpressure":
      return {
        endingCause: "input-backpressure",
        message: mSource(
          msg("Voice input fell behind and the conversation stopped. Start Realtime again."),
        ),
      };
    case "room-closed":
      return {
        endingCause: "room-closed",
        message: mSource(msg("The LiveKit voice room closed.")),
      };
  }
}

/**
 * Shared platform-neutral Realtime voice turn-routing engine over `/ws/voice-realtime`.
 * Spoken turns route to the bound T3 chat and replies speak back over LiveKit or direct audio.
 */
export function openRealtimeVoiceConversation(input: RealtimeVoiceConversationOptions) {
  const log = input.timeline ?? createRealtimeVoiceTimeline(undefined, input.attemptId);
  const attemptId = input.attemptId ?? log.attemptId;
  const startAttemptId = input.attemptId ?? input.timeline?.attemptId;
  log("control-connecting", "client");
  const connect: (url: string, protocols?: string[]) => RealtimeVoiceSocket =
    input.createSocket ??
    ((url, protocols) => new WebSocket(url, protocols) as unknown as RealtimeVoiceSocket);
  const control = connect(input.url);
  const bargeInGate = createSpeechBargeInGate(input.bargeInOptions);
  const preRollFrames: Array<Float32Array> = [];
  let micMuted = false;
  let transport: "direct" | "livekit" | undefined;
  let confirmedSelectedTransport: VoiceRealtimeTransport | undefined;
  let confirmedEffectiveTransport: VoiceRealtimeTransport | undefined;
  let provider: RealtimeVoiceSocket | undefined;
  let room: RealtimeLiveKitRoomConnection | undefined;
  let roomConnecting = false;
  let roomConnected = false;
  let sessionCreated = false;
  let state = INITIAL_VOICE_CONVERSATION_STATE;
  let closed = false;
  let controlOpened = false;
  let providerOpened = false;
  let responding = false;
  let interruptedBeforeBinding = false;
  let activeOutputItem: string | undefined;
  let requestedResultId: string | undefined;
  let responseIdle: ReturnType<typeof setTimeout> | undefined;
  let responseLimit: ReturnType<typeof setTimeout> | undefined;
  let targetThreadId = input.threadId;
  const threadModelSelections = new Map<ThreadId, ModelSelection>();
  if (input.modelSelection) threadModelSelections.set(input.threadId, input.modelSelection);
  const threadModelBlockedReasons = new Map<ThreadId, string>();
  const utteranceTargets = new Map<string, ThreadId>();
  const utteranceModelSelections = new Map<string, ModelSelection>();
  const utteranceBlockedReasons = new Map<string, string>();
  const captureUtteranceTarget = (itemId: string) => {
    if (utteranceTargets.has(itemId)) return;
    utteranceTargets.set(itemId, targetThreadId);
    const selection = threadModelSelections.get(targetThreadId);
    if (selection) utteranceModelSelections.set(itemId, selection);
    const blocked = threadModelBlockedReasons.get(targetThreadId);
    if (blocked) utteranceBlockedReasons.set(itemId, blocked);
  };
  const interruptedResponses = new Set<string>();
  const responseAudio = new Set<string>();
  let speakingItem: string | undefined;
  let activeResponseId: string | undefined;
  const committed = new Set<string>();
  const submitted = new Set<string>();
  const spokenHere = new Set<string>();
  const recovering = new Set<string>();
  const retiredResponses = new Set<string>();
  const transcripts = new Map<string, string>();
  const seenEvents = new Set<string>();
  const completed = new Set<string>();
  const responseResults = new Map<string, Reply>();
  let nextSpeech = 0;
  let speech:
    | { id: number; item: string | undefined; index: number; responseId?: string | undefined }
    | undefined;
  const interrupted = new Set<string>();
  const receiptRuns = new Map<string, { runId: string; threadId: ThreadId }>();
  const results = new Map<string, Reply>();
  const announced = new Set<string>();
  const hasTransport = () => provider !== undefined || room !== undefined || roomConnecting;
  const update = (patch: Partial<VoiceConversationState>) => {
    state = { ...state, ...patch };
    input.onState(state);
  };
  const sendControl = (command: VoiceRealtimeCommand) => {
    if (!closed && control.readyState === 1 && input.canSend())
      control.send(JSON.stringify(command));
  };
  const recover = (operationId: string) => {
    // Named every time: left out, the server would look in whichever chat is selected by then.
    recovering.add(operationId);
    const threadId = input.record.target(operationId) ?? input.threadId;
    log("recovery-requested", "client", { sameThread: threadId === input.threadId });
    sendControl({
      type: "recover",
      operationId,
      threadId,
    });
  };
  let namedAgent = false;
  let pendingNamedInterrupts = 0;
  let wasLive = false;
  let lastRejectionCategory: VoiceRealtimeErrorCategory | undefined;
  let lastInboundAt = Date.now();
  let keepalive: ReturnType<typeof setInterval> | undefined;
  const startKeepalive = () => {
    if (keepalive !== undefined || closed) return;
    lastInboundAt = Date.now();
    keepalive = setInterval(() => {
      if (closed) return;
      if (Date.now() - lastInboundAt > NAMED_TALK_KEEPALIVE_TIMEOUT_MS) {
        log("control-close", "transport", { opened: controlOpened });
        finish("control-close", "T3 stopped answering the realtime connection.");
        return;
      }
      sendControl({ type: "keepalive" });
    }, NAMED_TALK_KEEPALIVE_INTERVAL_MS);
  };
  const maybeGoLive = () => {
    if (closed || state.phase === "live" || !sessionCreated) return;
    if (transport === "livekit" && !roomConnected) return;
    clearTimeout(connectDeadline);
    wasLive = true;
    if (namedAgent) startKeepalive();
    update({ phase: "live" });
    if (!namedAgent) {
      for (const operationId of input.record.pending()) recover(operationId);
    }
  };
  const send = (event: object) => provider?.send(JSON.stringify(event));
  const settlePlayback = () => {
    if (transport === "livekit" || !input.playback) return;
    if (
      !speech?.responseId ||
      !retiredResponses.has(speech.responseId) ||
      !input.playback.isDrained(speech.id)
    )
      return;
    const result = responseResults.get(speech.responseId);
    if (result && completed.has(speech.responseId)) input.record.advance(result.resultId, "played");
    log("playback-drained", "client", { confirmed: completed.has(speech.responseId) });
    clearTimeout(responseLimit);
    speech = undefined;
    update({ speaking: null });
  };
  const finish = (cause: RealtimeVoiceEndingCause, message?: string) => {
    if (closed) return;
    closed = true;
    roomConnecting = false;
    log("ended", "client", {
      cause,
      ...(transport === undefined ? {} : { transport }),
    });
    clearTimeout(connectDeadline);
    clearTimeout(responseIdle);
    clearTimeout(responseLimit);
    clearInterval(keepalive);
    keepalive = undefined;
    settlePlayback();
    input.playback?.reset();
    const activeRoom = room;
    room = undefined;
    if (activeRoom) {
      try {
        void Promise.resolve(activeRoom.disconnect()).catch(() => undefined);
      } catch {
        // Ignore teardown failures after closing.
      }
    }
    provider?.close();
    control.close();
    input.onEnded?.({
      cause,
      ...(message ? { message } : {}),
      ...(cause === "control-rejected" && lastRejectionCategory
        ? { category: lastRejectionCategory }
        : {}),
      wasLive,
    });
    update({
      phase: message ? "failed" : "ended",
      error: message ? { reason: "connection", message } : null,
      speaking: null,
      userSpeaking: false,
      ...(state.reconnecting ? { reconnecting: false } : {}),
    });
  };
  const socketClosed = (role: "provider" | "control", event?: RealtimeVoiceCloseEvent) => {
    const code = event?.code;
    const wasClean = event?.wasClean;
    if (role === "provider") {
      finish("provider-close", "The ElevenLabs realtime connection closed.");
    } else {
      finish("control-close", "T3 closed the realtime conversation.");
    }
    log(role === "provider" ? "provider-close" : "control-close", "transport", {
      ...(code === undefined ? {} : { code }),
      ...(wasClean === undefined ? {} : { wasClean }),
      opened: role === "provider" ? providerOpened : controlOpened,
    });
  };
  const connectDeadline = setTimeout(
    () => finish("connect-timeout", "Realtime voice did not connect. Try again."),
    20_000,
  );
  const responseTimedOut = () => {
    if (requestedResultId) input.record.advance(requestedResultId, "manual");
    // ID-less audio cannot be attributed after a timeout on the same socket.
    finish(
      "response-timeout",
      requestedResultId || speech
        ? `${UNCONFIRMED_REPLY} Start voice again to resume other replies.`
        : "ElevenLabs did not finish speaking. Start voice again to resume.",
    );
  };
  const refreshResponseDeadline = () => {
    clearTimeout(responseIdle);
    responseIdle = setTimeout(responseTimedOut, RESPONSE_IDLE_MS);
  };
  const beginResponse = (resultId?: string) => {
    responding = true;
    interruptedBeforeBinding = false;
    requestedResultId = resultId;
    responseLimit = setTimeout(responseTimedOut, RESPONSE_LIMIT_MS);
    refreshResponseDeadline();
  };
  const interruptPlayback = (reason: "manual-stop" | "speech-barge-in", latencyMs = 0) => {
    const responseId = activeResponseId ?? speech?.responseId;
    if (activeResponseId) interruptedResponses.add(activeResponseId);
    else if (responding) interruptedBeforeBinding = true;
    if (requestedResultId) input.record.advance(requestedResultId, "manual");
    if (speech) {
      if (speech.item) interrupted.add(speech.item);
      if (speech.responseId) interruptedResponses.add(speech.responseId);
      const cut = speech.responseId ? responseResults.get(speech.responseId) : undefined;
      if (cut) input.record.advance(cut.resultId, "manual");
    }
    if (transport === "livekit") {
      room?.fenceOutput?.();
      if (namedAgent) pendingNamedInterrupts++;
      sendControl({
        type: "interrupt",
        reason,
        ...(responseId ? { responseId } : {}),
      });
    } else if (speech) {
      const audioEnd = Math.floor(input.playback?.clear(speech.id) ?? 0);
      if (speech.item) {
        send({
          type: "conversation.item.truncate",
          item_id: speech.item,
          content_index: speech.index,
          audio_end_ms: audioEnd,
        });
      } else if (activeResponseId) {
        send({ type: "response.cancel", response_id: activeResponseId });
      }
    } else if (activeResponseId) {
      send({ type: "response.cancel", response_id: activeResponseId });
    }
    if (reason === "speech-barge-in") {
      log("speech-barge-in", "client", {
        bargeInLatencyMs: latencyMs,
        ...(transport === undefined ? {} : { transport }),
      });
    }
    if (speech || responding) {
      log("playback-interrupted", "client", transport === undefined ? undefined : { transport });
      input.onBargeIn?.({ reason, latencyMs });
    }
    speech = undefined;
    if (!responding) clearTimeout(responseLimit);
    update({
      speaking: null,
      ...(reason === "speech-barge-in" ? { userSpeaking: true } : {}),
    });
  };
  /**
   * Realtime says only what it is asked to. It answers the newest text in its conversation and
   * ignores instructions or input given on a response, so the words go in as a request to read.
   */
  const say = (words: string, resultId: string) => {
    bargeInGate.reset();
    preRollFrames.length = 0;
    beginResponse(resultId);
    log("response-requested", "client", transport === undefined ? undefined : { transport });
    if (transport === "livekit") {
      // Reserve `manual` before requesting LiveKit playback so a disconnect or reload after
      // partial or unknown-offset audio never auto-replays the turn.
      input.record.advance(resultId, "manual");
      room?.unfenceOutput?.();
      sendControl({ type: "speak", resultId, text: words.slice(0, 4000) });
      return;
    }
    send({
      type: "conversation.item.create",
      item: {
        type: "message",
        role: "user",
        content: [
          {
            type: "input_text",
            // oxlint-disable-next-line t3code/no-untranslated-copy -- prompt sent to the voice provider
            text: `Read this aloud exactly, and nothing else: ${JSON.stringify(words)}`,
          },
        ],
      },
    });
    // The mark tells this response from one the provider starts by itself.
    send({
      type: "response.create",
      response: { metadata: { t3: "say", t3ResultId: resultId } },
    });
  };
  const idle = () => !responding && speech === undefined && !state.userSpeaking;
  const flushResults = () => {
    if (!idle()) return;
    const event = [...results.values()].find(({ resultId }) => !announced.has(resultId));
    if (!event) return;
    announced.add(event.resultId);
    // A run that was stopped or steered away has nothing to say; only a failure is worth hearing.
    const reply =
      event.text || (event.status === "failed" ? "The chat's run failed before it answered." : "");
    if (reply === "") {
      input.record.advance(event.resultId, "played");
      return flushResults();
    }
    say(
      event.threadId === targetThreadId ? reply : `From ${event.threadTitle}: ${reply}`,
      event.resultId,
    );
  };
  /** A turn is sent once it is both committed and transcribed, whichever the provider says last. */
  const submitUtterance = (item: string) => {
    if (closed) return;
    const text = transcripts.get(item)?.trim();
    if (!committed.has(item) || !text || submitted.has(item)) return;
    submitted.add(item);
    const threadId = utteranceTargets.get(item) ?? targetThreadId;
    const blockedReason =
      utteranceBlockedReasons.get(item) ?? threadModelBlockedReasons.get(threadId);
    if (blockedReason) {
      update({
        error: {
          reason: "connection",
          message: blockedReason,
        },
      });
      return;
    }
    const modelSelection =
      utteranceModelSelections.get(item) ?? threadModelSelections.get(threadId);
    const operationId = input.newOperationId();
    if (!input.record.remember(operationId, threadId)) {
      update({
        error: {
          reason: "connection",
          message: mSource(msg("Too many spoken turns are still waiting for an answer.")),
        },
      });
      return;
    }
    spokenHere.add(operationId);
    sendControl({
      type: "submit",
      operationId,
      threadId,
      text: text.slice(0, 4000),
      ...(modelSelection ? { modelSelection } : {}),
    });
  };
  const handleProvider = (event: typeof ProviderEvent.Type) => {
    if (closed) return;
    if (event.event_id) {
      if (seenEvents.has(event.event_id)) return;
      seenEvents.add(event.event_id);
    }
    settlePlayback();
    switch (event.type) {
      case "session.created":
        if (sessionCreated) return;
        sessionCreated = true;
        log(
          "provider-session-created",
          "provider",
          transport === undefined ? undefined : { transport },
        );
        maybeGoLive();
        return;
      case "input_audio_buffer.speech_started": {
        // When local speech-confirmed barge-in is actively monitoring mic frames during assistant
        // playback and has not confirmed intentional speech yet, ignore provider VAD noise triggers.
        const assistantSpeaking = Boolean(speech || state.speaking);
        if (assistantSpeaking && bargeInGate.hasObservedFrames() && !bargeInGate.isConfirmed()) {
          return;
        }
        speakingItem = event.item_id;
        if (event.item_id) captureUtteranceTarget(event.item_id);
        if (activeResponseId) interruptedResponses.add(activeResponseId);
        else if (responding) interruptedBeforeBinding = true;
        if (requestedResultId) input.record.advance(requestedResultId, "manual");
        update({ userSpeaking: true, speaking: null });
        if (speech) {
          if (speech.item) interrupted.add(speech.item);
          // Cutting a reply off is the user's choice, so a reconnect does not say it again.
          const cut = speech.responseId ? responseResults.get(speech.responseId) : undefined;
          if (cut) input.record.advance(cut.resultId, "manual");
          if (transport === "livekit") {
            room?.fenceOutput?.();
          } else {
            const audioEnd = Math.floor(input.playback?.clear(speech.id) ?? 0);
            if (speech.item) {
              send({
                type: "conversation.item.truncate",
                item_id: speech.item,
                content_index: speech.index,
                audio_end_ms: audioEnd,
              });
            } else if (activeResponseId) {
              send({ type: "response.cancel", response_id: activeResponseId });
            }
          }
          log("playback-interrupted", "client");
          speech = undefined;
          if (!responding) clearTimeout(responseLimit);
        }
        return;
      }
      case "input_audio_buffer.speech_stopped":
        if (speakingItem && event.item_id !== speakingItem) return;
        update({ userSpeaking: false });
        flushResults();
        return;
      case "input_audio_buffer.committed":
        if (!event.item_id || committed.has(event.item_id)) return;
        committed.add(event.item_id);
        captureUtteranceTarget(event.item_id);
        submitUtterance(event.item_id);
        if (speakingItem && event.item_id !== speakingItem) return;
        speakingItem = undefined;
        update({ userSpeaking: false });
        return;
      case "conversation.item.input_audio_transcription.failed":
        update({
          error: {
            reason: "connection",
            message: mSource(msg("ElevenLabs could not transcribe that utterance.")),
          },
        });
        return;
      case "conversation.item.input_audio_transcription.completed":
        if (event.item_id && event.transcript) {
          transcripts.set(event.item_id, event.transcript);
          submitUtterance(event.item_id);
        }
        update({ heard: event.transcript ?? "", heardFinal: true });
        return;
      case "response.audio_transcript.done":
      case "response.output_audio_transcript.done":
        return;
      case "response.created": {
        const id = event.response?.id;
        if (!id || id === activeResponseId || retiredResponses.has(id)) return;
        const metadata = event.response?.metadata;
        if (metadata?.t3 !== "say") {
          interruptedResponses.add(id);
          if (transport !== "livekit") send({ type: "response.cancel", response_id: id });
          if (idle()) {
            beginResponse();
            activeResponseId = id;
          } else retiredResponses.add(id);
          return;
        }
        if (!responding || activeResponseId || metadata.t3ResultId !== requestedResultId) return;
        activeResponseId = id;
        if (interruptedBeforeBinding) interruptedResponses.add(id);
        const result = requestedResultId ? results.get(requestedResultId) : undefined;
        if (result) responseResults.set(id, result);
        log("response-bound", "provider");
        return;
      }
      case "response.output_item.added":
        if (activeResponseId && event.response_id === activeResponseId)
          activeOutputItem ??= event.item?.id;
        return;
      case "response.done": {
        const id = event.response?.id;
        if (!id || id !== activeResponseId) return;
        const status = event.response?.status;
        log("response-done", "provider", {
          status:
            status === "completed" ||
            status === "failed" ||
            status === "cancelled" ||
            status === "incomplete"
              ? status
              : "unknown",
          audioAccepted: responseAudio.has(id),
        });
        const canDrain =
          (status === "completed" || status === undefined) &&
          responseAudio.has(id) &&
          !interruptedResponses.has(id);
        retiredResponses.add(id);
        if (canDrain) {
          // A missing status permits queued PCM to drain without recording confirmed delivery.
          if (status === "completed") completed.add(id);
          settlePlayback();
        } else {
          if (speech?.responseId === id) {
            if (transport !== "livekit") input.playback?.clear(speech.id);
            else room?.fenceOutput?.();
            speech = undefined;
          }
          if (requestedResultId) {
            input.record.advance(requestedResultId, "manual");
            if (!interruptedResponses.has(id) || !responseAudio.has(id))
              update({ error: { reason: "connection", message: UNCONFIRMED_REPLY } });
          }
        }
        clearTimeout(responseIdle);
        if (!speech) clearTimeout(responseLimit);
        responding = false;
        requestedResultId = undefined;
        activeResponseId = undefined;
        activeOutputItem = undefined;
        if (!speech) update({ speaking: null });
        flushResults();
        return;
      }
      case "response.audio_transcript.delta":
      case "response.output_audio_transcript.delta":
        if (
          !event.item_id ||
          interrupted.has(event.item_id) ||
          (event.response_id && interruptedResponses.has(event.response_id))
        )
          return;
        if (
          !activeResponseId ||
          event.response_id !== activeResponseId ||
          event.item_id !== activeOutputItem ||
          !state.speaking
        )
          return;
        update({
          speaking: { ...state.speaking, text: state.speaking.text + (event.delta ?? "") },
        });
        return;
      case "t3.audio.accepted": {
        if (transport !== "livekit") return;
        const id = activeResponseId;
        if (!id || event.response_id !== id || interruptedResponses.has(id)) return;
        const item = event.item_id ?? activeOutputItem;
        activeOutputItem = item;
        if (!speech) {
          speech = {
            id: ++nextSpeech,
            item,
            index: event.content_index ?? 0,
            responseId: id,
          };
        } else {
          speech.item ??= item;
        }
        if (!responseAudio.has(id)) {
          responseAudio.add(id);
          log("first-pcm-accepted", "client", { transport: "livekit" });
          const result = responseResults.get(id);
          if (result) input.record.advance(result.resultId, "manual");
          update({
            speaking: { text: "", priority: "reply", recovered: result?.recovered === true },
            error: null,
          });
        }
        refreshResponseDeadline();
        return;
      }
      case "t3.audio.progress":
        if (
          transport !== "livekit" ||
          !activeResponseId ||
          event.response_id !== activeResponseId ||
          interruptedResponses.has(activeResponseId)
        )
          return;
        refreshResponseDeadline();
        return;
      case "t3.playback.drained": {
        if (transport !== "livekit") return;
        const id = event.response_id;
        if (!id || speech?.responseId !== id || !retiredResponses.has(id)) return;
        // Server source drain does not prove receiver playout: keep the ledger at `manual`
        // so we never falsely mark `played` without response-scoped receiver measurement.
        log("playback-drained", "client", { confirmed: false, transport: "livekit" });
        clearTimeout(responseLimit);
        speech = undefined;
        update({ speaking: null });
        flushResults();
        return;
      }
      case "response.audio.delta":
      case "response.output_audio.delta": {
        if (transport === "livekit" || !input.playback) return;
        const id = activeResponseId;
        if (
          !id ||
          (event.response_id
            ? event.response_id !== id
            : !event.item_id || event.item_id !== activeOutputItem) ||
          interruptedResponses.has(id) ||
          !event.delta ||
          (event.item_id !== undefined && interrupted.has(event.item_id))
        )
          return;
        const pcm = Base64.decode(event.delta);
        if (pcm._tag !== "Success" || pcm.success.byteLength < 2) return;
        if (speech?.item && event.item_id && speech.item !== event.item_id) return;
        const item = event.item_id ?? activeOutputItem;
        activeOutputItem = item;
        if (!speech)
          speech = {
            id: ++nextSpeech,
            item,
            index: event.content_index ?? 0,
            responseId: id,
          };
        else speech.item ??= item;
        if (!responseAudio.has(id)) {
          responseAudio.add(id);
          log("first-pcm-accepted", "client");
          const result = responseResults.get(id);
          // Persist before enqueue: a reload can happen after some PCM has reached the speakers.
          if (result) input.record.advance(result.resultId, "manual");
          update({
            speaking: { text: "", priority: "reply", recovered: result?.recovered === true },
            error: null,
          });
        }
        try {
          input.playback.enqueue(speech.id, pcm.success);
        } catch (error) {
          log("playback-error", "client");
          throw error;
        }
        refreshResponseDeadline();
        return;
      }
      case "error": {
        if (event.response_id && event.response_id !== activeResponseId) return;
        const classified = classifyDirectProviderError(event.error, { sessionCreated });
        if (classified.recoverable) {
          log("provider-warning", "provider", {
            phase: state.phase,
            category: classified.category,
            ...(classified.providerCode ? { providerCode: classified.providerCode } : {}),
            failureStage: "provider-ws",
          });
          return;
        }
        const idleExpired = classified.category === "session-idle-timeout";
        input.onDiagnostic?.({
          attemptId,
          stage: "provider-ws",
          category: classified.category,
          ...(classified.providerCode ? { providerCode: classified.providerCode } : {}),
          ...(confirmedSelectedTransport ? { selectedTransport: confirmedSelectedTransport } : {}),
          ...(confirmedEffectiveTransport
            ? { effectiveTransport: confirmedEffectiveTransport, routeConfirmed: true }
            : {}),
        });
        log("provider-rejection", "provider", {
          phase: state.phase,
          pending: requestedResultId ? "reply" : responding ? "other-response" : "none",
          responseScoped: event.response_id !== undefined,
          responseBound: activeResponseId !== undefined,
          audioAccepted: activeResponseId !== undefined && responseAudio.has(activeResponseId),
          reason: idleExpired ? "session_idle_timeout" : "unknown",
          category: classified.category,
          ...(classified.providerCode ? { providerCode: classified.providerCode } : {}),
          failureStage: "provider-ws",
        });
        if (idleExpired) {
          finish("provider-idle-timeout", classified.message);
        } else {
          finish("provider-rejected", classified.message);
        }
      }
    }
  };

  control.onopen = () => {
    controlOpened = true;
    log("control-open", "transport");
    if (!input.canSend())
      return finish("consent-revoked", "Voice conversation consent was turned off.");
    sendControl({
      type: "start",
      threadId: input.threadId,
      ...(input.requireLiveKit || input.requireNamedAgent
        ? { requiredTransport: "livekit" as const }
        : {}),
      ...(input.requireNamedAgent ? { requireNamedAgent: true } : {}),
      ...(startAttemptId ? { attemptId: startAttemptId } : {}),
      ...(input.modelSelection ? { modelSelection: input.modelSelection } : {}),
      ...(input.resumeTalkSessionId ? { resumeTalkSessionId: input.resumeTalkSessionId } : {}),
    });
  };
  control.onmessage = ({ data }) => {
    if (closed || !input.canSend()) return finish("consent-revoked");
    lastInboundAt = Date.now();
    const decoded = decode(data);
    if (decoded._tag !== "Some") {
      if (input.strictControlFrames) {
        finish("control-rejected", "The voice conversation sent an unrecognized control frame.");
      }
      return;
    }
    const event = decoded.value;
    if (event.type === "ready") {
      if (input.requireNamedAgent) {
        return finish(
          "control-rejected",
          "Named LiveKit Talk (Gemini Live) is required; fallback to ElevenLabs, Chirp, or fixtures is disabled.",
        );
      }
      if (input.requireLiveKit) {
        return finish("control-rejected", "Realtime voice requires LiveKit transport.");
      }
      if (hasTransport() || event.threadId !== input.threadId)
        return finish("control-rejected", "The voice thread changed.");
      if (
        startAttemptId !== undefined &&
        event.attemptId !== undefined &&
        event.attemptId !== startAttemptId
      )
        return finish("control-rejected", "The voice session answered for a different attempt.");
      if (!input.playback)
        return finish(
          "provider-construction",
          "Voice playback is unavailable for direct ElevenLabs realtime.",
        );
      transport = "direct";
      input.onTransport?.("direct");
      if (event.selectedTransport) confirmedSelectedTransport = event.selectedTransport;
      if (event.effectiveTransport) {
        confirmedEffectiveTransport = event.effectiveTransport;
        input.onDiagnostic?.({
          attemptId: event.attemptId ?? attemptId,
          ...(event.selectedTransport ? { selectedTransport: event.selectedTransport } : {}),
          effectiveTransport: event.effectiveTransport,
          routeConfirmed: true,
        });
      }
      log("control-ready", "t3", {
        transport: "direct",
        ...(event.selectedTransport ? { selectedTransport: event.selectedTransport } : {}),
        ...(event.effectiveTransport ? { effectiveTransport: event.effectiveTransport } : {}),
        ...(event.attemptId && event.attemptId !== attemptId
          ? { serverAttemptId: event.attemptId }
          : {}),
      });
      log("provider-connecting", "client");
      try {
        provider = connect(PROVIDER_URL, ["realtime", `openai-insecure-api-key.${event.value}`]);
      } catch {
        finish("provider-construction", "The browser could not connect to ElevenLabs Realtime.");
        return;
      }
      provider.onopen = () => {
        providerOpened = true;
        log("provider-open", "transport");
      };
      provider.onmessage = ({ data: message }) => {
        if (closed || !input.canSend()) return finish("consent-revoked");
        const decodedMessage = decodeProvider(message);
        if (decodedMessage._tag !== "Some") return;
        try {
          handleProvider(decodedMessage.value);
        } catch {
          finish("invalid-provider-event", "Invalid realtime audio or event.");
        }
      };
      provider.onerror = () =>
        finish(
          "provider-error",
          providerOpened
            ? "The ElevenLabs realtime connection encountered an error."
            : "ElevenLabs could not open the realtime conversation.",
        );
      provider.onclose = (closeEvent) => socketClosed("provider", closeEvent);
      return;
    }
    if (event.type === "room-ready") {
      if (hasTransport() || event.threadId !== input.threadId)
        return finish("control-rejected", "The voice thread changed.");
      if (
        startAttemptId !== undefined &&
        event.attemptId !== undefined &&
        event.attemptId !== startAttemptId
      )
        return finish("control-rejected", "The voice session answered for a different attempt.");
      if (
        (input.requireLiveKit || input.requireNamedAgent) &&
        event.effectiveTransport !== undefined &&
        event.effectiveTransport !== "livekit"
      ) {
        return finish("control-rejected", "Realtime voice requires LiveKit transport.");
      }
      if (
        input.requireNamedAgent &&
        (event.namedAgent !== true || event.namedSpeechMode !== "gemini-live")
      ) {
        return finish(
          "control-rejected",
          "Named LiveKit Talk (Gemini Live) is required; fallback to ElevenLabs, Chirp, or fixtures is disabled.",
        );
      }
      namedAgent = event.namedAgent === true;
      if (namedAgent && event.talkSessionId) input.onTalkSession?.(event.talkSessionId);
      transport = "livekit";
      input.onTransport?.("livekit");
      if (event.selectedTransport) confirmedSelectedTransport = event.selectedTransport;
      if (event.effectiveTransport) {
        confirmedEffectiveTransport = event.effectiveTransport;
        input.onDiagnostic?.({
          attemptId: event.attemptId ?? attemptId,
          ...(event.selectedTransport ? { selectedTransport: event.selectedTransport } : {}),
          effectiveTransport: event.effectiveTransport,
          routeConfirmed: true,
          ...(namedAgent ? { namedAgent: true } : {}),
          ...(event.namedSpeechMode ? { namedSpeechMode: event.namedSpeechMode } : {}),
        });
      }
      log("room-ready", "t3", {
        transport: "livekit",
        ...(event.selectedTransport ? { selectedTransport: event.selectedTransport } : {}),
        ...(event.effectiveTransport ? { effectiveTransport: event.effectiveTransport } : {}),
        ...(event.attemptId && event.attemptId !== attemptId
          ? { serverAttemptId: event.attemptId }
          : {}),
      });
      if (!input.connectRoom) {
        return finish("room-error", "LiveKit voice room connector is unavailable.");
      }
      log("room-connecting", "client", { transport: "livekit" });
      roomConnecting = true;
      const roomInput: RealtimeLiveKitRoomInput = {
        url: event.url,
        token: event.token,
        inputTrack: event.inputTrack,
        outputTrack: event.outputTrack,
        onConnected: () => {
          if (closed) return;
          roomConnected = true;
          if (micMuted) {
            void Promise.resolve(room?.setMicMuted?.(true)).catch(() => undefined);
          }
          log("room-connected", "transport", { transport: "livekit" });
          maybeGoLive();
        },
        onReconnecting: () => {
          if (closed) return;
          if (namedAgent) {
            room?.fenceOutput?.();
            finish("room-closed", "Named Talk disconnected. Start a new Talk session.");
            return;
          }
          log("room-reconnecting", "transport", { transport: "livekit" });
          update({ reconnecting: true });
        },
        onReconnected: () => {
          if (closed) return;
          log("room-reconnected", "transport", { transport: "livekit" });
          update({ reconnecting: false });
        },
        onDisconnected: () => {
          log("room-closed", "transport", { transport: "livekit" });
          finish("room-closed", "The LiveKit voice room closed.");
        },
        onError: (message) => {
          finish("room-error", message);
        },
        onAudioPlaying: () => {
          if (closed || !namedAgent || pendingNamedInterrupts) return;
          input.onDiagnostic?.({
            attemptId: event.attemptId ?? attemptId,
            selectedTransport: "livekit",
            effectiveTransport: "livekit",
            routeConfirmed: true,
            namedAgent: true,
            ...(event.namedSpeechMode ? { namedSpeechMode: event.namedSpeechMode } : {}),
            browserAudioPlaying: true,
          });
        },
        onAutoplayBlocked: () => {
          log("autoplay-blocked", "client", { transport: "livekit", failureStage: "playback" });
          update({
            error: {
              reason: "connection",
              message: mSource(
                msg(
                  "Browser blocked voice audio playback. Click the page or audio controls to allow sound.",
                ),
              ),
            },
          });
        },
      };
      try {
        const connection = input.connectRoom(roomInput);
        if (isPromiseLike<RealtimeLiveKitRoomConnection>(connection)) {
          void Promise.resolve(connection).then(
            (connectedRoom) => {
              roomConnecting = false;
              if (closed) {
                void Promise.resolve(connectedRoom.disconnect()).catch(() => undefined);
                return;
              }
              room = connectedRoom;
              if (micMuted) {
                void Promise.resolve(room.setMicMuted?.(true)).catch(() => undefined);
              }
            },
            (error: unknown) => {
              roomConnecting = false;
              if (closed) return;
              const message =
                error instanceof Error && error.message.trim().length > 0
                  ? error.message
                  : "Could not connect to the LiveKit voice room.";
              finish("room-error", message);
            },
          );
        } else {
          roomConnecting = false;
          if (closed) {
            void Promise.resolve(connection.disconnect()).catch(() => undefined);
            return;
          }
          room = connection;
          if (micMuted) {
            void Promise.resolve(room.setMicMuted?.(true)).catch(() => undefined);
          }
        }
      } catch {
        roomConnecting = false;
        finish("room-error", "Could not connect to the LiveKit voice room.");
      }
      return;
    }
    if (event.type === "provider-event") {
      if (event.event.type === "t3.keepalive") return;
      const namedTranscript = /^t3\.named-transcript\.(user|assistant)$/.exec(event.event.type);
      if (namedTranscript) {
        const text = event.event.transcript?.trim() ?? "";
        const role = namedTranscript[1] as "user" | "assistant";
        if (namedAgent && text) {
          input.onNamedTranscript?.({
            id: `${role}:${event.event.item_id ?? input.newOperationId()}`,
            role,
            text,
            final: event.event.confirmed !== false,
          });
        }
        return;
      }
      if (namedAgent && event.event.type !== "session.created") {
        if (event.event.type === "t3.named-handoff") return finish("local-stop");
        if (event.event.type === "t3.named-interrupted") {
          pendingNamedInterrupts = Math.max(0, pendingNamedInterrupts - 1);
          input.onNamedTurnSettled?.();
        }
        if (
          (event.event.type === "t3.named-run" || event.event.type === "t3.named-ack") &&
          pendingNamedInterrupts === 0
        ) {
          room?.unfenceOutput?.();
          if (event.event.type === "t3.named-ack") {
            input.onAcknowledged?.();
          } else {
            input.onNamedTurnSettled?.();
          }
        }
        return;
      }
      if (transport !== "livekit") return;
      try {
        handleProvider(event.event);
      } catch {
        finish("invalid-provider-event", "Invalid realtime audio or event.");
      }
      return;
    }
    if (event.type === "provider-end") {
      if (transport !== "livekit") return;
      const details = providerEndDetails(event.cause, event.category, event.stage);
      const effectiveTransport = event.effectiveTransport ?? confirmedEffectiveTransport;
      const selectedTransport = event.selectedTransport ?? confirmedSelectedTransport;
      input.onDiagnostic?.({
        attemptId: event.attemptId ?? attemptId,
        ...(event.stage ? { stage: event.stage } : {}),
        ...(event.category ? { category: event.category } : {}),
        ...(event.providerCode ? { providerCode: event.providerCode } : {}),
        ...(selectedTransport ? { selectedTransport } : {}),
        ...(effectiveTransport ? { effectiveTransport, routeConfirmed: true } : {}),
      });
      log("provider-rejection", "provider", {
        transport: "livekit",
        ...(event.category ? { category: event.category } : {}),
        ...(event.providerCode ? { providerCode: event.providerCode } : {}),
        ...(event.stage ? { failureStage: event.stage } : {}),
        ...(selectedTransport ? { selectedTransport } : {}),
        ...(effectiveTransport ? { effectiveTransport } : {}),
        ...(event.attemptId && event.attemptId !== attemptId
          ? { serverAttemptId: event.attemptId }
          : {}),
      });
      finish(details.endingCause, details.message);
      return;
    }
    if (event.type === "target") {
      targetThreadId = event.threadId;
      input.onTarget?.(event.threadId, event.title);
      return;
    }
    if (event.type === "error" && event.operationId === undefined) {
      lastRejectionCategory = event.category;
      input.onDiagnostic?.({
        attemptId: event.attemptId ?? attemptId,
        ...(event.stage ? { stage: event.stage } : {}),
        ...(event.category ? { category: event.category } : {}),
        ...(event.providerCode ? { providerCode: event.providerCode } : {}),
        ...(event.selectedTransport ? { selectedTransport: event.selectedTransport } : {}),
        ...(event.effectiveTransport ? { effectiveTransport: event.effectiveTransport } : {}),
        ...(confirmedEffectiveTransport ? { routeConfirmed: true } : {}),
      });
      log("control-rejection", "t3", {
        phase: state.phase,
        ...(event.stage ? { failureStage: event.stage } : {}),
        ...(event.category ? { category: event.category } : {}),
        ...(event.providerCode ? { providerCode: event.providerCode } : {}),
        ...(event.selectedTransport ? { selectedTransport: event.selectedTransport } : {}),
        ...(event.effectiveTransport ? { effectiveTransport: event.effectiveTransport } : {}),
        ...(event.attemptId && event.attemptId !== attemptId
          ? { serverAttemptId: event.attemptId }
          : {}),
      });
      if (!hasTransport()) return finish("control-rejected", event.message);
      update({ error: { reason: "connection", message: event.message } });
      return;
    }
    if (event.type === "receipt") {
      const existing = receiptRuns.get(event.operationId);
      const threadId = input.record.target(event.operationId) ?? input.threadId;
      // A second receipt names the run the turn's message was moved to; its reply comes from there.
      if (event.threadId && event.threadId !== threadId) return;
      receiptRuns.set(event.operationId, { runId: event.runId, threadId });
      input.record.reachable(event.operationId);
      if (recovering.has(event.operationId))
        log("recovery-receipt", "t3", { sameThread: threadId === input.threadId });
      if (existing === undefined && spokenHere.has(event.operationId)) input.onAcknowledged();
      return;
    }
    if (event.type === "result") {
      if (
        receiptRuns.get(event.operationId)?.threadId !== event.threadId ||
        receiptRuns.get(event.operationId)?.runId !== event.sourceRunId
      )
        return;
      // Turns steered into one run share its reply. Each is tied to it, so the reply is said
      // once and none of them is left waiting to be recovered and said again.
      const settled = input.record.settledPhase(event.resultId);
      input.record.result(event.operationId, event.resultId, settled ?? "queued");
      if (settled || announced.has(event.resultId)) return;
      const recovered = recovering.has(event.operationId);
      log("reply-received", "t3", { recovered });
      results.set(event.resultId, { ...event, recovered });
      flushResults();
      return;
    }
    if (event.type !== "error" || event.operationId === undefined) return;
    if (event.reason === "operation-not-found") input.record.forget(event.operationId);
    // Only a turn refused as it was spoken never reached the chat. A recovered one did, so a
    // failed read of it must not lose its reply.
    else if (spokenHere.has(event.operationId) && !receiptRuns.has(event.operationId))
      input.record.forgetUnsubmitted(event.operationId);
    else if (!spokenHere.has(event.operationId)) input.record.park(event.operationId);
    // A listening sound is dropped quietly, and a turn in an archived chat waits for the chat
    // to return; anything else means the chat never got the turn.
    if (
      event.reason !== "not-a-turn" &&
      event.reason !== "operation-not-found" &&
      event.reason !== "chat-archived"
    )
      update({ error: { reason: "connection", message: event.message } });
  };
  control.onclose = (closeEvent) => socketClosed("control", closeEvent);
  control.onerror = () =>
    finish(
      "control-error",
      controlOpened
        ? "The T3 realtime connection encountered an error."
        : "T3 could not open the realtime conversation.",
    );

  const sendDirectPcm = (samples: Float32Array) => {
    if (provider?.readyState !== 1 || provider.bufferedAmount > 96_000) return;
    const pcm = new Uint8Array(samples.length * 2);
    const view = new DataView(pcm.buffer);
    for (let index = 0; index < samples.length; index++) {
      const sample = Math.max(-1, Math.min(1, samples[index]!));
      view.setInt16(index * 2, Math.round(sample * (sample < 0 ? 32768 : 32767)), true);
    }
    send({ type: "input_audio_buffer.append", audio: Base64.encode(pcm) });
  };

  return {
    selectThread(threadId: ThreadId, modelSelection?: ModelSelection) {
      if (modelSelection) {
        threadModelSelections.set(threadId, modelSelection);
        threadModelBlockedReasons.delete(threadId);
      }
      sendControl({ type: "select", threadId });
    },
    setThreadModelSelection(
      threadId: ThreadId,
      next: {
        readonly modelSelection?: ModelSelection | undefined;
        readonly blockedReason?: string | undefined;
      },
    ) {
      const previous = threadModelSelections.get(threadId);
      if (
        namedAgent &&
        threadId === targetThreadId &&
        (next.blockedReason ||
          (next.modelSelection && previous && !modelSelectionsEqual(next.modelSelection, previous)))
      ) {
        finish("control-rejected", "Start a new Talk session after changing this chat’s model.");
        return;
      }
      if (next.blockedReason) {
        threadModelBlockedReasons.set(threadId, next.blockedReason);
        return;
      }
      threadModelBlockedReasons.delete(threadId);
      if (next.modelSelection) {
        threadModelSelections.set(threadId, next.modelSelection);
      }
    },
    setMicMuted(muted: boolean) {
      micMuted = muted;
      void Promise.resolve(room?.setMicMuted?.(muted)).catch(() => undefined);
      if (muted) {
        input.onInputLevel?.(0);
      }
    },
    setGeminiVoice(voice: GeminiLiveVoiceSetting) {
      if (closed || transport !== "livekit" || !namedAgent) return;
      sendControl({ type: "set-voice", voice });
    },
    interrupt(reason: "manual-stop" | "speech-barge-in" = "manual-stop") {
      if (closed) return;
      interruptPlayback(reason, 0);
    },
    feed(samples: Float32Array, playbackRef?: Float32Array) {
      if (closed) return;
      settlePlayback();
      if (!input.canSend())
        return finish("consent-revoked", "Voice conversation consent was turned off.");
      if (micMuted) return;

      // Report normalized input RMS for reactive orb UI.
      if (input.onInputLevel && samples.length > 0) {
        let sumSq = 0;
        for (let i = 0; i < samples.length; i++) sumSq += samples[i]! * samples[i]!;
        input.onInputLevel(Math.min(1, Math.sqrt(sumSq / samples.length) * 4));
      }

      const assistantSpeaking = Boolean(speech || state.speaking);
      if (assistantSpeaking) {
        const decision = bargeInGate.process(samples, playbackRef);
        if (decision.triggered) {
          interruptPlayback("speech-barge-in", decision.onsetToTriggerMs ?? 0);
          if (transport !== "livekit") {
            for (const buffered of preRollFrames) sendDirectPcm(buffered);
            preRollFrames.length = 0;
            sendDirectPcm(samples);
          }
          return;
        }
        // Hold unconfirmed noise/taps/echo out of direct upstream during playback; keep a short
        // pre-roll so genuine speech onset is preserved intact once confirmed.
        if (transport !== "livekit") {
          preRollFrames.push(samples.slice());
          if (preRollFrames.length > PRE_ROLL_MAX_FRAMES) preRollFrames.shift();
        }
        return;
      }

      if (bargeInGate.hasObservedFrames()) {
        bargeInGate.reset();
        preRollFrames.length = 0;
      }
      if (transport === "livekit") return;
      if (provider?.readyState !== 1 || provider.bufferedAmount > 96_000) return;
      flushResults();
      sendDirectPcm(samples);
    },
    stop: () => {
      if (!closed) {
        if (transport === "livekit") {
          room?.fenceOutput?.();
          if (speech || responding) {
            sendControl({
              type: "interrupt",
              reason: "manual-stop",
              ...((activeResponseId ?? speech?.responseId)
                ? { responseId: activeResponseId ?? speech?.responseId }
                : {}),
            });
          }
        } else if (speech) {
          interruptPlayback("manual-stop", 0);
        }
        sendControl({ type: "stop" });
      }
      finish("local-stop");
    },
  };
}

export type RealtimeVoiceConversation = ReturnType<typeof openRealtimeVoiceConversation>;
