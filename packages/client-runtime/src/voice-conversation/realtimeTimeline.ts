// oxlint-disable effecttsgo/global-console, effecttsgo/global-date, effecttsgo/global-random -- realtime voice diagnostics emit structured timeline events with a runtime-safe attempt id fallback.

export type RealtimeVoiceEndingCause =
  | "startup-error"
  | "local-stop"
  | "consent-revoked"
  | "connect-timeout"
  | "response-timeout"
  | "control-rejected"
  | "control-close"
  | "control-error"
  | "provider-construction"
  | "provider-close"
  | "provider-error"
  | "provider-idle-timeout"
  | "provider-rejected"
  | "invalid-provider-event"
  | "input-backpressure"
  | "room-error"
  | "room-closed";

export type RealtimeVoiceStage =
  | "attempt"
  | "audio-context-running"
  | "ticket-requested"
  | "ticket-ready"
  | "startup-error"
  | "control-connecting"
  | "control-open"
  | "control-ready"
  | "control-rejection"
  | "room-ready"
  | "room-connecting"
  | "room-connected"
  | "room-reconnecting"
  | "room-reconnected"
  | "room-closed"
  | "provider-connecting"
  | "provider-open"
  | "provider-session-created"
  | "provider-warning"
  | "provider-rejection"
  | "provider-close"
  | "control-close"
  | "reply-received"
  | "response-requested"
  | "response-bound"
  | "response-done"
  | "first-pcm-accepted"
  | "playback-scheduled"
  | "playback-clock-reached-start"
  | "playback-drained"
  | "playback-interrupted"
  | "playback-error"
  | "speech-barge-in"
  | "autoplay-blocked"
  | "acknowledged"
  | "recovery-requested"
  | "recovery-receipt"
  | "ended";

export type RealtimeVoiceStartupOperation =
  | "thread"
  | "audio-context"
  | "microphone"
  | "worklet"
  | "ticket"
  | "control";

export type RealtimeVoiceTimelineDetails = {
  cause?: RealtimeVoiceEndingCause;
  transport?: "direct" | "livekit";
  selectedTransport?: "direct-elevenlabs" | "livekit";
  effectiveTransport?: "direct-elevenlabs" | "livekit";
  serverAttemptId?: string;
  reason?: "session_idle_timeout" | "unknown";
  category?: string;
  providerCode?: string;
  failureStage?: string;
  bargeInLatencyMs?: number;
  phase?: "connecting" | "live" | "ended" | "failed";
  pending?: "reply" | "other-response" | "none";
  responseScoped?: boolean;
  responseBound?: boolean;
  audioAccepted?: boolean;
  code?: number;
  wasClean?: boolean;
  opened?: boolean;
  recovered?: boolean;
  sameThread?: boolean;
  confirmed?: boolean;
  mode?: "sound" | "visual" | "off";
  status?: "completed" | "failed" | "cancelled" | "incomplete" | "unknown";
  operation?: RealtimeVoiceStartupOperation;
};

export interface RealtimeVoiceTimeline {
  (
    stage: RealtimeVoiceStage,
    evidence: "client" | "transport" | "provider" | "t3",
    details?: RealtimeVoiceTimelineDetails,
  ): void;
  readonly attemptId: string;
}

export interface CreateRealtimeVoiceTimelineOptions {
  readonly log?: (entry: Record<string, unknown>) => void;
}

function defaultNow(): number {
  return typeof performance !== "undefined" && typeof performance.now === "function"
    ? performance.now()
    : Date.now();
}

function createAttemptId(): string {
  const cryptoObj = globalThis.crypto;
  if (cryptoObj && typeof cryptoObj.getRandomValues === "function") {
    return Array.from(cryptoObj.getRandomValues(new Uint8Array(8)), (byte) =>
      byte.toString(16).padStart(2, "0"),
    ).join("");
  }
  let id = "";
  while (id.length < 16) {
    id += Math.floor(Math.random() * 0x10000)
      .toString(16)
      .padStart(4, "0");
  }
  return id.slice(0, 16);
}

export function createRealtimeVoiceTimeline(
  now: () => number = defaultNow,
  existingAttemptId?: string,
  options?: CreateRealtimeVoiceTimelineOptions,
): RealtimeVoiceTimeline {
  const attemptId = existingAttemptId ?? createAttemptId();
  const emit =
    options?.log ?? ((entry: Record<string, unknown>) => console.info("[T3 Voice]", entry));
  const started = now();
  const observed = new Set<string>();
  const record = (
    stage: RealtimeVoiceStage,
    evidence: "client" | "transport" | "provider" | "t3",
    details?: RealtimeVoiceTimelineDetails,
  ) => {
    const outcome =
      details?.status ??
      details?.sameThread ??
      details?.recovered ??
      details?.confirmed ??
      (stage === "control-rejection"
        ? `${details?.failureStage ?? ""}:${details?.category ?? ""}`
        : undefined);
    const key = outcome === undefined ? stage : `${stage}:${outcome}`;
    if (observed.has(key)) return;
    observed.add(key);
    emit({
      attempt: attemptId,
      elapsedMs: Math.max(0, Math.round(now() - started)),
      stage,
      evidence,
      ...details,
    });
  };
  return Object.assign(record, { attemptId });
}
