import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  CommandId,
  MessageId,
  ThreadId,
  VOICE_UTTERANCE_PREFIX,
  isProviderNativeSubagentThread,
  type AuthEnvironmentScope,
  type EnvironmentId,
  type ModelSelection,
  type OrchestrationV2ThreadShell,
  type ProjectId,
  type ProviderInteractionMode,
  type RunId,
  type RuntimeMode,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { ServerEnvironment } from "../environment/ServerEnvironment.ts";
import { looksLikeSecret } from "../memory/secretFilter.ts";
import { classifyVoiceTurn } from "../voice/turnFilter.ts";
import * as ProjectStore from "./ProjectStore.ts";
import * as ThreadLaunchService from "./ThreadLaunchService.ts";
import * as ThreadManagementService from "./ThreadManagementService.ts";

const BUSY_TASK_STATUSES: ReadonlySet<OrchestrationV2ThreadShell["status"]> = new Set([
  "preparing",
  "queued",
  "starting",
  "running",
  "waiting",
]);

const AMBIENT_GREETING_OR_COURTESY =
  /^(?:(?:hey|hi|hello|yo|hiya|thanks|thank you|thx|cheers|good morning|good afternoon|good evening|sounds good|all good|okay cool|ok cool|okay thanks|ok thanks|cool|awesome|great|nice|got it|okay|ok|alright|no worries|never mind|nevermind)(?:\s+(?:superbot|there|man|buddy|friend|thanks|thank you))?[.!?,]*)$/i;

const EXPLICIT_INDEPENDENT_TASK_CUES =
  /\b(?:separate task|new task|another task|different task|fresh task|independent(?:ly)?|in parallel|meanwhile|on the side|unrelated)\b/i;

const GENERIC_SCOPE_STOPWORDS = new Set([
  "a",
  "an",
  "the",
  "this",
  "that",
  "it",
  "them",
  "those",
  "these",
  "thing",
  "stuff",
  "one",
  "please",
  "can",
  "could",
  "would",
  "just",
  "go",
  "ahead",
  "also",
  "too",
  "now",
  "then",
  "for",
  "me",
  "my",
  "on",
  "in",
  "to",
  "of",
  "with",
  "about",
  "and",
  "or",
  "do",
  "handle",
  "fix",
  "check",
  "run",
  "update",
  "continue",
  "work",
  "task",
  "thread",
  "follow",
  "up",
  "followup",
  "status",
]);

const TITLE_MATCH_STOPWORDS = new Set([
  "a",
  "an",
  "the",
  "to",
  "of",
  "in",
  "on",
  "for",
  "and",
  "or",
  "with",
  "task",
  "thread",
  "work",
  "fix",
  "check",
  "update",
  "run",
  "test",
]);

const CONFIDENT_FOLLOWUP_THRESHOLD = 45;
const CONFIDENT_FOLLOWUP_MARGIN = 20;
const MAX_TASK_TITLE_CHARS = 72;

export type SuperbotExplicitTargetRefusalReason =
  | "unauthorized"
  | "cross-environment"
  | "superbot-self"
  | "not-found"
  | "deleted"
  | "archived"
  | "ineligible"
  | "workspace-unavailable";

export interface SuperbotTaskCandidate {
  readonly threadId: ThreadId;
  readonly projectId: ProjectId;
  readonly title: string;
  readonly status: OrchestrationV2ThreadShell["status"];
  readonly hasPendingApproval: boolean;
  readonly hasPendingUserInput: boolean;
}

export interface SuperbotExplicitTargetCandidate {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly resolved?: SuperbotTaskCandidate | undefined;
  readonly refusalReason?: SuperbotExplicitTargetRefusalReason | undefined;
}

export type SuperbotTaskRoutePlan =
  | {
      readonly action: "ignore";
      readonly reason: "ambient-chatter" | "secret-redacted";
    }
  | {
      readonly action: "refuse_explicit_target";
      readonly reason: SuperbotExplicitTargetRefusalReason;
      readonly targetThreadId: ThreadId;
      readonly detail: string;
    }
  | {
      readonly action: "clarify_scope";
      readonly reason: "missing-task-scope";
      readonly detail: string;
    }
  | {
      readonly action: "route_existing_task";
      readonly matchReason: "explicit-target" | "confident-followup";
      readonly targetThreadId: ThreadId;
      readonly targetTitle: string;
      readonly deliveryMode: "queue" | "immediate";
      readonly scopedInstruction: string;
      readonly requiresApprovalNotice: boolean;
    }
  | {
      readonly action: "create_new_task";
      readonly reason: "independent" | "uncertain-match";
      readonly title: string;
      readonly scopedInstruction: string;
    };

export class SuperbotTaskRoutingError extends Schema.TaggedError<SuperbotTaskRoutingError>()(
  "SuperbotTaskRoutingError",
  {
    reason: Schema.Literals([
      "unauthorized",
      "superbot-unavailable",
      "runtime-unavailable",
      "dispatch-failed",
    ]),
    detail: Schema.String,
  },
) {
  override get message(): string {
    return this.detail;
  }
}

function isSuperbotTaskBusy(status: OrchestrationV2ThreadShell["status"]): boolean {
  return BUSY_TASK_STATUSES.has(status);
}

function hasSuperbotTaskPendingApproval(shell: OrchestrationV2ThreadShell): boolean {
  return (
    shell.pendingRuntimeRequest !== null &&
    shell.pendingRuntimeRequest.kind !== "user_input" &&
    shell.pendingRuntimeRequest.kind !== "auth_refresh"
  );
}

function extractScopedWorkInstruction(rawInput: string): {
  readonly text: string;
  readonly redacted: boolean;
} {
  const withoutVoicePrefix = rawInput.startsWith(VOICE_UTTERANCE_PREFIX)
    ? rawInput.slice(VOICE_UTTERANCE_PREFIX.length)
    : rawInput;
  const cleaned = withoutVoicePrefix.replace(/\s+/g, " ").trim();
  if (cleaned.length === 0) {
    return { text: "", redacted: false };
  }
  if (looksLikeSecret(cleaned)) {
    return { text: "", redacted: true };
  }
  return { text: cleaned, redacted: false };
}

function normalizeForMatching(text: string): string {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^a-z0-9/._-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function tokenizeDistinctive(text: string, stopwords: ReadonlySet<string>): ReadonlyArray<string> {
  const normalized = normalizeForMatching(text);
  if (!normalized) return [];
  const seen = new Set<string>();
  const tokens: string[] = [];
  for (const raw of normalized.split(" ")) {
    const token = raw.replace(/^[/._-]+|[/._-]+$/g, "");
    if (token.length < 2 || stopwords.has(token) || seen.has(token)) continue;
    seen.add(token);
    tokens.push(token);
  }
  return tokens;
}

function isAmbientChatter(cleaned: string): boolean {
  if (cleaned.length === 0) return true;
  if (AMBIENT_GREETING_OR_COURTESY.test(cleaned)) return true;
  const classified = classifyVoiceTurn(cleaned, false);
  return classified.kind !== "utterance";
}

function hasConcreteTaskScope(cleaned: string): boolean {
  const substantive = tokenizeDistinctive(cleaned, GENERIC_SCOPE_STOPWORDS);
  return substantive.length > 0;
}

function deriveNewTaskTitle(scopedInstruction: string): string {
  const stripped = scopedInstruction
    .replace(
      /^(?:please\s+)?(?:start|create|open|launch)\s+(?:a\s+)?(?:new|separate|another|fresh)\s+(?:task|thread)\s+(?:to|for)\s+/i,
      "",
    )
    .replace(/^(?:also|meanwhile|in parallel|separately|on the side)[,:\s]+/i, "")
    .trim();
  const base = stripped || scopedInstruction;
  const sentence = base.split(/[.!?\n]/)[0]?.trim() || base;
  const capitalized = sentence.length > 0 ? sentence[0]!.toUpperCase() + sentence.slice(1) : "Task";
  if (capitalized.length <= MAX_TASK_TITLE_CHARS) return capitalized;
  return `${capitalized.slice(0, MAX_TASK_TITLE_CHARS - 1).trimEnd()}…`;
}

function explicitRefusalDetail(reason: SuperbotExplicitTargetRefusalReason): string {
  switch (reason) {
    case "unauthorized":
      return "Not authorized to route work to the selected task thread.";
    case "cross-environment":
      return "Cannot route work to a task thread in another environment.";
    case "superbot-self":
      return "Cannot route task work to the durable Superbot chat itself.";
    case "not-found":
    case "deleted":
      return "The explicitly targeted task thread is unavailable.";
    case "archived":
      return "The explicitly targeted task thread is archived and cannot receive new work.";
    case "ineligible":
      return "The explicitly targeted thread is ineligible for Superbot task routing.";
    case "workspace-unavailable":
      return "The explicitly targeted task thread's workspace is unavailable.";
  }
}

function scoreCandidateFollowUpMatch(
  normalizedUtterance: string,
  utteranceTokens: ReadonlySet<string>,
  candidate: SuperbotTaskCandidate,
): number {
  const normalizedTitle = normalizeForMatching(candidate.title);
  if (normalizedTitle.length >= 3) {
    const escapedTitle = normalizedTitle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (new RegExp(`(?:^|\\s)${escapedTitle}(?:$|\\s)`).test(normalizedUtterance)) {
      return 100 + normalizedTitle.length;
    }
  }

  const titleTokens = tokenizeDistinctive(candidate.title, TITLE_MATCH_STOPWORDS);
  if (titleTokens.length === 0) return 0;

  const matchedTokens = titleTokens.filter((token) => utteranceTokens.has(token));
  if (matchedTokens.length === 0) return 0;

  const ratio = matchedTokens.length / titleTokens.length;
  // Require either full title token coverage for multi-token titles, or >= 2 matching distinctive
  // tokens covering at least half of the title, or a single distinctive >= 6-char identifier token
  // when the title itself has only 1 distinctive token.
  if (titleTokens.length === 1) {
    const only = titleTokens[0]!;
    return only.length >= 6 ? 50 + only.length : 0;
  }
  if (matchedTokens.length >= 2 && ratio >= 0.5) {
    return 40 + matchedTokens.length * 15 + Math.round(ratio * 20);
  }
  return 0;
}

/**
 * Pure deterministic Superbot task router: fails closed on ambient chatter, missing scope, and
 * forbidden explicit targets; queues busy target follow-ups FIFO; creates a new task on independent or uncertain matches.
 */
export function planSuperbotTaskRoute(input: {
  readonly rawText: string;
  readonly localEnvironmentId: EnvironmentId;
  readonly explicitTarget?: SuperbotExplicitTargetCandidate | undefined;
  readonly activeCandidates: ReadonlyArray<SuperbotTaskCandidate>;
}): SuperbotTaskRoutePlan {
  const extracted = extractScopedWorkInstruction(input.rawText);
  if (extracted.redacted) {
    return { action: "ignore", reason: "secret-redacted" };
  }
  const scopedInstruction = extracted.text;
  if (isAmbientChatter(scopedInstruction)) {
    return { action: "ignore", reason: "ambient-chatter" };
  }

  if (input.explicitTarget !== undefined) {
    if (input.explicitTarget.refusalReason !== undefined) {
      return {
        action: "refuse_explicit_target",
        reason: input.explicitTarget.refusalReason,
        targetThreadId: input.explicitTarget.threadId,
        detail: explicitRefusalDetail(input.explicitTarget.refusalReason),
      };
    }
    if (input.explicitTarget.environmentId !== input.localEnvironmentId) {
      return {
        action: "refuse_explicit_target",
        reason: "cross-environment",
        targetThreadId: input.explicitTarget.threadId,
        detail: explicitRefusalDetail("cross-environment"),
      };
    }
    const target = input.explicitTarget.resolved;
    if (target === undefined) {
      return {
        action: "refuse_explicit_target",
        reason: "not-found",
        targetThreadId: input.explicitTarget.threadId,
        detail: explicitRefusalDetail("not-found"),
      };
    }
    return {
      action: "route_existing_task",
      matchReason: "explicit-target",
      targetThreadId: target.threadId,
      targetTitle: target.title,
      deliveryMode: isSuperbotTaskBusy(target.status) ? "queue" : "immediate",
      scopedInstruction,
      requiresApprovalNotice: target.hasPendingApproval || target.hasPendingUserInput,
    };
  }

  if (!hasConcreteTaskScope(scopedInstruction)) {
    return {
      action: "clarify_scope",
      reason: "missing-task-scope",
      detail:
        "Task scope is missing; ask what concrete work to perform instead of inventing scope.",
    };
  }

  if (EXPLICIT_INDEPENDENT_TASK_CUES.test(scopedInstruction)) {
    return {
      action: "create_new_task",
      reason: "independent",
      title: deriveNewTaskTitle(scopedInstruction),
      scopedInstruction,
    };
  }

  const normalizedUtterance = normalizeForMatching(scopedInstruction);
  const utteranceTokens = new Set(tokenizeDistinctive(scopedInstruction, TITLE_MATCH_STOPWORDS));
  const scored = input.activeCandidates
    .map((candidate) => ({
      candidate,
      score: scoreCandidateFollowUpMatch(normalizedUtterance, utteranceTokens, candidate),
    }))
    .filter((entry) => entry.score > 0)
    .sort((left, right) => right.score - left.score);

  const best = scored[0];
  const second = scored[1];
  if (
    best !== undefined &&
    best.score >= CONFIDENT_FOLLOWUP_THRESHOLD &&
    (second === undefined ||
      (second.score < CONFIDENT_FOLLOWUP_THRESHOLD &&
        best.score - second.score >= CONFIDENT_FOLLOWUP_MARGIN))
  ) {
    return {
      action: "route_existing_task",
      matchReason: "confident-followup",
      targetThreadId: best.candidate.threadId,
      targetTitle: best.candidate.title,
      deliveryMode: isSuperbotTaskBusy(best.candidate.status) ? "queue" : "immediate",
      scopedInstruction,
      requiresApprovalNotice:
        best.candidate.hasPendingApproval || best.candidate.hasPendingUserInput,
    };
  }

  return {
    action: "create_new_task",
    reason: scored.length === 0 ? "independent" : "uncertain-match",
    title: deriveNewTaskTitle(scopedInstruction),
    scopedInstruction,
  };
}

export type SuperbotTaskRouteExecutionResult =
  | {
      readonly action: "ignore";
      readonly plan: Extract<SuperbotTaskRoutePlan, { readonly action: "ignore" }>;
    }
  | {
      readonly action: "refuse_explicit_target";
      readonly plan: Extract<SuperbotTaskRoutePlan, { readonly action: "refuse_explicit_target" }>;
    }
  | {
      readonly action: "clarify_scope";
      readonly plan: Extract<SuperbotTaskRoutePlan, { readonly action: "clarify_scope" }>;
    }
  | {
      readonly action: "route_existing_task";
      readonly plan: Extract<SuperbotTaskRoutePlan, { readonly action: "route_existing_task" }>;
      readonly threadId: ThreadId;
      readonly runId: RunId;
      readonly messageId: MessageId;
      readonly delivery: "started" | "queued" | "steered" | "restarted";
    }
  | {
      readonly action: "create_new_task";
      readonly plan: Extract<SuperbotTaskRoutePlan, { readonly action: "create_new_task" }>;
      readonly threadId: ThreadId;
      readonly runId: RunId | null;
      readonly messageId: MessageId;
      readonly resumed: boolean;
    };

function toCandidate(shell: OrchestrationV2ThreadShell): SuperbotTaskCandidate {
  return {
    threadId: shell.id,
    projectId: shell.projectId,
    title: shell.title.trim() || "Untitled thread",
    status: shell.status,
    hasPendingApproval: hasSuperbotTaskPendingApproval(shell),
    hasPendingUserInput: shell.pendingRuntimeRequest?.kind === "user_input",
  };
}

/**
 * Shared server-side execution entry point for Superbot task routing across Desktop and iOS.
 * Enforces caller authorization, explicit target fail-closed validation, busy-task FIFO queueing,
 * concurrent new-task creation for independent/uncertain matches, and raw transcript separation.
 */
export const executeSuperbotTaskRoute = Effect.fn("SuperbotTaskRouting.executeSuperbotTaskRoute")(
  function* (input: {
    readonly superbotThreadId: ThreadId;
    readonly clientRequestId: string;
    readonly rawText: string;
    readonly callerScopes: ReadonlyArray<AuthEnvironmentScope>;
    readonly explicitTarget?:
      | { readonly environmentId: EnvironmentId; readonly threadId: ThreadId }
      | undefined;
    readonly defaultProjectId?: ProjectId | undefined;
    readonly defaultModelSelection?: ModelSelection | undefined;
    readonly defaultRuntimeMode?: RuntimeMode | undefined;
    readonly defaultInteractionMode?: ProviderInteractionMode | undefined;
  }) {
    const canRead = input.callerScopes.includes(AuthOrchestrationReadScope);
    const canOperate = input.callerScopes.includes(AuthOrchestrationOperateScope);
    if (!canRead || !canOperate) {
      if (input.explicitTarget !== undefined) {
        const plan: Extract<SuperbotTaskRoutePlan, { readonly action: "refuse_explicit_target" }> =
          {
            action: "refuse_explicit_target",
            reason: "unauthorized",
            targetThreadId: input.explicitTarget.threadId,
            detail: explicitRefusalDetail("unauthorized"),
          };
        return {
          action: "refuse_explicit_target",
          plan,
        } satisfies SuperbotTaskRouteExecutionResult;
      }
      return yield* new SuperbotTaskRoutingError({
        reason: "unauthorized",
        detail: "Not authorized to route Superbot tasks.",
      });
    }

    const serverEnvironment = yield* Effect.serviceOption(ServerEnvironment);
    const projects = yield* Effect.serviceOption(ProjectStore.ProjectStoreV2);
    if (Option.isNone(serverEnvironment) || Option.isNone(projects)) {
      return yield* new SuperbotTaskRoutingError({
        reason: "runtime-unavailable",
        detail: "Superbot task routing dependencies are unavailable in this runtime.",
      });
    }

    const localEnvironmentId = yield* serverEnvironment.value.getEnvironmentId;
    const threads = yield* ThreadManagementService.ThreadManagementService;
    const launches = yield* ThreadLaunchService.ThreadLaunchService;

    const superbotShell = yield* threads.getThreadShell(input.superbotThreadId).pipe(
      Effect.tapError((cause) =>
        Effect.logWarning("Failed to read durable Superbot thread shell", {
          superbotThreadId: input.superbotThreadId,
          cause,
        }),
      ),
      Effect.mapError(
        () =>
          new SuperbotTaskRoutingError({
            reason: "superbot-unavailable",
            detail: "The durable Superbot thread is unavailable.",
          }),
      ),
    );
    if (
      superbotShell === null ||
      superbotShell.deletedAt !== null ||
      superbotShell.archivedAt !== null
    ) {
      return yield* new SuperbotTaskRoutingError({
        reason: "superbot-unavailable",
        detail: "The durable Superbot thread is unavailable.",
      });
    }

    let explicitCandidate: SuperbotExplicitTargetCandidate | undefined;
    if (input.explicitTarget !== undefined) {
      const requested = input.explicitTarget;
      if (requested.environmentId !== localEnvironmentId) {
        explicitCandidate = {
          environmentId: requested.environmentId,
          threadId: requested.threadId,
          refusalReason: "cross-environment",
        };
      } else if (requested.threadId === input.superbotThreadId) {
        explicitCandidate = {
          environmentId: requested.environmentId,
          threadId: requested.threadId,
          refusalReason: "superbot-self",
        };
      } else {
        const shell = yield* threads
          .getThreadShell(requested.threadId)
          .pipe(Effect.orElseSucceed(() => null));
        if (shell === null) {
          explicitCandidate = {
            environmentId: requested.environmentId,
            threadId: requested.threadId,
            refusalReason: "not-found",
          };
        } else if (shell.deletedAt !== null) {
          explicitCandidate = {
            environmentId: requested.environmentId,
            threadId: requested.threadId,
            refusalReason: "deleted",
          };
        } else if (shell.archivedAt !== null) {
          explicitCandidate = {
            environmentId: requested.environmentId,
            threadId: requested.threadId,
            refusalReason: "archived",
          };
        } else if (shell.lineage.sideChat === true || isProviderNativeSubagentThread(shell)) {
          explicitCandidate = {
            environmentId: requested.environmentId,
            threadId: requested.threadId,
            refusalReason: "ineligible",
          };
        } else {
          const project = yield* projects.value
            .getShell(shell.projectId)
            .pipe(Effect.orElseSucceed(() => Option.none()));
          if (Option.isNone(project)) {
            explicitCandidate = {
              environmentId: requested.environmentId,
              threadId: requested.threadId,
              refusalReason: "workspace-unavailable",
            };
          } else {
            explicitCandidate = {
              environmentId: requested.environmentId,
              threadId: requested.threadId,
              resolved: toCandidate(shell),
            };
          }
        }
      }
    }

    const requestKey = encodeURIComponent(input.clientRequestId.trim() || "default");
    const launchKey = `superbot-route:launch:${encodeURIComponent(input.superbotThreadId)}:${requestKey}`;
    const launchThreadId = ThreadId.make(launchKey);
    const existingLaunchedShell = yield* threads
      .getThreadShell(launchThreadId)
      .pipe(Effect.orElseSucceed(() => null));

    const snapshot = yield* threads.getShellSnapshot().pipe(
      Effect.tapError((cause) =>
        Effect.logWarning("Failed to read active task thread shells", {
          superbotThreadId: input.superbotThreadId,
          cause,
        }),
      ),
      Effect.mapError(
        () =>
          new SuperbotTaskRoutingError({
            reason: "runtime-unavailable",
            detail: "Failed to read active task threads.",
          }),
      ),
    );
    const activeCandidates: SuperbotTaskCandidate[] = snapshot.threads
      .filter(
        (shell) =>
          shell.id !== input.superbotThreadId &&
          shell.id !== launchThreadId &&
          shell.deletedAt === null &&
          shell.archivedAt === null &&
          shell.lineage.sideChat !== true &&
          !isProviderNativeSubagentThread(shell),
      )
      .map(toCandidate);

    const plan = planSuperbotTaskRoute({
      rawText: input.rawText,
      localEnvironmentId,
      explicitTarget: explicitCandidate,
      activeCandidates,
    });

    if (plan.action === "ignore") {
      return { action: "ignore", plan } satisfies SuperbotTaskRouteExecutionResult;
    }
    if (plan.action === "refuse_explicit_target") {
      return { action: "refuse_explicit_target", plan } satisfies SuperbotTaskRouteExecutionResult;
    }
    if (plan.action === "clarify_scope") {
      return { action: "clarify_scope", plan } satisfies SuperbotTaskRouteExecutionResult;
    }

    if (plan.action === "route_existing_task" && existingLaunchedShell === null) {
      const targetCandidate =
        explicitCandidate?.resolved?.threadId === plan.targetThreadId
          ? explicitCandidate.resolved
          : activeCandidates.find((candidate) => candidate.threadId === plan.targetThreadId);
      if (targetCandidate === undefined) {
        return {
          action: "refuse_explicit_target",
          plan: {
            action: "refuse_explicit_target",
            reason: "not-found",
            targetThreadId: plan.targetThreadId,
            detail: explicitRefusalDetail("not-found"),
          },
        } satisfies SuperbotTaskRouteExecutionResult;
      }

      const commandId = CommandId.make(
        `superbot-route:send:${encodeURIComponent(input.superbotThreadId)}:${encodeURIComponent(plan.targetThreadId)}:${requestKey}`,
      );
      const messageId = MessageId.make(
        `msg:superbot-route:send:${encodeURIComponent(input.superbotThreadId)}:${encodeURIComponent(plan.targetThreadId)}:${requestKey}`,
      );
      const sent = yield* threads
        .sendToThread({
          projectId: targetCandidate.projectId,
          commandId,
          threadId: plan.targetThreadId,
          messageId,
          senderThreadId: input.superbotThreadId,
          text: plan.scopedInstruction,
          attachments: [],
          mode: plan.deliveryMode,
          createdBy: "agent",
          creationSource: "mcp",
        })
        .pipe(
          Effect.mapError(
            (cause) =>
              new SuperbotTaskRoutingError({
                reason: "dispatch-failed",
                detail: `Failed to route follow-up to task ${plan.targetThreadId}: ${String(cause)}`,
              }),
          ),
        );

      return {
        action: "route_existing_task",
        plan,
        threadId: plan.targetThreadId,
        runId: sent.run.id,
        messageId: sent.message.id,
        delivery: sent.delivery,
      } satisfies SuperbotTaskRouteExecutionResult;
    }

    const createPlan: Extract<SuperbotTaskRoutePlan, { readonly action: "create_new_task" }> =
      plan.action === "create_new_task"
        ? plan
        : {
            action: "create_new_task",
            reason: "uncertain-match",
            title: existingLaunchedShell?.title ?? deriveNewTaskTitle(plan.scopedInstruction),
            scopedInstruction: plan.scopedInstruction,
          };
    const commandId = CommandId.make(launchKey);
    const threadId = launchThreadId;
    const messageId = MessageId.make(`msg:${launchKey}`);
    const launched = yield* launches
      .launch({
        commandId,
        threadId,
        projectId: input.defaultProjectId ?? superbotShell.projectId,
        title: createPlan.title,
        modelSelection: input.defaultModelSelection ?? superbotShell.modelSelection,
        runtimeMode: input.defaultRuntimeMode ?? superbotShell.runtimeMode,
        interactionMode: input.defaultInteractionMode ?? superbotShell.interactionMode,
        workspaceStrategy: { type: "root" },
        initialMessage: {
          messageId,
          senderThreadId: input.superbotThreadId,
          text: createPlan.scopedInstruction,
          attachments: [],
        },
        createdBy: "agent",
        creationSource: "mcp",
      })
      .pipe(
        Effect.mapError(
          (cause) =>
            new SuperbotTaskRoutingError({
              reason: "dispatch-failed",
              detail: `Failed to launch new concurrent Superbot task: ${String(cause)}`,
            }),
        ),
      );

    const run = launched.projection.runs.find((candidate) => candidate.userMessageId === messageId);
    return {
      action: "create_new_task",
      plan: createPlan,
      threadId: launched.threadId,
      runId: run?.id ?? null,
      messageId,
      resumed: launched.resumed,
    } satisfies SuperbotTaskRouteExecutionResult;
  },
);
