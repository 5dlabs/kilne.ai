// Plain Node livekit-agent worker, not an Effect runtime.
export type DiagnosticStage =
  | "worker_starting"
  | "worker_registered"
  | "worker_reconnecting"
  | "worker_closing"
  | "worker_closed"
  | "job_received"
  | "job_rejected"
  | "job_accepted"
  | "room_connected"
  | "session_started"
  | "t3_auth_started"
  | "t3_auth_succeeded"
  | "t3_auth_failed"
  | "t3_thread_authorized"
  | "t3_thread_rejected"
  | "t3_turn_submitted"
  | "t3_run_created"
  | "t3_delta_received"
  | "t3_run_updated"
  | "t3_run_completed"
  | "t3_run_cancel_requested"
  | "t3_run_cancel_dispatched"
  | "t3_run_cancel_ignored"
  | "stt_transcript_final"
  | "user_turn_assembled"
  | "agent_speech_deferred"
  | "tts_synthesis_started"
  | "tts_first_audio_frame"
  | "tts_synthesis_completed"
  | "tts_interrupted"
  | "audio_producer_started"
  | "audio_producer_first_frame"
  | "audio_producer_completed"
  | "audio_producer_interrupted"
  | "barge_in_detected"
  | "media_audio_published"
  | "media_audio_received"
  | "interruption_requested"
  | "interruption_completed"
  | "session_closing"
  | "session_closed"
  | "room_closed"
  | "diagnostics_truncated"
  | "voice_route_decided"
  | "voice_router_model"
  | "error";

export interface DiagnosticEvent {
  readonly tsMs: number;
  readonly monotonicMs: number;
  readonly correlationId: string;
  readonly stage: DiagnosticStage;
  readonly workerId?: string | undefined;
  readonly roomName?: string | undefined;
  readonly threadId?: string | undefined;
  readonly messageId?: string | undefined;
  readonly runId?: string | undefined;
  readonly details?: Record<string, unknown> | undefined;
}

const REDACTED = "[REDACTED]";

const registeredSecrets = new Set<string>();

export function registerRedactedSecret(secret: string | null | undefined): void {
  const trimmed = secret?.trim();
  if (!trimmed || trimmed.length < 6) return;
  registeredSecrets.add(trimmed);
}

export function clearRegisteredSecretsForTests(): void {
  registeredSecrets.clear();
}

const SECRET_KEY_PATTERN =
  /(?:token|secret|password|passwd|apikey|api_key|authorization|authheader|wsticket|ws_ticket|credential|cookie|privatekey|private_key)/i;

const SECRET_VALUE_PATTERNS: ReadonlyArray<{
  readonly pattern: RegExp;
  readonly replace: string;
}> = [
  {
    pattern: /(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi,
    replace: `$1${REDACTED}`,
  },
  {
    pattern: /([?&](?:wsTicket|token|apiKey|api_key|secret|access_token)=)[^&\s"']+/gi,
    replace: `$1${REDACTED}`,
  },
  {
    pattern: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g,
    replace: REDACTED,
  },
  {
    pattern: /\bsk_[A-Za-z0-9_-]{12,}\b/g,
    replace: REDACTED,
  },
  {
    pattern: /\bAPI[A-Za-z0-9]{10,}\b/g,
    replace: REDACTED,
  },
  {
    pattern: /\b(xi-api-key\s*[:=]\s*)[^\s,;]+/gi,
    replace: `$1${REDACTED}`,
  },
  {
    pattern: /\bAIza[\w-]{20,}\b/g,
    replace: REDACTED,
  },
  {
    pattern: /\bAQ\.[\w.-]{20,}\b/g,
    replace: REDACTED,
  },
];

export function redactSecretText(input: string): string {
  let output = input;
  for (const secret of registeredSecrets) {
    if (output.includes(secret)) {
      output = output.split(secret).join(REDACTED);
    }
  }
  for (const entry of SECRET_VALUE_PATTERNS) {
    output = output.replace(entry.pattern, entry.replace);
  }
  return output;
}

export function redactDiagnosticValue(value: unknown, depth = 0): unknown {
  if (depth > 8) return "[TRUNCATED]";
  if (value === null || value === undefined) return value;
  if (typeof value === "string") return redactSecretText(value);
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (value instanceof Error) {
    return {
      name: value.name,
      message: redactSecretText(value.message),
    };
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactDiagnosticValue(item, depth + 1));
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
      if (SECRET_KEY_PATTERN.test(key)) {
        out[key] = REDACTED;
      } else {
        out[key] = redactDiagnosticValue(raw, depth + 1);
      }
    }
    return out;
  }
  return redactSecretText(String(value));
}

export interface DiagnosticTraceOptions {
  readonly correlationId: string;
  readonly workerId?: string | undefined;
  readonly roomName?: string | undefined;
  readonly threadId?: string | undefined;
  readonly sink?: ((event: DiagnosticEvent) => void) | undefined;
  readonly writeToStdout?: boolean | undefined;
  readonly maxEvents?: number | undefined;
}

const DEFAULT_MAX_DIAGNOSTIC_EVENTS = 512;

export class DiagnosticTrace {
  readonly correlationId: string;
  private workerId: string | undefined;
  private roomName: string | undefined;
  private threadId: string | undefined;
  private readonly sink: ((event: DiagnosticEvent) => void) | undefined;
  private readonly writeToStdout: boolean;
  private readonly maxEvents: number;
  private readonly startedAtMonotonicMs: number;
  private readonly events: DiagnosticEvent[] = [];
  private truncatedNoticeEmitted = false;

  constructor(options: DiagnosticTraceOptions) {
    this.correlationId = options.correlationId;
    this.workerId = options.workerId;
    this.roomName = options.roomName;
    this.threadId = options.threadId;
    this.sink = options.sink;
    this.writeToStdout = options.writeToStdout ?? false;
    this.maxEvents = Math.max(1, options.maxEvents ?? DEFAULT_MAX_DIAGNOSTIC_EVENTS);
    this.startedAtMonotonicMs = performance.now();
  }

  private monotonicElapsedMs(): number {
    return Math.max(0, Math.round(performance.now() - this.startedAtMonotonicMs));
  }

  setContext(patch: {
    readonly workerId?: string | undefined;
    readonly roomName?: string | undefined;
    readonly threadId?: string | undefined;
  }): void {
    if (patch.workerId !== undefined) this.workerId = patch.workerId;
    if (patch.roomName !== undefined) this.roomName = patch.roomName;
    if (patch.threadId !== undefined) this.threadId = patch.threadId;
  }

  record(
    stage: DiagnosticStage,
    fields?: {
      readonly workerId?: string | undefined;
      readonly roomName?: string | undefined;
      readonly threadId?: string | undefined;
      readonly messageId?: string | undefined;
      readonly runId?: string | undefined;
      readonly details?: Record<string, unknown> | undefined;
    },
  ): DiagnosticEvent {
    const monotonicMs = this.monotonicElapsedMs();
    if (this.events.length >= this.maxEvents) {
      if (!this.truncatedNoticeEmitted) {
        this.truncatedNoticeEmitted = true;
        const notice: DiagnosticEvent = {
          tsMs: Date.now(),
          monotonicMs,
          correlationId: this.correlationId,
          stage: "diagnostics_truncated",
          ...(this.workerId ? { workerId: this.workerId } : {}),
          ...(this.roomName ? { roomName: this.roomName } : {}),
          ...(this.threadId ? { threadId: this.threadId } : {}),
          details: { maxEvents: this.maxEvents },
        };
        if (this.writeToStdout) {
          process.stdout.write(`${JSON.stringify(notice)}\n`);
        }
        this.sink?.(notice);
      }
      return {
        tsMs: Date.now(),
        monotonicMs,
        correlationId: this.correlationId,
        stage,
      };
    }
    const event: DiagnosticEvent = {
      tsMs: Date.now(),
      monotonicMs,
      correlationId: this.correlationId,
      stage,
      ...((fields?.workerId ?? this.workerId)
        ? { workerId: fields?.workerId ?? this.workerId }
        : {}),
      ...((fields?.roomName ?? this.roomName)
        ? { roomName: fields?.roomName ?? this.roomName }
        : {}),
      ...((fields?.threadId ?? this.threadId)
        ? { threadId: fields?.threadId ?? this.threadId }
        : {}),
      ...(fields?.messageId ? { messageId: fields.messageId } : {}),
      ...(fields?.runId ? { runId: fields.runId } : {}),
      ...(fields?.details
        ? {
            details: redactDiagnosticValue(fields.details) as Record<string, unknown>,
          }
        : {}),
    };
    this.events.push(event);
    if (this.writeToStdout) {
      process.stdout.write(`${JSON.stringify(event)}\n`);
    }
    this.sink?.(event);
    return event;
  }

  getEvents(): ReadonlyArray<DiagnosticEvent> {
    return this.events;
  }
}
