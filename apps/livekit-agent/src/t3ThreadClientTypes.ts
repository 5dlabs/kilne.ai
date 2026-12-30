import * as Schema from "effect/Schema";
import type { ModelSelection, OrchestrationV2RunStatus } from "@t3tools/contracts";

export interface T3ThreadSummary {
  readonly threadId: string;
  readonly title: string;
  readonly providerInstanceId: string;
  readonly modelSelection: ModelSelection;
}

export const T3_TURN_PROGRESS_MILESTONES = [
  "planning",
  "inspecting_files",
  "searching_web",
  "running_checks",
  "editing_files",
  "delegating_work",
  "waiting_for_input",
  "wrapping_up",
] as const;

export type T3TurnProgressMilestone = (typeof T3_TURN_PROGRESS_MILESTONES)[number];

const T3_TURN_PROGRESS_MILESTONE_SET = new Set<string>(T3_TURN_PROGRESS_MILESTONES);

export function isProgressMilestone(value: unknown): value is T3TurnProgressMilestone {
  return typeof value === "string" && T3_TURN_PROGRESS_MILESTONE_SET.has(value);
}

export interface T3TurnProgressEvent {
  readonly runId: string;
  readonly turnId: string;
  readonly sequence: number;
  readonly milestone: T3TurnProgressMilestone;
}

/** Audit-only hint on a handed-off voice turn; the Named Talk thread pins its own model. */
export type T3TurnEffort = "light" | "heavy";

export const NOW_MAP_SECTION_NAMES = [
  "where",
  "who",
  "capabilities",
  "problem",
  "work",
  "conversation",
] as const;

export type NowMapSectionName = (typeof NOW_MAP_SECTION_NAMES)[number];

export interface NowMapTask {
  readonly threadId: string;
  readonly title: string;
  readonly status: string;
  readonly runId: string | null;
}

/** The server's latest `now` frame: a stamped picture of server truth for quick local answers. */
export interface NowMapWhere {
  readonly environment: string;
  readonly project: string;
  readonly thread: string;
  readonly branch: string | null;
  readonly worktree: string | null;
}

export interface NowMapWho {
  readonly superbot: { readonly provider: string; readonly model: string };
  readonly workers: ReadonlyArray<{
    readonly threadId: string;
    readonly title: string;
    readonly provider: string;
    readonly model: string;
  }>;
}

export interface NowMap {
  readonly version: number;
  readonly builtAt: number;
  readonly text: string;
  readonly sections: ReadonlyArray<{ readonly name: NowMapSectionName; readonly asOf: number }>;
  readonly tasks: ReadonlyArray<NowMapTask>;
  /** Structured identity facts; they never expire. Null only from a server that predates them. */
  readonly where: NowMapWhere | null;
  readonly who: NowMapWho | null;
}

/** The correction failed before dispatch, so submitting it again cannot run it twice. */
export class T3SteerRejectedError extends Schema.TaggedError<T3SteerRejectedError>()(
  "T3SteerRejectedError",
  { message: Schema.String },
) {}

export const isSteerRejected = Schema.is(T3SteerRejectedError);

export interface T3TurnSubmitInput {
  readonly threadId: string;
  readonly text: string;
  readonly effort?: T3TurnEffort | undefined;
  readonly correlationId?: string | undefined;
  readonly turnId?: string;
  /**
   * Deliver into this running run instead of starting one. If the run ends first the server gives
   * the message its own run, reported through `onRunCreated` when it starts.
   */
  readonly steerRunId?: string | undefined;
  /** The server placed the message in `steerRunId`. It does not mean the agent acted on it. */
  readonly onSteered?: (() => void) | undefined;
  /** Wait behind the active run; without it the server may steer the text into that run. */
  readonly queueAfterActive?: boolean | undefined;
  readonly onAccepted?: () => void;
  readonly onProgress?: ((event: T3TurnProgressEvent) => void) | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly onRunCreated?:
    | ((info: {
        readonly runId: string;
        readonly messageId: string;
        readonly modelSelection: ModelSelection;
        readonly status: OrchestrationV2RunStatus;
      }) => void)
    | undefined;
  readonly onDelta?:
    | ((delta: {
        readonly text: string;
        readonly runId: string;
        readonly assistantMessageId: string;
        readonly streaming: boolean;
      }) => void)
    | undefined;
  readonly onRunUpdated?:
    | ((info: { readonly runId: string; readonly status: OrchestrationV2RunStatus }) => void)
    | undefined;
}

export interface T3TurnResult {
  readonly threadId: string;
  readonly messageId: string;
  readonly runId: string;
  readonly status: OrchestrationV2RunStatus;
  readonly text: string;
  readonly modelSelection: ModelSelection;
  readonly deltaCount: number;
  readonly cancelledByWorker: boolean;
}

export interface T3CancelRunInput {
  readonly threadId: string;
  readonly runId: string;
  readonly reason?: string | undefined;
}

export interface T3CancelRunResult {
  readonly cancelled: boolean;
  readonly commandType: "run.interrupt" | "queued-run.cancel" | "ignored";
  readonly runId: string;
  readonly reason: string;
}

export interface T3ThreadClient {
  /** Set when `submitTurn` honours `steerRunId`. Without it corrections wait their turn. */
  readonly canSteer?: true | undefined;
  verifyThreadAccess(threadId: string): Promise<T3ThreadSummary>;
  submitTurn(input: T3TurnSubmitInput): Promise<T3TurnResult>;
  cancelOwnedRun(input: T3CancelRunInput): Promise<T3CancelRunResult>;
  isOwnedRun(runId: string): boolean;
  close(): Promise<void>;
}
