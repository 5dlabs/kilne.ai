import {
  AuthOrchestrationReadScope,
  isProviderNativeSubagentThread,
  type AuthEnvironmentScope,
  type ComposerContextRecord,
  type OrchestrationMessageContext,
  type OrchestrationV2ThreadShell,
  type ThreadContextRecord,
  type ThreadId,
  type ThreadTaskContextSummary,
} from "@t3tools/contracts";
import { sanitizeComposerContextLabel } from "@t3tools/shared/composerContextReferences";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { ServerEnvironment } from "../environment/ServerEnvironment.ts";
import { looksLikeSecret } from "../memory/secretFilter.ts";
import * as ProjectStore from "./ProjectStore.ts";
import * as ThreadManagement from "./ThreadManagementService.ts";

const MAX_SUPERBOT_TASK_SUMMARY_CHARS = 800;

export class SuperbotTaskContextError extends Schema.TaggedError<SuperbotTaskContextError>()(
  "SuperbotTaskContextError",
  {
    reason: Schema.Literals([
      "unauthorized",
      "guest-not-allowed",
      "multiple-task-contexts",
      "cross-environment",
      "unavailable",
      "archived",
      "ineligible",
      "workspace-unavailable",
    ]),
    detail: Schema.String,
  },
) {
  override get message(): string {
    return this.detail;
  }
}

function isSuperbotTaskContextRecord(
  record: ComposerContextRecord,
): record is ThreadContextRecord & { readonly scopeMode: "superbot-task" } {
  return record.kind === "thread" && "scopeMode" in record && record.scopeMode === "superbot-task";
}

function isPendingApprovalRequest(shell: OrchestrationV2ThreadShell): boolean {
  return (
    shell.pendingRuntimeRequest !== null &&
    shell.pendingRuntimeRequest.kind !== "user_input" &&
    shell.pendingRuntimeRequest.kind !== "auth_refresh"
  );
}

export function superbotTaskProgressLabel(shell: OrchestrationV2ThreadShell): string {
  if (isPendingApprovalRequest(shell)) return "Needs approval";
  if (shell.pendingRuntimeRequest?.kind === "user_input") return "Needs input";
  if (shell.blockedOnThreadWait) return "Waiting on thread";
  switch (shell.status) {
    case "preparing":
      return "Preparing";
    case "queued":
      return "Queued";
    case "starting":
      return "Starting";
    case "running":
      return "Running";
    case "waiting":
      return "Waiting";
    case "completed":
      return "Done";
    case "failed":
      return "Failed";
    case "interrupted":
    case "cancelled":
    case "rolled_back":
      return "Stopped";
    case "idle":
      return "Idle";
  }
}

function sanitizeBoundedSummary(raw: string | null | undefined): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.replace(/\s+/g, " ").trim();
  if (trimmed.length === 0) return undefined;
  if (looksLikeSecret(trimmed)) return "[redacted]";
  if (trimmed.length <= MAX_SUPERBOT_TASK_SUMMARY_CHARS) return trimmed;
  return `${trimmed.slice(0, MAX_SUPERBOT_TASK_SUMMARY_CHARS - 1).trimEnd()}…`;
}

/**
 * Fails closed for `superbot-task` ThreadContextRecords: verifies caller read scope,
 * local active thread/workspace ownership, strips client-supplied summaries, and attaches
 * a bounded secret-filtered read-only progress snapshot.
 */
export const resolveMessageSuperbotTaskContext = Effect.fn(
  "SuperbotTaskContext.resolveMessageSuperbotTaskContext",
)(function* (input: {
  readonly context: OrchestrationMessageContext | undefined;
  readonly guestMessageId?: string | undefined;
  readonly callerScopes?: ReadonlyArray<AuthEnvironmentScope> | undefined;
  readonly targetThreadId?: ThreadId | undefined;
}) {
  if (!input.context) return input.context;

  const superbotRecords = input.context.records.filter(isSuperbotTaskContextRecord);
  if (superbotRecords.length === 0) return input.context;

  if (input.guestMessageId !== undefined) {
    return yield* new SuperbotTaskContextError({
      reason: "guest-not-allowed",
      detail: "Guest messages cannot attach Superbot task thread context.",
    });
  }

  if (superbotRecords.length > 1) {
    return yield* new SuperbotTaskContextError({
      reason: "multiple-task-contexts",
      detail: "Only one selected task thread can be attached to a Superbot message.",
    });
  }

  const scopes = input.callerScopes ?? [];
  if (!scopes.includes(AuthOrchestrationReadScope)) {
    return yield* new SuperbotTaskContextError({
      reason: "unauthorized",
      detail: "Not authorized to read the selected task thread context.",
    });
  }

  const serverEnvironment = yield* Effect.serviceOption(ServerEnvironment);
  const projects = yield* Effect.serviceOption(ProjectStore.ProjectStoreV2);
  if (Option.isNone(serverEnvironment) || Option.isNone(projects)) {
    return yield* new SuperbotTaskContextError({
      reason: "unauthorized",
      detail: "Task thread context validation is unavailable in this runtime.",
    });
  }

  const localEnvironmentId = yield* serverEnvironment.value.getEnvironmentId;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const requested = superbotRecords[0]!;

  if (requested.environmentId !== localEnvironmentId) {
    return yield* new SuperbotTaskContextError({
      reason: "cross-environment",
      detail: "Not authorized to read task context from another environment.",
    });
  }

  const shell = yield* threads.getThreadShell(requested.threadId).pipe(
    Effect.tapError((cause) =>
      Effect.logWarning("Failed to read Superbot task thread shell", {
        threadId: requested.threadId,
        cause,
      }),
    ),
    Effect.mapError(
      () =>
        new SuperbotTaskContextError({
          reason: "unavailable",
          detail: "The selected task thread is unavailable.",
        }),
    ),
  );

  if (shell === null || shell.deletedAt !== null) {
    return yield* new SuperbotTaskContextError({
      reason: "unavailable",
      detail: "The selected task thread is unavailable.",
    });
  }

  if (shell.archivedAt !== null) {
    return yield* new SuperbotTaskContextError({
      reason: "archived",
      detail: "The selected task thread is archived and cannot be used as active context.",
    });
  }

  if (shell.lineage.sideChat === true || isProviderNativeSubagentThread(shell)) {
    return yield* new SuperbotTaskContextError({
      reason: "ineligible",
      detail: "The selected thread cannot be used as Superbot task context.",
    });
  }

  const project = yield* projects.value.getShell(shell.projectId).pipe(
    Effect.tapError((cause) =>
      Effect.logWarning("Failed to read Superbot task project shell", {
        projectId: shell.projectId,
        cause,
      }),
    ),
    Effect.mapError(
      () =>
        new SuperbotTaskContextError({
          reason: "workspace-unavailable",
          detail: "The selected task thread's workspace is unavailable.",
        }),
    ),
  );

  if (Option.isNone(project)) {
    return yield* new SuperbotTaskContextError({
      reason: "workspace-unavailable",
      detail: "The selected task thread's workspace is unavailable.",
    });
  }

  // Strictly read-only bounded excerpt from latest finalized assistant message (or latest visible summary).
  const latestAssistantText = yield* threads
    .getProjectThreadRecords({ projectId: shell.projectId, threadId: shell.id }, ["messages"], {
      messageRoles: ["assistant"],
    })
    .pipe(
      Effect.map(({ messages }) => {
        const latest = messages.filter((message) => !message.streaming).at(-1);
        return latest?.text;
      }),
      Effect.orElseSucceed(() => undefined),
    );

  const latestSummary =
    sanitizeBoundedSummary(latestAssistantText) ??
    sanitizeBoundedSummary(shell.latestVisibleMessage?.text);

  const taskSummary: ThreadTaskContextSummary = {
    status: shell.status,
    progressLabel: superbotTaskProgressLabel(shell),
    updatedAt: DateTime.formatIso(shell.updatedAt),
    ...(shell.branch !== null ? { branch: shell.branch } : {}),
    ...(isPendingApprovalRequest(shell) ? { hasPendingApprovals: true } : {}),
    ...(shell.pendingRuntimeRequest?.kind === "user_input" ? { hasPendingUserInput: true } : {}),
    ...(latestSummary !== undefined ? { latestSummary } : {}),
  };

  const authoritativeTitle = sanitizeComposerContextLabel(shell.title, "thread");
  const verifiedRecord: ThreadContextRecord = {
    version: 1,
    kind: "thread",
    contextId: requested.contextId,
    label: authoritativeTitle,
    environmentId: localEnvironmentId,
    threadId: shell.id,
    title: authoritativeTitle,
    scopeMode: "superbot-task",
    taskSummary,
  };

  return {
    ...input.context,
    records: input.context.records.map((record) =>
      record === requested ? verifiedRecord : record,
    ),
  } satisfies OrchestrationMessageContext;
});
