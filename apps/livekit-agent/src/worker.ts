import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodeStreamWeb from "node:stream/web";
import {
  AutoSubscribe,
  FlushSentinel,
  defineAgent,
  llm,
  voice,
  type JobContext,
  type JobProcess,
} from "@livekit/agents";
import { RoomEvent } from "@livekit/rtc-node";
import {
  assertAuthorizedThreadId,
  loadT3AdapterConfig,
  resolveSpeechProviderConfig,
  type SpeechProviderKind,
} from "./config.ts";
import { DiagnosticTrace, registerRedactedSecret, type DiagnosticEvent } from "./diagnostics.ts";
import {
  ACK_MARKER,
  FOLLOWUP_MARKER,
  PLAN_MARKER,
  PROGRESS_MARKER,
  RESULT_MARKER,
} from "./geminiAcknowledgment.ts";
import { GEMINI_FINAL_NARRATION_TIMEOUT_MS, GeminiNarrationTTS } from "./geminiNarration.ts";
import { createSpeechProviders } from "./speechProviders.ts";
import { createSuperbotFloorGate, type SuperbotFloorGate } from "./superbotFloorGate.ts";
import { SuperbotTurnCoordinator, type VoiceRouteLogEntry } from "./superbotTurnCoordinator.ts";
import type { AnswerModel } from "./voiceRouter.ts";
import {
  createOpenAiCompatibleAnswerModel,
  loadVoiceRouterLlmConfig,
  probeVoiceRouterLlm,
  type VoiceRouterProbeResult,
} from "./voiceRouterModel.ts";
import { FixtureT3ThreadClient, NativeT3ThreadClient, type T3ThreadClient } from "./t3Client.ts";
import { connectNamedTalkWorker, NAMED_TALK_PROTOCOL } from "./namedTalkClient.ts";
import { T3ThreadLLM } from "./t3Llm.ts";

export const CONTROL_TOPIC = "superbot.control";
export const DIAGNOSTICS_TOPIC = "superbot.diagnostics";

export interface DispatchMetadata {
  readonly threadId?: string | undefined;
  readonly speechProvider?: SpeechProviderKind | undefined;
  readonly correlationId?: string | undefined;
  readonly fixtureFrameIntervalMs?: number | undefined;
  readonly fixtureMinFramesPerSegment?: number | undefined;
  readonly scriptedUtterances?: ReadonlyArray<string> | undefined;
}

export type SyntheticControlMessage =
  | { readonly type: "utterance"; readonly text: string; readonly turnTag?: string | undefined }
  | { readonly type: "interrupt"; readonly reason?: string | undefined }
  | { readonly type: "close"; readonly reason?: string | undefined };

export function parseDispatchMetadata(rawMetadata: string | undefined): DispatchMetadata {
  const trimmed = rawMetadata?.trim();
  if (!trimmed) {
    return {};
  }
  try {
    const parsed = JSON.parse(trimmed) as Record<string, unknown>;
    const threadId = typeof parsed.threadId === "string" ? parsed.threadId.trim() : undefined;
    const rawSpeech =
      typeof parsed.speechProvider === "string"
        ? parsed.speechProvider.trim().toLowerCase()
        : undefined;
    const speechProvider: SpeechProviderKind | undefined =
      rawSpeech === "fixture" ? rawSpeech : undefined;
    const correlationId =
      typeof parsed.correlationId === "string" && parsed.correlationId.trim()
        ? parsed.correlationId.trim()
        : undefined;
    const fixtureFrameIntervalMs =
      typeof parsed.fixtureFrameIntervalMs === "number" &&
      Number.isFinite(parsed.fixtureFrameIntervalMs)
        ? parsed.fixtureFrameIntervalMs
        : undefined;
    const fixtureMinFramesPerSegment =
      typeof parsed.fixtureMinFramesPerSegment === "number" &&
      Number.isFinite(parsed.fixtureMinFramesPerSegment)
        ? parsed.fixtureMinFramesPerSegment
        : undefined;
    const scriptedUtterances = Array.isArray(parsed.scriptedUtterances)
      ? parsed.scriptedUtterances.filter((v): v is string => typeof v === "string")
      : undefined;
    return {
      threadId,
      speechProvider,
      correlationId,
      fixtureFrameIntervalMs,
      fixtureMinFramesPerSegment,
      scriptedUtterances,
    };
  } catch {
    return {};
  }
}

export function createT3ClientForWorker(
  t3Config: ReturnType<typeof loadT3AdapterConfig>,
  diagnostics: DiagnosticTrace,
): T3ThreadClient {
  if (t3Config.clientMode === "fixture") {
    return new FixtureT3ThreadClient({
      authorizedThreadIds: t3Config.authorizedThreadIds,
      diagnostics,
      replyBuilder: (text, turnIndex) => {
        if (turnIndex >= 2) {
          // Longer multi-chunk streaming reply on turn 2+ so interruption tests have a clean window
          return {
            chunks: [
              `Starting long synthetic T3 response for: ${text.slice(0, 60)}. `,
              "Segment two continues streaming from T3 orchestration. ",
              "Segment three provides additional speech frames for interruption verification. ",
              "Segment four confirms run-specific cancellation behavior. ",
              "Segment five should never complete if interrupted.",
            ],
            chunkDelayMs: 80,
          };
        }
        return {
          chunks: [
            "T3 thread reply streaming incrementally. ",
            `Received utterance: ${text.slice(0, 80)}. `,
            "Turn complete.",
          ],
          chunkDelayMs: 35,
        };
      },
    });
  }

  return new NativeT3ThreadClient({
    baseUrl: t3Config.baseUrl,
    authToken: t3Config.authToken,
    authorizedThreadIds: t3Config.authorizedThreadIds,
    diagnostics,
  });
}

let voiceRouterModelOnce:
  | Promise<{ readonly model: AnswerModel | null; readonly probe: VoiceRouterProbeResult }>
  | undefined;

/** Probes the local fast model once per worker process; unreachable disables the answer route. */
function voiceRouterModel() {
  voiceRouterModelOnce ??= (async () => {
    const config = loadVoiceRouterLlmConfig(process.env);
    registerRedactedSecret(config.apiKey);
    const probe = await probeVoiceRouterLlm(config);
    return {
      model: probe.available ? createOpenAiCompatibleAnswerModel(config) : null,
      probe,
    };
  })();
  return voiceRouterModelOnce;
}

/** Appends routing decisions to `T3_VOICE_ROUTER_LOG` as JSONL, else to the diagnostics trace. */
function createRouteLogger(diagnostics: DiagnosticTrace): (entry: VoiceRouteLogEntry) => void {
  const path = process.env.T3_VOICE_ROUTER_LOG?.trim();
  if (!path) {
    return (entry) => diagnostics.record("voice_route_decided", { details: { ...entry } });
  }
  let tail = Promise.resolve();
  return (entry) => {
    const line = `${JSON.stringify(entry)}\n`;
    tail = tail.then(() => NodeFSP.appendFile(path, line)).catch(() => undefined);
  };
}

export const GEMINI_LIVE_TTS_IDLE_TIMEOUT_MS = GEMINI_FINAL_NARRATION_TIMEOUT_MS + 5_000;
export const SUPERBOT_MIN_INTERRUPTION_WORDS = 2;
export const SUPERBOT_AEC_WARMUP_DURATION_MS = 3_000;

export function createSuperbotAgentSessionOptions(input: {
  readonly stt?: voice.AgentSessionOptions["stt"];
  readonly llm: T3ThreadLLM;
  readonly tts?: voice.AgentSessionOptions["tts"];
  readonly speechProvider: SpeechProviderKind;
}): voice.AgentSessionOptions {
  const isGeminiLive = input.speechProvider === "gemini-live";
  return {
    ...(input.stt !== undefined ? { stt: input.stt } : {}),
    llm: input.llm,
    ...(input.tts !== undefined ? { tts: input.tts } : {}),
    // Explicitly disable auto-provisioned Silero/Inference VAD to avoid any external/metered inference calls
    vad: null,
    turnHandling: {
      turnDetection: "stt",
      interruption: {
        enabled: true,
        // Require >=2 spoken words before automatic STT audio-activity barge-in kills playback,
        // preventing single-syllable speaker echo or backchannels from cutting off replies.
        // Single-word explicit stop commands ("stop"/"quiet") still execute via SuperbotTurnCoordinator.
        minWords: SUPERBOT_MIN_INTERRUPTION_WORDS,
      },
    },
    // Allow client AEC to converge before automatic barge-in can trigger on initial playback.
    aecWarmupDuration: SUPERBOT_AEC_WARMUP_DURATION_MS,
    userAwayTimeout: null,
    ...(isGeminiLive
      ? {
          // Disable default filter_markdown/filter_emoji transforms so ACK_MARKER/PLAN_MARKER/
          // PROGRESS_MARKER/RESULT_MARKER are delivered immediately instead of buffered until whitespace/punctuation.
          ttsTextTransforms: null,
          // Exceed GeminiNarrationTTS's 90s per-call AbortSignal.timeout so long narration responses
          // are not truncated at @livekit/agents' 10s default idle ceiling.
          ttsReadIdleTimeout: GEMINI_LIVE_TTS_IDLE_TIMEOUT_MS,
          forwardAudioIdleTimeout: GEMINI_LIVE_TTS_IDLE_TIMEOUT_MS,
        }
      : {}),
  };
}

type FinalizedUtteranceSink = Pick<SuperbotFloorGate, "handleFinalizedUtterance">;

export class SuperbotThreadAgent extends voice.Agent {
  private readonly segmentGeminiAcknowledgment: boolean;
  private readonly turnCoordinator: FinalizedUtteranceSink | undefined;
  private lastLlmTurnDone: Promise<void> = Promise.resolve();

  constructor(
    threadId: string,
    options?: {
      readonly segmentGeminiAcknowledgment?: boolean;
      readonly turnCoordinator?: FinalizedUtteranceSink | undefined;
    },
  ) {
    super({
      instructions: `You are Superbot, one unified first-person voice assistant for authorized thread ${threadId}. Speak naturally in first person as one assistant without narrating internal handoffs or separate models unless explicitly asked.`,
    });
    this.segmentGeminiAcknowledgment = options?.segmentGeminiAcknowledgment ?? false;
    this.turnCoordinator = options?.turnCoordinator;
  }

  override async onUserTurnCompleted(
    _chatCtx: llm.ChatContext,
    newMessage: llm.ChatMessage,
  ): Promise<void> {
    const currentSpeech = this.getActivityOrThrow().currentSpeech;
    const overSpeech = Boolean(currentSpeech && !currentSpeech.done());
    if (currentSpeech && currentSpeech.interrupted && !currentSpeech.done()) {
      await currentSpeech.waitForPlayout().catch(() => undefined);
    }
    if (this.turnCoordinator) {
      const text = newMessage.textContent?.trim() ?? "";
      this.turnCoordinator.handleFinalizedUtterance({
        turnId: newMessage.id,
        text,
        overSpeech,
      });
      throw new voice.StopResponse();
    }
  }

  override async llmNode(
    chatCtx: llm.ChatContext,
    toolCtx: llm.ToolContext,
    modelSettings: voice.ModelSettings,
  ): Promise<NodeStreamWeb.ReadableStream<llm.ChatChunk | string | FlushSentinel> | null> {
    const previousTurnDone = this.lastLlmTurnDone;
    const currentTurn = Promise.withResolvers<void>();
    this.lastLlmTurnDone = currentTurn.promise;

    const cancelled = Promise.withResolvers<void>();
    let isCancelled = false;
    let baseStream: NodeStreamWeb.ReadableStream<llm.ChatChunk | string> | null = null;
    let reader: NodeStreamWeb.ReadableStreamDefaultReader<llm.ChatChunk | string> | null = null;

    return new NodeStreamWeb.ReadableStream<llm.ChatChunk | string | FlushSentinel>({
      start: (controller) => {
        void (async () => {
          try {
            await Promise.race([previousTurnDone, cancelled.promise]);
            if (isCancelled) return;
            baseStream = await voice.Agent.default.llmNode(this, chatCtx, toolCtx, modelSettings);
            if (!baseStream || isCancelled) {
              if (baseStream) await baseStream.cancel().catch(() => undefined);
              return;
            }
            reader = baseStream.getReader();
            let acknowledged = false;
            let resultMarkerSent = false;
            while (!isCancelled) {
              const { done, value } = await reader.read();
              if (done || isCancelled) break;
              if (!this.segmentGeminiAcknowledgment) {
                controller.enqueue(value);
                continue;
              }
              const text = typeof value === "string" ? value : (value.delta?.content ?? "");
              if (!acknowledged) {
                if (
                  text === ACK_MARKER ||
                  text.startsWith(PLAN_MARKER) ||
                  text.startsWith(FOLLOWUP_MARKER)
                ) {
                  acknowledged = true;
                  controller.enqueue(text);
                  controller.enqueue(FlushSentinel);
                  continue;
                }
                controller.enqueue(value);
                continue;
              }
              if (!text) {
                controller.enqueue(value);
                continue;
              }
              if (
                !resultMarkerSent &&
                (text.startsWith(PROGRESS_MARKER) || text.startsWith(FOLLOWUP_MARKER))
              ) {
                controller.enqueue(text);
                controller.enqueue(FlushSentinel);
                continue;
              }
              if (!resultMarkerSent) {
                resultMarkerSent = true;
                if (text.startsWith(RESULT_MARKER)) {
                  controller.enqueue(value);
                } else if (typeof value === "string") {
                  controller.enqueue(`${RESULT_MARKER}${text}`);
                } else if (value.delta) {
                  controller.enqueue({
                    ...value,
                    delta: {
                      ...value.delta,
                      content: `${RESULT_MARKER}${text}`,
                    },
                  });
                } else {
                  controller.enqueue(value);
                }
                continue;
              }
              controller.enqueue(value);
            }
          } catch (error) {
            if (!isCancelled) {
              try {
                controller.error(error);
              } catch {
                // Controller already closed/errored.
              }
            }
          } finally {
            reader?.releaseLock();
            reader = null;
            if (baseStream) {
              const streamToCancel = baseStream;
              baseStream = null;
              await streamToCancel.cancel().catch(() => undefined);
            }
            if (!isCancelled) {
              try {
                controller.close();
              } catch {
                // Controller already closed/errored.
              }
            }
            currentTurn.resolve();
          }
        })();
      },
      cancel: async (reason) => {
        isCancelled = true;
        cancelled.resolve();
        if (reader) {
          await reader.cancel(reason).catch(() => undefined);
        } else if (baseStream) {
          await baseStream.cancel(reason).catch(() => undefined);
        }
        await currentTurn.promise;
      },
    });
  }
}

export default defineAgent({
  prewarm: (_proc: JobProcess) => {
    // Keep prewarm side-effect free and avoid downloading or initializing remote inference models.
  },

  entry: async (ctx: JobContext) => {
    const t3Config = loadT3AdapterConfig(process.env);
    const metadata = parseDispatchMetadata(ctx.job.metadata);
    let envelope: Record<string, unknown> = {};
    try {
      envelope = JSON.parse(ctx.job.metadata || "{}") ?? {};
    } catch {
      // The existing manual dispatch parser handles legacy fixture jobs.
    }
    const named = envelope.protocol === NAMED_TALK_PROTOCOL;
    if (named !== Boolean(process.env.T3_DEV_NAMED_TALK_SOCKET_DIR?.trim())) {
      throw new Error("Worker mode does not accept this dispatch.");
    }
    const correlationId = metadata.correlationId ?? `corr-${NodeCrypto.randomUUID().slice(0, 12)}`;
    const roomName = ctx.job.room?.name || ctx.room.name || "unknown-room";
    const candidateThreadId = named
      ? metadata.threadId
      : metadata.threadId || process.env.T3_DEFAULT_THREAD_ID?.trim();

    const encoder = new TextEncoder();
    const decoder = new TextDecoder();
    let roomConnected = false;

    const publishDiagnostic = (event: DiagnosticEvent) => {
      if (!roomConnected || !ctx.room.localParticipant) return;
      const bytes = encoder.encode(JSON.stringify(event));
      void ctx.room.localParticipant
        .publishData(bytes, { reliable: true, topic: DIAGNOSTICS_TOPIC })
        .catch(() => undefined);
    };

    const diagnostics = new DiagnosticTrace({
      correlationId,
      workerId: ctx.workerId,
      roomName,
      threadId: candidateThreadId,
      writeToStdout: process.env.SUPERBOT_DIAGNOSTICS_STDOUT !== "0",
      sink: publishDiagnostic,
    });

    diagnostics.record("job_received", {
      details: {
        jobId: ctx.job.id,
        agentName: ctx.job.agentName,
        t3ClientMode: named ? "named-server-grant" : t3Config.clientMode,
        requestedSpeechProvider: named
          ? (process.env.T3_SPEECH_PROVIDER ?? "fixture")
          : (metadata.speechProvider ?? process.env.T3_SPEECH_PROVIDER ?? "fixture"),
      },
    });

    const speechConfig = resolveSpeechProviderConfig(
      process.env,
      named ? undefined : metadata.speechProvider,
      named ? undefined : metadata.fixtureFrameIntervalMs,
    );
    const namedJob = named ? await connectNamedTalkWorker(envelope, roomName) : undefined;
    const threadId = namedJob
      ? namedJob.threadId
      : assertAuthorizedThreadId(candidateThreadId, t3Config.authorizedThreadIds);
    diagnostics.setContext({ threadId });
    const t3Client = namedJob?.client ?? createT3ClientForWorker(t3Config, diagnostics);
    ctx.addShutdownCallback(() => t3Client.close());
    const threadSummary = await t3Client.verifyThreadAccess(threadId);
    const speechBundle = createSpeechProviders(speechConfig, diagnostics, {
      scriptedUtterances: named ? undefined : metadata.scriptedUtterances,
      minFramesPerSegment: named ? undefined : metadata.fixtureMinFramesPerSegment,
      geminiApiKey: namedJob?.geminiApiKey,
      getGeminiVoice: namedJob ? () => namedJob.getGeminiVoice() : undefined,
      requireExplicitGeminiApiKey: named,
    });
    const geminiTts = speechBundle.tts instanceof GeminiNarrationTTS ? speechBundle.tts : undefined;
    const t3Llm = new T3ThreadLLM({
      noRetry: named,
      geminiAcknowledgment: speechBundle.provider === "gemini-live",
      earlyPlan: speechBundle.provider === "gemini-live",
      onPreemptNarration: geminiTts ? () => geminiTts.preemptNonFinal() : undefined,
      client: t3Client,
      threadId,
      diagnostics,
    });
    t3Llm.setObservedModel(
      threadSummary.modelSelection.instanceId,
      threadSummary.modelSelection.model,
    );

    ctx.room.on(RoomEvent.LocalTrackPublished, (publication) => {
      diagnostics.record("media_audio_published", {
        details: {
          trackSid: publication.sid,
          trackName: publication.name,
          kind: publication.kind,
          speechProvider: speechBundle.provider,
          metered: speechBundle.metered,
        },
      });
    });

    await ctx.connect(undefined, AutoSubscribe.AUDIO_ONLY);
    roomConnected = true;
    diagnostics.record("room_connected", {
      roomName: ctx.room.name || roomName,
      details: {
        agentIdentity: ctx.room.localParticipant?.identity,
        t3Model: threadSummary.modelSelection.model,
        t3InstanceId: threadSummary.modelSelection.instanceId,
        speechProvider: speechBundle.provider,
        speechMetered: speechBundle.metered,
      },
    });

    const session = new voice.AgentSession(
      createSuperbotAgentSessionOptions({
        stt: speechBundle.stt,
        llm: t3Llm,
        tts: speechBundle.tts,
        speechProvider: speechBundle.provider,
      }),
    );

    const floorGate: SuperbotFloorGate | undefined =
      speechBundle.provider === "gemini-live"
        ? createSuperbotFloorGate({
            dispatch: (utterance) => {
              turnCoordinator?.handleFinalizedUtterance(utterance);
            },
            speak: (segmentText) =>
              session.say(segmentText, { allowInterruptions: true, addToChatCtx: false }),
            diagnostics,
          })
        : undefined;
    const turnCoordinator =
      speechBundle.provider === "gemini-live"
        ? new SuperbotTurnCoordinator({
            client: t3Client,
            threadId,
            diagnostics,
            earlyPlan: true,
            speak: (segmentText) => floorGate?.speak(segmentText),
            interruptSpeech: () => session.interrupt({ force: true }).await,
            onPreemptNarration: geminiTts
              ? (turnId) => geminiTts.preemptNonFinal(turnId)
              : undefined,
            onObservedModel: (provider, model) => t3Llm.setObservedModel(provider, model),
            onActiveRunChanged: (runId) => {
              t3Llm.setActiveRunId(runId);
              floorGate?.setBackgroundWork(runId !== null);
            },
            routingHost: namedJob,
            onRouteDecision: createRouteLogger(diagnostics),
          })
        : undefined;
    if (turnCoordinator && geminiTts) {
      geminiTts.onSpoken = (text) => turnCoordinator.noteSpoken(text);
    }
    if (turnCoordinator && namedJob) {
      void voiceRouterModel().then(({ model, probe }) => {
        turnCoordinator.setAnswerModel(model);
        diagnostics.record("voice_router_model", {
          details: probe.available
            ? { available: true }
            : { available: false, reason: probe.reason },
        });
      });
    }

    if (floorGate) {
      session.on(voice.AgentSessionEventTypes.UserStateChanged, (ev) =>
        floorGate.noteUserSpeaking(ev.newState === "speaking"),
      );
      session.on(voice.AgentSessionEventTypes.UserInputTranscribed, (ev) => {
        if (!ev.isFinal) floorGate.noteInterimTranscript();
      });
    }

    if (geminiTts) {
      // Acoustic barge-in silences non-final narration only; never cancels the active T3 run.
      session.on(voice.AgentSessionEventTypes.UserStateChanged, (ev) => {
        if (ev.newState === "speaking") {
          diagnostics.record("barge_in_detected", {
            runId: t3Llm.currentActiveRunId ?? undefined,
            details: {
              agentState: session.agentState,
              agentSpeaking: session.agentState === "speaking",
            },
          });
          geminiTts.preemptNonFinal();
        }
      });
    }

    session.on(voice.AgentSessionEventTypes.SpeechCreated, (ev) => {
      const handle = ev.speechHandle;
      floorGate?.noteAgentSpeech(true);
      handle.addDoneCallback(() => {
        floorGate?.noteAgentSpeech(false);
        diagnostics.record(handle.interrupted ? "tts_interrupted" : "tts_synthesis_completed", {
          runId: t3Llm.currentActiveRunId ?? undefined,
          details: {
            source: ev.source,
            interrupted: handle.interrupted,
            allowInterruptions: handle.allowInterruptions,
            clientPlayoutCompletion: "not_observed",
          },
        });
      });
    });

    session.on(voice.AgentSessionEventTypes.Error, (ev) => {
      const inner = (ev.error as { error?: unknown } | undefined)?.error ?? ev.error;
      diagnostics.record("error", {
        details: {
          source: ev.source?.constructor?.name ?? "session",
          errorKind: inner instanceof Error ? inner.name : typeof inner,
        },
      });
    });

    session.on(voice.AgentSessionEventTypes.Close, (ev) => {
      diagnostics.record("session_closed", {
        details: {
          reason: ev.reason,
        },
      });
    });

    let closing = false;
    const shutdownCleanly = async (reason: string) => {
      if (closing) return;
      closing = true;
      turnCoordinator?.close(reason);
      floorGate?.close();
      t3Llm.preemptNonFinal();
      diagnostics.record("session_closing", { details: { reason } });
      await session.close().catch(() => undefined);
      await t3Client.close().catch(() => undefined);
      ctx.shutdown(reason);
    };

    ctx.addShutdownCallback(async () => {
      turnCoordinator?.close("job_shutdown");
      floorGate?.close();
      t3Llm.preemptNonFinal();
      await t3Client.close().catch(() => undefined);
      diagnostics.record("room_closed", { details: { reason: "job_shutdown" } });
    });

    ctx.room.on(RoomEvent.DataReceived, (payload, _participant, _kind, topic) => {
      if (namedJob || topic !== CONTROL_TOPIC) return;
      let control: SyntheticControlMessage;
      try {
        control = JSON.parse(decoder.decode(payload)) as SyntheticControlMessage;
      } catch {
        return;
      }

      if (control.type === "utterance" && typeof control.text === "string" && control.text.trim()) {
        diagnostics.record("stt_transcript_final", {
          details: {
            source: "synthetic_control",
            turnTag: control.turnTag,
            textChars: control.text.trim().length,
          },
        });
        session.generateReply({
          userInput: control.text.trim(),
          allowInterruptions: true,
          inputModality: "audio",
        });
        return;
      }

      if (control.type === "interrupt") {
        const activeRunId = t3Llm.currentActiveRunId ?? undefined;
        turnCoordinator?.cancelAll(control.reason ?? "synthetic_interrupt");
        floorGate?.cancelAll();
        t3Llm.preemptNonFinal();
        diagnostics.record("interruption_requested", {
          runId: activeRunId,
          details: {
            reason: control.reason ?? "synthetic_interrupt",
          },
        });
        void (async () => {
          try {
            await session.interrupt({ force: true });
          } catch {
            // Session may already be idle if playback finished just before interrupt
          }
          if (activeRunId && t3Client.isOwnedRun(activeRunId)) {
            await t3Client
              .cancelOwnedRun({
                threadId,
                runId: activeRunId,
                reason: control.reason ?? "synthetic_interrupt",
              })
              .catch(() => undefined);
          }
          diagnostics.record("interruption_completed", {
            runId: activeRunId,
            details: {
              reason: control.reason ?? "synthetic_interrupt",
            },
          });
        })();
        return;
      }

      if (control.type === "close") {
        void shutdownCleanly(control.reason ?? "synthetic_close");
      }
    });

    await session.start({
      agent: new SuperbotThreadAgent(threadId, {
        segmentGeminiAcknowledgment: speechBundle.provider === "gemini-live",
        turnCoordinator: floorGate,
      }),
      room: ctx.room,
      // Disable cloud recording/upload so no unintended cloud billing or unredacted audio export occurs
      record: false,
      inputOptions: {
        audioEnabled: true,
        textEnabled: !namedJob,
        ...(namedJob ? { participantIdentity: namedJob.browserIdentity } : {}),
        closeOnDisconnect: !process.env.T3_CLUSTER_VOICE_HOST?.trim(),
      },
      outputOptions: {
        audioEnabled: true,
        transcriptionEnabled: !namedJob,
      },
    });

    if (namedJob)
      ctx.room.on(RoomEvent.Reconnecting, () => {
        void shutdownCleanly("named_talk_reconnect_requires_new_job");
      });
    namedJob?.ready(
      () => {
        turnCoordinator?.cancelAll("named_talk_interrupt");
        floorGate?.cancelAll();
        t3Llm.preemptNonFinal();
        void (async () => {
          try {
            await session.interrupt({ force: true }).await;
          } catch {
            /* Session may have closed. */
          }
        })();
      },
      () => {
        void shutdownCleanly("named_talk_channel_closed");
      },
      speechBundle.provider === "google-split" || speechBundle.provider === "gemini-live"
        ? speechBundle.provider
        : "fixture",
    );
    if (namedJob)
      session.on(voice.AgentSessionEventTypes.Close, () => {
        void shutdownCleanly("named_talk_session_closed");
      });

    diagnostics.record("session_started", {
      details: {
        t3Model: threadSummary.modelSelection.model,
        t3InstanceId: threadSummary.modelSelection.instanceId,
        speechProvider: speechBundle.provider,
        speechMetered: speechBundle.metered,
        configuredInputModel: speechBundle.stt.model,
        configuredOutputModel: speechBundle.tts.model,
        t3ClientMode: t3Config.clientMode,
      },
    });
  },
});
