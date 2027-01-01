import {
  type EnvironmentId,
  type ModelSelection,
  type ProjectId,
  type RuntimeMode,
  type ThreadId,
} from "@t3tools/contracts";
import { createModelSelection } from "@t3tools/shared/model";
import { msg } from "gt-react";
import { m } from "../../i18n/messages";
import { NO_PROVIDER_MODEL_SELECTION } from "../../providerInstances";
import type { EnsureRealtimeThreadResult } from "../../speech/voiceConversation";
import { DEFAULT_INTERACTION_MODE, type Thread } from "../../types";

export interface ComposerVoiceThreadInput {
  readonly environmentId: EnvironmentId;
  readonly isServerThread: boolean;
  readonly activeThread: Pick<Thread, "id" | "title" | "branch" | "worktreePath"> | undefined;
  readonly activeProjectId: ProjectId | null;
  readonly projectSelectionRequired: boolean;
  readonly selectedModelSelection: ModelSelection;
  readonly noProviderAvailable?: boolean | undefined;
  readonly providerCatalogPending?: boolean | undefined;
  readonly providerSendBlockReason?: string | null | undefined;
  readonly runtimeModeCeilingDenial?: string | null | undefined;
  readonly multipleModelSelections?: ReadonlyArray<ModelSelection> | null | undefined;
  readonly runtimeMode: RuntimeMode;
}

export interface CreateRealtimeDraftThreadParams {
  readonly environmentId: EnvironmentId;
  readonly input: {
    readonly threadId: ThreadId;
    readonly projectId: ProjectId;
    readonly title: string;
    readonly modelSelection: ModelSelection;
    readonly runtimeMode: RuntimeMode;
    readonly interactionMode: typeof DEFAULT_INTERACTION_MODE;
    readonly branch: string | null;
    readonly worktreePath: string | null;
  };
}

export type CreateRealtimeDraftThreadResult =
  | { readonly _tag: "Success" }
  | { readonly _tag: "Failure"; readonly failure?: unknown; readonly error?: unknown };

function isThreadAlreadyExistsError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  if ("_tag" in error && error._tag === "OrchestratorThreadAlreadyExistsError") return true;
  if ("cause" in error && isThreadAlreadyExistsError((error as { cause?: unknown }).cause)) {
    return true;
  }
  if (
    "message" in error &&
    typeof (error as { message?: unknown }).message === "string" &&
    /already exists/i.test((error as { message: string }).message)
  ) {
    return true;
  }
  return false;
}

export function resolveComposerRealtimeVoiceTarget(
  input: ComposerVoiceThreadInput,
  deps: {
    readonly createThread: (
      params: CreateRealtimeDraftThreadParams,
    ) => Promise<CreateRealtimeDraftThreadResult>;
    readonly onBeforeCreate?: (environmentId: EnvironmentId, threadId: ThreadId) => void;
    readonly onCreateFailed?: (environmentId: EnvironmentId, threadId: ThreadId) => void;
  },
): {
  readonly threadId: ThreadId | undefined;
  readonly modelSelection: ModelSelection | undefined;
  readonly realtimeThreadBlockedReason: string | undefined;
  readonly ensureRealtimeThread: (() => Promise<EnsureRealtimeThreadResult>) | undefined;
} {
  const { activeThread } = input;
  if (!activeThread) {
    return {
      threadId: undefined,
      modelSelection: undefined,
      realtimeThreadBlockedReason: undefined,
      ensureRealtimeThread: undefined,
    };
  }

  const threadId = activeThread.id;
  if (input.multipleModelSelections !== undefined && input.multipleModelSelections !== null) {
    return {
      threadId,
      modelSelection: undefined,
      realtimeThreadBlockedReason: m(
        msg(
          "Voice turns support a single model at a time. Switch off multi-model mode in the composer to talk in this chat.",
        ),
      ),
      ensureRealtimeThread: undefined,
    };
  }
  if (
    input.noProviderAvailable ||
    input.selectedModelSelection.instanceId === NO_PROVIDER_MODEL_SELECTION.instanceId
  ) {
    return {
      threadId,
      modelSelection: undefined,
      realtimeThreadBlockedReason: input.providerCatalogPending
        ? m(msg("Loading providers for this chat. Wait a moment and try again."))
        : m(msg("Select an available provider and model in this chat before starting voice.")),
      ensureRealtimeThread: undefined,
    };
  }
  const selectedModel = input.selectedModelSelection.model.trim();
  if (selectedModel === "") {
    return {
      threadId,
      modelSelection: undefined,
      realtimeThreadBlockedReason: m(msg("Select a model in this chat before starting voice.")),
      ensureRealtimeThread: undefined,
    };
  }
  if (input.providerSendBlockReason) {
    return {
      threadId,
      modelSelection: undefined,
      realtimeThreadBlockedReason: input.providerSendBlockReason,
      ensureRealtimeThread: undefined,
    };
  }
  if (input.runtimeModeCeilingDenial) {
    return {
      threadId,
      modelSelection: undefined,
      realtimeThreadBlockedReason: input.runtimeModeCeilingDenial,
      ensureRealtimeThread: undefined,
    };
  }

  const modelSelection = createModelSelection(
    input.selectedModelSelection.instanceId,
    selectedModel,
    input.selectedModelSelection.options,
  );

  if (input.isServerThread) {
    return {
      threadId,
      modelSelection,
      realtimeThreadBlockedReason: undefined,
      ensureRealtimeThread: undefined,
    };
  }
  if (input.projectSelectionRequired || input.activeProjectId === null) {
    return {
      threadId,
      modelSelection: undefined,
      realtimeThreadBlockedReason: m(msg("Select a project before starting voice in a new chat.")),
      ensureRealtimeThread: undefined,
    };
  }
  const { environmentId, activeProjectId, runtimeMode } = input;
  const title = activeThread.title.trim() || "New thread";
  const branch = activeThread.branch?.trim() || null;
  const worktreePath = activeThread.worktreePath?.trim() || null;
  return {
    threadId,
    modelSelection,
    realtimeThreadBlockedReason: undefined,
    ensureRealtimeThread: async () => {
      deps.onBeforeCreate?.(environmentId, threadId);
      let result: CreateRealtimeDraftThreadResult;
      try {
        result = await deps.createThread({
          environmentId,
          input: {
            threadId,
            projectId: activeProjectId,
            title,
            modelSelection,
            runtimeMode,
            interactionMode: DEFAULT_INTERACTION_MODE,
            branch,
            worktreePath,
          },
        });
      } catch (error) {
        if (isThreadAlreadyExistsError(error)) {
          return { ok: true, threadId };
        }
        deps.onCreateFailed?.(environmentId, threadId);
        return {
          ok: false,
          message: m(
            msg("Could not create this chat on the server before starting voice. Try again."),
          ),
        };
      }
      if (result._tag === "Success") {
        return { ok: true, threadId };
      }
      const failure = "failure" in result ? result.failure : result.error;
      if (isThreadAlreadyExistsError(failure)) {
        return { ok: true, threadId };
      }
      deps.onCreateFailed?.(environmentId, threadId);
      return {
        ok: false,
        message: m(
          msg("Could not create this chat on the server before starting voice. Try again."),
        ),
      };
    },
  };
}
