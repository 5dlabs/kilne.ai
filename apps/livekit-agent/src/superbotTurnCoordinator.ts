import type { DiagnosticTrace } from "./diagnostics.ts";
import {
  ACK_MARKER,
  RESULT_MARKER,
  encodeFollowUpSegment,
  encodePlanSegment,
  encodeProgressSegment,
  phraseForProgressMilestone,
} from "./geminiAcknowledgment.ts";
import {
  DEFAULT_MAX_PROGRESS_UPDATES_PER_TURN,
  DEFAULT_MAX_TURN_WAIT_MS,
  DEFAULT_PROGRESS_INITIAL_DELAY_MS,
  DEFAULT_PROGRESS_MIN_INTERVAL_MS,
} from "./t3Llm.ts";
import { RecentSpeech } from "@t3tools/shared/voiceEcho";
import {
  isSteerRejected,
  type NowMap,
  type T3ThreadClient,
  type T3TurnEffort,
  type T3TurnProgressMilestone,
  type T3TurnResult,
  type T3TurnSubmitInput,
} from "./t3ThreadClientTypes.ts";
import {
  NULL_MEMORY_RECALL,
  classifyCoordinatorVoiceInput,
  resolveCandidate,
  routeByRules,
  type AnswerModel,
  type MemoryRecall,
  type VoiceRoute,
  type VoiceRouteDecision,
  type VoiceRuleOutcome,
} from "./voiceRouter.ts";

export { classifyCoordinatorVoiceInput, type ClassifiedVoiceInput } from "./voiceRouter.ts";

export type CoordinatorProjectionEventType =
  | "turn_heard"
  | "followup_queued"
  | "followup_receipt_scheduled"
  | "turn_dispatched"
  | "turn_accepted"
  | "early_plan_scheduled"
  | "milestone_scheduled"
  | "final_scheduled"
  | "turn_completed"
  | "turn_timed_out"
  | "acoustic_interrupted"
  | "explicit_cancel"
  | "echo_dropped"
  | "voice_command"
  | "local_answer_scheduled"
  | "correction_sent"
  | "correction_steered"
  | "correction_requeued"
  | "correction_unconfirmed";

export interface CoordinatorProjectionEvent {
  readonly type: CoordinatorProjectionEventType;
  readonly timestampMs: number;
  readonly turnId?: string | undefined;
  readonly runId?: string | undefined;
  readonly milestone?: T3TurnProgressMilestone | undefined;
  readonly reason?: string | undefined;
}

export interface CoordinatorProjection {
  readonly threadId: string;
  readonly activeTurnId: string | null;
  readonly activeRunId: string | null;
  readonly queuedTurnIds: ReadonlyArray<string>;
  readonly dispatchedTurnIds: ReadonlyArray<string>;
  readonly completedTurnIds: ReadonlyArray<string>;
  readonly cancelledTurnIds: ReadonlyArray<string>;
  readonly events: ReadonlyArray<CoordinatorProjectionEvent>;
}

export interface SuperbotTurnCoordinatorOptions {
  readonly client: T3ThreadClient;
  readonly threadId: string;
  readonly diagnostics?: DiagnosticTrace | undefined;
  readonly earlyPlan?: boolean;
  readonly progressInitialDelayMs?: number;
  readonly progressMinIntervalMs?: number;
  readonly maxProgressUpdatesPerTurn?: number;
  readonly maxTurnWaitMs?: number;
  readonly speak: (segmentText: string) => unknown;
  readonly interruptSpeech?: (() => Promise<unknown> | unknown) | undefined;
  readonly onPreemptNarration?: ((turnId?: string) => void) | undefined;
  readonly onObservedModel?: ((provider: string, model: string) => void) | undefined;
  readonly onActiveRunChanged?: ((runId: string | null) => void) | undefined;
  readonly now?: (() => number) | undefined;
  /** Named Talk only: the server's `now` map and the frames that act on it. */
  readonly routingHost?: VoiceRoutingHost | undefined;
  readonly answerModel?: AnswerModel | null | undefined;
  readonly memory?: MemoryRecall | undefined;
  readonly onRouteDecision?: ((entry: VoiceRouteLogEntry) => void) | undefined;
}

export interface VoiceRoutingHost {
  getNowMap(): NowMap | null;
  /** Resolves true only when the server confirmed it interrupted that run. */
  interruptTask(input: {
    readonly turnId: string;
    readonly threadId: string;
    readonly runId: string;
  }): Promise<boolean>;
  reportLocalTurn(input: {
    readonly turnId: string;
    readonly route: "answer" | "command" | "recall";
    readonly text: string;
    readonly answer: string;
  }): void;
}

/** One line per routing decision. Fixed reason codes only, never utterance text. */
export interface VoiceRouteLogEntry {
  readonly ts: number;
  readonly turnId: string;
  readonly route: VoiceRoute;
  readonly confidence: number;
  readonly reason: string;
  readonly latencyMs: number;
  readonly modelLatencyMs?: number | undefined;
  readonly effort?: T3TurnEffort | undefined;
}

type RunCreatedInfo = Parameters<NonNullable<T3TurnSubmitInput["onRunCreated"]>>[0];

interface QueuedTurn {
  readonly turnId: string;
  readonly text: string;
  readonly acknowledgedAsFollowUp: boolean;
  readonly narrate: boolean;
  readonly effort: T3TurnEffort;
  /** A correction the server already gave its own run: follow that run, never submit again. */
  readonly adopted?:
    | {
        readonly run: RunCreatedInfo;
        readonly result: Promise<T3TurnResult>;
        readonly controller: AbortController;
      }
    | undefined;
}

type TurnContent = Pick<QueuedTurn, "text" | "narrate" | "effort">;

/** Says the message was delivered, not that the change was made. */
const CORRECTION_DELIVERED = "Okay, I passed that to the task I'm working on.";
const CORRECTION_UNCONFIRMED = "I couldn't confirm that change reached the task I'm working on.";

export type HandleUtteranceResult =
  | { readonly action: "ignored"; readonly reason?: "echo" }
  | { readonly action: "command"; readonly turnId: string; readonly target: "active_turn" | "task" }
  | { readonly action: "routing"; readonly turnId: string }
  | { readonly action: "answered"; readonly turnId: string }
  | { readonly action: "duplicate" }
  | { readonly action: "acoustic_stop"; readonly command: string }
  | { readonly action: "dispatched"; readonly turnId: string }
  | { readonly action: "steering"; readonly turnId: string }
  | { readonly action: "queued_followup"; readonly turnId: string; readonly queueDepth: number };

/**
 * Keeps voice attentive while slow T3 turns run: handoffs go to T3 in strict FIFO order, follow-ups
 * get a prompt receipt, and spoken "stop"/"quiet" silences playback only. `cancelAll` (explicit
 * Stop, disconnect, or a spoken "cancel it") also aborts the active T3 turn.
 */
export class SuperbotTurnCoordinator {
  private readonly client: T3ThreadClient;
  private readonly threadId: string;
  private readonly diagnostics: DiagnosticTrace | undefined;
  private readonly earlyPlan: boolean;
  private readonly progressInitialDelayMs: number;
  private readonly progressMinIntervalMs: number;
  private readonly maxProgressUpdatesPerTurn: number;
  private readonly maxTurnWaitMs: number;
  private readonly speak: (segmentText: string) => unknown;
  private readonly interruptSpeech: (() => Promise<unknown> | unknown) | undefined;
  private readonly onPreemptNarration: ((turnId?: string) => void) | undefined;
  private readonly onObservedModel: ((provider: string, model: string) => void) | undefined;
  private readonly onActiveRunChanged: ((runId: string | null) => void) | undefined;
  private readonly now: () => number;
  private readonly routingHost: VoiceRoutingHost | undefined;
  private answerModel: AnswerModel | null;
  private readonly memory: MemoryRecall;
  private readonly onRouteDecision: ((entry: VoiceRouteLogEntry) => void) | undefined;
  private readonly recentSpeech: RecentSpeech;
  /** Keeps handoffs in spoken order while an earlier utterance waits on the fast model. */
  private routeTail: Promise<void> = Promise.resolve();
  private pendingRoutes = 0;
  private routingController = new AbortController();

  private readonly heard = new Set<string>();
  private readonly fifoQueue: QueuedTurn[] = [];
  /** Corrections whose submission has not settled. */
  private readonly corrections = new Set<AbortController>();
  private readonly dispatchedTurnIds: string[] = [];
  private readonly completedTurnIds: string[] = [];
  private readonly cancelledTurnIds: string[] = [];
  private readonly events: CoordinatorProjectionEvent[] = [];

  private activeTurn: {
    readonly turnId: string;
    runId: string | null;
    readonly controller: AbortController;
  } | null = null;
  /** Latest observed milestone for the active turn; used for follow-up receipts. */
  private lastProgressMilestone: T3TurnProgressMilestone | null = null;
  private draining = false;
  private drainPromise: Promise<void> = Promise.resolve();
  private generation = 0;
  private closed = false;

  constructor(options: SuperbotTurnCoordinatorOptions) {
    this.client = options.client;
    this.threadId = options.threadId;
    this.diagnostics = options.diagnostics;
    this.earlyPlan = options.earlyPlan ?? true;
    this.progressInitialDelayMs =
      options.progressInitialDelayMs ?? DEFAULT_PROGRESS_INITIAL_DELAY_MS;
    this.progressMinIntervalMs = options.progressMinIntervalMs ?? DEFAULT_PROGRESS_MIN_INTERVAL_MS;
    this.maxProgressUpdatesPerTurn =
      options.maxProgressUpdatesPerTurn ?? DEFAULT_MAX_PROGRESS_UPDATES_PER_TURN;
    this.maxTurnWaitMs = Math.max(1, options.maxTurnWaitMs ?? DEFAULT_MAX_TURN_WAIT_MS);
    this.speak = options.speak;
    this.interruptSpeech = options.interruptSpeech;
    this.onPreemptNarration = options.onPreemptNarration;
    this.onObservedModel = options.onObservedModel;
    this.onActiveRunChanged = options.onActiveRunChanged;
    this.now = options.now ?? (() => Date.now());
    this.routingHost = options.routingHost;
    this.answerModel = options.answerModel ?? null;
    this.memory = options.memory ?? NULL_MEMORY_RECALL;
    this.onRouteDecision = options.onRouteDecision;
    this.recentSpeech = new RecentSpeech(this.now);
  }

  /** Text Superbot actually said, so its echo in the microphone is not taken as the user. */
  noteSpoken(text: string): void {
    this.recentSpeech.note(text);
  }

  setAnswerModel(model: AnswerModel | null): void {
    this.answerModel = model;
  }

  private record(
    type: CoordinatorProjectionEventType,
    extra?: {
      readonly turnId?: string | undefined;
      readonly runId?: string | undefined;
      readonly milestone?: T3TurnProgressMilestone | undefined;
      readonly reason?: string | undefined;
    },
  ): void {
    this.events.push({
      type,
      timestampMs: this.now(),
      ...(extra?.turnId !== undefined ? { turnId: extra.turnId } : {}),
      ...(extra?.runId !== undefined ? { runId: extra.runId } : {}),
      ...(extra?.milestone !== undefined ? { milestone: extra.milestone } : {}),
      ...(extra?.reason !== undefined ? { reason: extra.reason } : {}),
    });
  }

  private scheduleSpeech(segmentText: string): void {
    if (this.closed) return;
    try {
      this.speak(segmentText);
    } catch {
      // Session may be closing or scheduling paused; never crash turn coordination.
    }
  }

  handleFinalizedUtterance(input: {
    readonly turnId: string;
    readonly text: string;
    readonly overSpeech?: boolean;
  }): HandleUtteranceResult {
    if (this.closed) {
      return { action: "ignored" };
    }
    const turnId = input.turnId.trim();
    if (!turnId) {
      return { action: "ignored" };
    }
    const startedAt = performance.now();
    const classified = classifyCoordinatorVoiceInput(input.text, input.overSpeech ?? false);
    if (classified.kind === "ignored") {
      this.logRoute(turnId, { route: "drop", confidence: 1, reason: "noise" }, startedAt);
      return { action: "ignored" };
    }
    if (classified.kind === "acoustic_stop") {
      this.interruptAcousticOnly(`spoken_${classified.command.replace(/\s+/g, "_")}`);
      return { action: "acoustic_stop", command: classified.command };
    }
    if (this.heard.has(turnId) || this.heard.size >= 4096) {
      return { action: "duplicate" };
    }
    this.heard.add(turnId);
    this.record("turn_heard", { turnId });

    const outcome = routeByRules({
      text: classified.text,
      overSpeech: input.overSpeech,
      nowMs: this.now(),
      isEcho: (heard) => this.recentSpeech.isEcho(heard),
      hasActiveVoiceTurn: this.activeTurn !== null && !this.activeTurn.controller.signal.aborted,
      nowMap: this.routingHost?.getNowMap() ?? null,
      answerEnabled: this.answerModel !== null && this.routingHost !== undefined,
    });
    if (outcome.route === "answer_candidate" || outcome.route === "recall_candidate") {
      this.resolveInOrder(turnId, classified.text, outcome, startedAt);
      return { action: "routing", turnId };
    }
    this.logRoute(turnId, outcome, startedAt);
    return this.applyDecision(turnId, classified.text, outcome, false);
  }

  private logRoute(turnId: string, decision: VoiceRouteDecision, startedAt: number): void {
    try {
      this.onRouteDecision?.({
        ts: this.now(),
        turnId,
        route: decision.route,
        confidence: decision.confidence,
        reason: decision.reason,
        latencyMs: Math.max(0, Math.round(performance.now() - startedAt)),
        ...(decision.modelLatencyMs !== undefined
          ? { modelLatencyMs: decision.modelLatencyMs }
          : {}),
        ...(decision.route === "handoff" ? { effort: decision.effort } : {}),
      });
    } catch {
      // Logging never blocks routing.
    }
  }

  private resolveInOrder(
    turnId: string,
    text: string,
    outcome: Exclude<VoiceRuleOutcome, VoiceRouteDecision>,
    startedAt: number,
  ): void {
    const generation = this.generation;
    this.pendingRoutes += 1;
    const decided = resolveCandidate({
      text,
      outcome,
      model: this.answerModel,
      memory: this.memory,
      signal: this.routingController.signal,
      now: this.now,
    });
    this.routeTail = this.routeTail
      .then(async () => {
        const decision = await decided;
        this.pendingRoutes -= 1;
        this.logRoute(turnId, decision, startedAt);
        if (this.closed || generation !== this.generation) return;
        this.applyDecision(turnId, text, decision, true);
      })
      .catch(() => undefined);
  }

  /** `inOrder` is true when called from the route chain, where earlier utterances already settled. */
  private applyDecision(
    turnId: string,
    text: string,
    decision: VoiceRouteDecision,
    inOrder: boolean,
  ): HandleUtteranceResult {
    switch (decision.route) {
      case "drop":
        this.record("echo_dropped", { turnId, reason: decision.reason });
        return decision.reason === "echo"
          ? { action: "ignored", reason: "echo" }
          : { action: "ignored" };
      case "command":
        return this.runCommand(turnId, text, decision.target);
      case "answer":
      case "recall":
        this.speakLocalAnswer(turnId, text, decision.route, decision.answer);
        return { action: "answered", turnId };
      case "handoff": {
        const entry = { text, narrate: decision.narrate, effort: decision.effort };
        const handOff = () =>
          (decision.reason === "correction" ? this.steerActiveTurn(turnId, entry) : null) ??
          this.enqueueTurn(turnId, entry);
        if (inOrder || this.pendingRoutes === 0) return handOff();
        const generation = this.generation;
        this.routeTail = this.routeTail.then(() => {
          if (!this.closed && generation === this.generation) handOff();
        });
        return { action: "routing", turnId };
      }
    }
  }

  private runCommand(
    turnId: string,
    text: string,
    target: Extract<VoiceRouteDecision, { route: "command" }>["target"],
  ): HandleUtteranceResult {
    this.record("voice_command", { turnId, reason: target.kind });
    if (target.kind === "active_turn") {
      this.cancelAll("voice_command_cancel");
      return { action: "command", turnId, target: "active_turn" };
    }
    const host = this.routingHost;
    if (host) {
      const generation = this.generation;
      void host
        .interruptTask({ turnId, threadId: target.threadId, runId: target.runId })
        .then((ok) => {
          if (!ok || this.closed || generation !== this.generation) return;
          const title = target.title.trim().slice(0, 80);
          this.speakLocalAnswer(
            turnId,
            text,
            "command",
            title ? `Okay, I cancelled ${title}.` : "Okay, I cancelled that task.",
          );
        })
        .catch(() => undefined);
    }
    return { action: "command", turnId, target: "task" };
  }

  private speakLocalAnswer(
    turnId: string,
    text: string,
    route: "answer" | "command" | "recall",
    answer: string,
  ): void {
    this.record("local_answer_scheduled", { turnId, reason: route });
    this.recentSpeech.note(answer);
    this.scheduleSpeech(`${RESULT_MARKER}${answer}`);
    try {
      this.routingHost?.reportLocalTurn({ turnId, route, text, answer });
    } catch {
      // The channel may be closing; the spoken answer already went out.
    }
  }

  /** Sends a correction into the active run, or returns null when it has to wait its turn. */
  private steerActiveTurn(turnId: string, turn: TurnContent): HandleUtteranceResult | null {
    const steerRunId = this.activeTurn?.runId;
    if (!this.client.canSteer || !steerRunId || this.activeTurn?.controller.signal.aborted) {
      return null;
    }
    const generation = this.generation;
    const controller = new AbortController();
    const isCurrent = () => !this.closed && generation === this.generation;
    let landed = false;
    this.corrections.add(controller);
    this.record("correction_sent", { turnId, runId: steerRunId });
    const result = this.client.submitTurn({
      threadId: this.threadId,
      text: turn.text,
      turnId,
      effort: turn.effort,
      correlationId: this.diagnostics?.correlationId,
      signal: controller.signal,
      steerRunId,
      onSteered: () => {
        if (landed || !isCurrent()) return;
        landed = true;
        this.record("correction_steered", { turnId, runId: steerRunId });
        this.speakNotice(CORRECTION_DELIVERED);
      },
      onRunCreated: (run) => {
        if (!isCurrent()) return;
        landed = true;
        this.fifoQueue.unshift({
          turnId,
          ...turn,
          acknowledgedAsFollowUp: true,
          adopted: { run, result, controller },
        });
        this.startDrainLoop();
      },
    });
    void result
      .catch((error: unknown) => {
        if (landed || !isCurrent()) return;
        if (isSteerRejected(error)) {
          this.record("correction_requeued", { turnId });
          this.enqueueTurn(turnId, turn, true);
          return;
        }
        // It may have been delivered, so sending it again could run it twice.
        this.record("correction_unconfirmed", { turnId });
        this.speakNotice(CORRECTION_UNCONFIRMED);
      })
      .finally(() => this.corrections.delete(controller));
    return { action: "steering", turnId };
  }

  private speakNotice(text: string): void {
    this.recentSpeech.note(text);
    this.scheduleSpeech(`${RESULT_MARKER}${text}`);
  }

  private enqueueTurn(turnId: string, turn: TurnContent, first = false): HandleUtteranceResult {
    const isFollowUpWhileBusy =
      this.activeTurn !== null && !this.activeTurn.controller.signal.aborted;
    const entry = { turnId, ...turn, acknowledgedAsFollowUp: isFollowUpWhileBusy };
    if (first) this.fifoQueue.unshift(entry);
    else this.fifoQueue.push(entry);

    if (isFollowUpWhileBusy) {
      this.record("followup_queued", { turnId });
      this.record("followup_receipt_scheduled", { turnId });
      const activity = phraseForProgressMilestone(this.lastProgressMilestone);
      // The generated receipt is noted when the narrator reports it; the user's words never are.
      if (activity) this.recentSpeech.note(activity);
      // Promptly acknowledge receipt without stopping the active T3 turn or declaring it done.
      this.scheduleSpeech(encodeFollowUpSegment(turnId, turn.text, activity));
      return {
        action: "queued_followup",
        turnId,
        queueDepth: this.fifoQueue.length,
      };
    }

    this.startDrainLoop();
    return { action: "dispatched", turnId };
  }

  /**
   * Interrupts live acoustic playback and non-final narration ONLY.
   * Never cancels the active durable Superbot T3 run or drops FIFO follow-ups.
   */
  interruptAcousticOnly(reason = "acoustic_barge_in"): void {
    this.onPreemptNarration?.();
    this.record("acoustic_interrupted", {
      turnId: this.activeTurn?.turnId,
      runId: this.activeTurn?.runId ?? undefined,
      reason,
    });
    try {
      const pending = this.interruptSpeech?.();
      if (pending && typeof (pending as Promise<unknown>).catch === "function") {
        void (pending as Promise<unknown>).catch(() => undefined);
      }
    } catch {
      // Session may already be idle or closed.
    }
  }

  /**
   * Explicit Stop / Disconnect / Server Interrupt: silences acoustic playback, clears any
   * pending FIFO follow-ups, and aborts the active T3 turn cleanly.
   */
  cancelAll(reason = "explicit_stop"): void {
    this.generation += 1;
    this.fifoQueue.length = 0;
    this.routingController.abort();
    this.routingController = new AbortController();
    for (const correction of this.corrections) correction.abort(new Error(reason));
    this.onPreemptNarration?.();
    const current = this.activeTurn;
    this.record("explicit_cancel", {
      turnId: current?.turnId,
      runId: current?.runId ?? undefined,
      reason,
    });
    if (current) {
      if (!this.cancelledTurnIds.includes(current.turnId)) {
        this.cancelledTurnIds.push(current.turnId);
      }
      if (!current.controller.signal.aborted) {
        current.controller.abort(new Error(reason));
      }
    }
    this.lastProgressMilestone = null;
    try {
      const pending = this.interruptSpeech?.();
      if (pending && typeof (pending as Promise<unknown>).catch === "function") {
        void (pending as Promise<unknown>).catch(() => undefined);
      }
    } catch {
      // Session may already be idle or closed.
    }
  }

  close(reason = "coordinator_closed"): void {
    if (this.closed) return;
    this.closed = true;
    this.cancelAll(reason);
  }

  async waitForIdle(): Promise<void> {
    await this.routeTail;
    await this.drainPromise;
  }

  getProjection(): CoordinatorProjection {
    return {
      threadId: this.threadId,
      activeTurnId: this.activeTurn?.turnId ?? null,
      activeRunId: this.activeTurn?.runId ?? null,
      queuedTurnIds: this.fifoQueue.map((entry) => entry.turnId),
      dispatchedTurnIds: [...this.dispatchedTurnIds],
      completedTurnIds: [...this.completedTurnIds],
      cancelledTurnIds: [...this.cancelledTurnIds],
      events: [...this.events],
    };
  }

  private startDrainLoop(): void {
    if (this.draining || this.closed) return;
    this.draining = true;
    this.drainPromise = (async () => {
      try {
        while (!this.closed && this.fifoQueue.length > 0) {
          const next = this.fifoQueue.shift();
          if (!next) break;
          await this.executeTurn(next);
        }
      } finally {
        this.draining = false;
      }
    })();
  }

  private async executeTurn(entry: QueuedTurn): Promise<void> {
    const runGeneration = this.generation;
    const { adopted } = entry;
    const cancelController = adopted?.controller ?? new AbortController();
    const active = {
      turnId: entry.turnId,
      runId: null as string | null,
      controller: cancelController,
    };
    this.activeTurn = active;
    this.lastProgressMilestone = null;
    this.dispatchedTurnIds.push(entry.turnId);
    this.record("turn_dispatched", { turnId: entry.turnId });

    const timeoutController = new AbortController();
    const timedOut = Promise.withResolvers<null>();
    const timer = setTimeout(() => {
      if (!timeoutController.signal.aborted) {
        this.onPreemptNarration?.(entry.turnId);
        timeoutController.abort(new Error("T3 turn wait timed out."));
        adopted?.controller.abort(timeoutController.signal.reason);
      }
      timedOut.resolve(null);
    }, this.maxTurnWaitMs);
    const turnSignal = AbortSignal.any([cancelController.signal, timeoutController.signal]);

    let accepted = false;
    let acceptedAt = 0;
    let finalArrived = false;
    let lastProgressAt = 0;
    let lastSpokenMilestone: T3TurnProgressMilestone | null = null;
    let progressCount = 0;

    const isStillValid = () =>
      !this.closed &&
      this.generation === runGeneration &&
      this.activeTurn === active &&
      !turnSignal.aborted;

    const onRunCreated = (info: RunCreatedInfo) => {
      if (!isStillValid()) return;
      active.runId = info.runId;
      this.onActiveRunChanged?.(info.runId);
      this.onObservedModel?.(info.modelSelection.instanceId, info.modelSelection.model);
    };

    try {
      if (adopted) {
        accepted = true;
        onRunCreated(adopted.run);
      }
      const submitPromise =
        adopted?.result ??
        this.client.submitTurn({
          threadId: this.threadId,
          text: entry.text,
          turnId: entry.turnId,
          effort: entry.effort,
          correlationId: this.diagnostics?.correlationId,
          signal: turnSignal,
          queueAfterActive: entry.acknowledgedAsFollowUp || this.corrections.size > 0,
          onAccepted: () => {
            if (accepted || finalArrived || !isStillValid()) return;
            accepted = true;
            acceptedAt = this.now();
            this.record("turn_accepted", { turnId: entry.turnId });
            if (!entry.acknowledgedAsFollowUp && entry.narrate) {
              this.record("early_plan_scheduled", { turnId: entry.turnId });
              this.scheduleSpeech(
                this.earlyPlan ? encodePlanSegment(entry.turnId, entry.text) : ACK_MARKER,
              );
            }
          },
          onRunCreated,
          onProgress: (event) => {
            if (
              !accepted ||
              finalArrived ||
              !active.runId ||
              event.runId !== active.runId ||
              event.turnId !== entry.turnId ||
              !isStillValid()
            ) {
              return;
            }
            // Record the latest step immediately so a follow-up receipt can name it,
            // even if spoken progress is still delayed or rate-limited.
            this.lastProgressMilestone = event.milestone;
            if (!entry.narrate || event.milestone === lastSpokenMilestone) {
              return;
            }
            if (progressCount >= this.maxProgressUpdatesPerTurn) {
              return;
            }
            const nowMs = this.now();
            if (progressCount === 0) {
              if (nowMs - acceptedAt < this.progressInitialDelayMs) {
                return;
              }
            } else if (nowMs - lastProgressAt < this.progressMinIntervalMs) {
              return;
            }
            lastSpokenMilestone = event.milestone;
            lastProgressAt = nowMs;
            progressCount += 1;
            this.record("milestone_scheduled", {
              turnId: entry.turnId,
              runId: active.runId,
              milestone: event.milestone,
            });
            this.scheduleSpeech(
              encodeProgressSegment({
                turnId: entry.turnId,
                runId: active.runId,
                milestone: event.milestone,
              }),
            );
          },
        });
      void submitPromise.catch(() => undefined);
      const result = await Promise.race([submitPromise, timedOut.promise]);
      if (result === null || timeoutController.signal.aborted) {
        this.record("turn_timed_out", {
          turnId: entry.turnId,
          runId: active.runId ?? undefined,
        });
        return;
      }

      finalArrived = true;
      this.onObservedModel?.(result.modelSelection.instanceId, result.modelSelection.model);
      if (result.runId) {
        active.runId = result.runId;
      }

      if (
        isStillValid() &&
        accepted &&
        active.runId &&
        result.runId === active.runId &&
        result.status === "completed" &&
        result.text
      ) {
        // Preempt only this turn's stale non-final narration; preserve any later follow-up receipt.
        this.onPreemptNarration?.(entry.turnId);
        this.completedTurnIds.push(entry.turnId);
        this.record("final_scheduled", { turnId: entry.turnId, runId: active.runId });
        this.recentSpeech.note(result.text);
        this.scheduleSpeech(`${RESULT_MARKER}${result.text}`);
        this.record("turn_completed", { turnId: entry.turnId, runId: active.runId });
      }
    } catch {
      if (cancelController.signal.aborted && !this.cancelledTurnIds.includes(entry.turnId)) {
        this.cancelledTurnIds.push(entry.turnId);
      }
    } finally {
      clearTimeout(timer);
      if (this.activeTurn === active) {
        this.activeTurn = null;
        this.lastProgressMilestone = null;
        this.onActiveRunChanged?.(null);
      }
    }
  }
}
