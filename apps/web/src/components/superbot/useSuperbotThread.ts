import { useAtomValue } from "@effect/atom-react";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthSettingsWriteScope,
  ThreadId,
  type EnvironmentId,
  type ModelSelection,
  type OrchestrationV2ShellSnapshot,
  type ProjectId,
  type ServerProvider,
  type ServerSettings,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";
import { msg } from "gt-react";
import { useSyncExternalStore } from "react";
import { useClientSettings, useUpdateEnvironmentSettings } from "../../hooks/useSettings";
import { m } from "../../i18n/messages";
import { randomUUID } from "../../lib/utils";
import { resolveProjectDefaultProviderModelSelection } from "../../providerInstances";
import {
  startVoiceConversation,
  type EnsureRealtimeThreadResult,
} from "../../speech/voiceConversation";
import { useVoiceConversationGrant } from "../../speech/voiceConversationConsent";
import {
  realtimeChatVoiceBlocker,
  voiceConversationBlocker,
} from "../../speech/voiceConversationStatus";
import { useThreadProjection, useVisibleThreadShells } from "../../state/entities";
import { projectEnvironment } from "../../state/projects";
import { environmentServerConfigsAtom, serverEnvironment } from "../../state/server";
import { useEnvironmentScope, usePreparedConnection } from "../../state/session";
import { environmentSnapshotAtom, useEnvironmentShellHasSnapshot } from "../../state/shell";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import {
  collectConfiguredSuperbotThreadIds,
  readCachedSuperbotThreadId,
  resolveSuperbotConversationThreadId,
  SUPERBOT_THREAD_STORAGE_PREFIX,
  superbotThreadScopeKey,
} from "./superbotTaskContext";

const provisioningByScope = new Map<string, Promise<ThreadId | null>>();
let provisionedSnapshot: Readonly<Record<string, ThreadId>> = {};
const provisionedListeners = new Set<() => void>();

function setProvisionedSuperbotThreadId(scopeKey: string, threadId: ThreadId): void {
  if (provisionedSnapshot[scopeKey] === threadId) return;
  provisionedSnapshot = { ...provisionedSnapshot, [scopeKey]: threadId };
  for (const listener of provisionedListeners) listener();
}

function subscribeProvisioned(listener: () => void): () => void {
  provisionedListeners.add(listener);
  return () => {
    provisionedListeners.delete(listener);
  };
}

function getProvisionedSnapshot(): Readonly<Record<string, ThreadId>> {
  return provisionedSnapshot;
}

export function resetProvisionedSuperbotThreadsForTests(): void {
  provisioningByScope.clear();
  if (Object.keys(provisionedSnapshot).length === 0) return;
  provisionedSnapshot = {};
  for (const listener of provisionedListeners) listener();
}

function writeCachedSuperbotThreadId(
  environmentId: EnvironmentId,
  threadId: ThreadId,
  projectId?: ProjectId | null | undefined,
): void {
  const scopeKey = superbotThreadScopeKey(environmentId, projectId);
  setProvisionedSuperbotThreadId(scopeKey, threadId);
  if (typeof window === "undefined") return;
  try {
    window.localStorage?.setItem(`${SUPERBOT_THREAD_STORAGE_PREFIX}${scopeKey}`, threadId);
  } catch {
    // Ignore restricted storage contexts.
  }
}

const EMPTY_SERVER_SETTINGS_ATOM = Atom.make<ServerSettings | null>(null).pipe(
  Atom.withLabel("web-superbot-shared-empty-server-settings"),
);
const EMPTY_SNAPSHOT_ATOM = Atom.make<OrchestrationV2ShellSnapshot | null>(null).pipe(
  Atom.withLabel("web-superbot-shared-empty-shell-snapshot"),
);

export function useSuperbotThread(input: {
  readonly environmentId: EnvironmentId | null;
  readonly projectId?: ProjectId | null | undefined;
  readonly selectedModelOverride?: ModelSelection | null | undefined;
  readonly onError?: ((message: string) => void) | undefined;
}) {
  const { environmentId, projectId = null, selectedModelOverride = null, onError } = input;
  const canRead = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const canWriteSettings = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const prepared = Option.getOrNull(usePreparedConnection(environmentId));
  const grant = useVoiceConversationGrant();
  const microphoneId = useClientSettings().voiceMicrophone;
  const hasShellSnapshot = useEnvironmentShellHasSnapshot(environmentId);
  const shellSnapshotRaw = useAtomValue(
    environmentId === null ? EMPTY_SNAPSHOT_ATOM : environmentSnapshotAtom(environmentId),
  );
  const shellSnapshot =
    shellSnapshotRaw &&
    typeof shellSnapshotRaw === "object" &&
    "projects" in shellSnapshotRaw &&
    Array.isArray(shellSnapshotRaw.projects)
      ? shellSnapshotRaw
      : null;
  const serverSettingsRaw = useAtomValue(
    environmentId === null
      ? EMPTY_SERVER_SETTINGS_ATOM
      : serverEnvironment.settingsValueAtom(environmentId),
  );
  const serverSettings =
    serverSettingsRaw && typeof serverSettingsRaw === "object" && "elevenLabs" in serverSettingsRaw
      ? serverSettingsRaw
      : null;
  const serverConfigsRaw = useAtomValue(environmentServerConfigsAtom);
  const serverConfig =
    environmentId !== null && serverConfigsRaw instanceof Map
      ? serverConfigsRaw.get(environmentId)
      : undefined;
  const providers: ReadonlyArray<ServerProvider> = serverConfig?.providers ?? [];
  const capabilities = serverConfig?.environment?.capabilities;
  const voiceSupported = capabilities?.voiceConversation === true;
  const realtimeSupported = capabilities?.voiceRealtime === true;
  const namedTalkSupported = capabilities?.voiceNamedTalk === true;

  const activeThreads = useVisibleThreadShells(canRead);
  const provisionedByEnv = useSyncExternalStore(
    subscribeProvisioned,
    getProvisionedSnapshot,
    getProvisionedSnapshot,
  );
  const updateEnvironmentSettings = useUpdateEnvironmentSettings(environmentId);
  const createThread = useOrchestrationCommand(threadEnvironment.create, {
    reportFailure: false,
  });
  const openScratchProject = useAtomCommand(projectEnvironment.openScratch, {
    reportFailure: false,
  });

  const archivedThreadIds = new Set<ThreadId>(
    (shellSnapshot?.archivedThreads ?? []).map((thread) => thread.id),
  );
  const unavailableThreadIds = new Set<ThreadId>(archivedThreadIds);
  let liveThreadIds: Set<ThreadId> | undefined;
  if (shellSnapshot !== null && Array.isArray(shellSnapshot.threads)) {
    liveThreadIds = new Set<ThreadId>(shellSnapshot.threads.map((thread) => thread.id));
    for (const threadId of Object.values(provisionedByEnv)) {
      liveThreadIds.add(threadId);
    }
    const candidateIds: Array<ThreadId | null | undefined> = [
      serverSettings?.superbotThreadId,
      serverSettings?.voiceRouterThreadId,
      ...Object.values(serverSettings?.superbotThreadIdsByProject ?? {}),
    ];
    for (const candidateId of candidateIds) {
      if (candidateId != null && !liveThreadIds.has(candidateId)) {
        unavailableThreadIds.add(candidateId);
      }
    }
  }

  // Resolve the active project scope: explicit `projectId`, or auto-bind to a single project
  // when that project already has a dedicated per-project Superbot thread configured.
  const singleProjectId =
    shellSnapshot?.projects.length === 1 ? (shellSnapshot.projects[0]?.id ?? null) : null;
  const scopedProjectId: ProjectId | null =
    projectId !== null
      ? projectId
      : singleProjectId !== null &&
          serverSettings?.superbotThreadIdsByProject?.[singleProjectId] !== undefined &&
          !unavailableThreadIds.has(serverSettings.superbotThreadIdsByProject[singleProjectId]!)
        ? singleProjectId
        : null;
  const scopeKey =
    environmentId === null ? null : superbotThreadScopeKey(environmentId, scopedProjectId);
  const cachedSuperbotThreadId =
    environmentId === null || scopeKey === null
      ? null
      : (readCachedSuperbotThreadId(environmentId, scopedProjectId) ??
        provisionedByEnv[scopeKey] ??
        null);
  if (
    cachedSuperbotThreadId !== null &&
    shellSnapshot !== null &&
    Array.isArray(shellSnapshot.threads) &&
    !shellSnapshot.threads.some((thread) => thread.id === cachedSuperbotThreadId) &&
    provisionedByEnv[scopeKey ?? ""] !== cachedSuperbotThreadId
  ) {
    unavailableThreadIds.add(cachedSuperbotThreadId);
  }
  const conversationThreadId = resolveSuperbotConversationThreadId({
    projectId: scopedProjectId,
    superbotThreadIdsByProject: serverSettings?.superbotThreadIdsByProject,
    superbotThreadId: serverSettings?.superbotThreadId,
    provisionedThreadId: cachedSuperbotThreadId,
    voiceRouterThreadId: serverSettings?.voiceRouterThreadId,
    unavailableThreadIds,
    ...(liveThreadIds !== undefined ? { liveThreadIds } : {}),
  });
  const configuredSuperbotThreadIds = new Set<ThreadId>(
    collectConfiguredSuperbotThreadIds(serverSettings),
  );
  if (conversationThreadId !== null) configuredSuperbotThreadIds.add(conversationThreadId);
  for (const threadId of Object.values(provisionedByEnv)) {
    configuredSuperbotThreadIds.add(threadId);
  }
  const conversationThreadRef =
    environmentId !== null && conversationThreadId !== null
      ? { environmentId, threadId: conversationThreadId }
      : null;
  const conversationProjection = useThreadProjection(conversationThreadRef);
  const conversationShell =
    conversationThreadId === null
      ? undefined
      : activeThreads.find((thread) => thread.id === conversationThreadId);

  const fallbackProjectId = scopedProjectId ?? shellSnapshot?.projects[0]?.id ?? null;
  const resolvedDefaultModelSelection =
    serverSettings?.defaultModelSelection ??
    serverSettings?.fallbackModelSelection ??
    (fallbackProjectId !== null && serverSettings !== null
      ? resolveProjectDefaultProviderModelSelection(providers, serverSettings, fallbackProjectId)
      : null);
  const persistedThreadModelSelection: ModelSelection | null =
    conversationProjection?.projection?.thread?.modelSelection ??
    conversationShell?.modelSelection ??
    null;
  const effectiveModelSelection: ModelSelection | null =
    selectedModelOverride ?? persistedThreadModelSelection ?? resolvedDefaultModelSelection;

  const ensureSuperbotThread = async (): Promise<ThreadId | null> => {
    if (conversationThreadId !== null) return conversationThreadId;
    if (environmentId === null || scopeKey === null || !canOperate || serverSettings === null) {
      onError?.(m(msg("Connect to an environment before starting a Kilne conversation.")));
      return null;
    }

    const existingPromise = provisioningByScope.get(scopeKey);
    if (existingPromise) return existingPromise;

    const envId = environmentId;
    const targetProjectId = scopedProjectId;
    const key = scopeKey;
    const promise = (async (): Promise<ThreadId | null> => {
      let hostProjectId = targetProjectId ?? shellSnapshot?.projects[0]?.id ?? null;
      if (hostProjectId === null) {
        const scratchResult = await openScratchProject({ environmentId: envId, input: {} });
        if (AsyncResult.isSuccess(scratchResult)) {
          hostProjectId = scratchResult.value.id;
        }
      }
      if (hostProjectId === null) {
        onError?.(m(msg("Create or open a workspace before starting a Kilne conversation.")));
        return null;
      }
      const envProviders =
        serverConfigsRaw instanceof Map ? (serverConfigsRaw.get(envId)?.providers ?? []) : [];
      const modelSelection =
        selectedModelOverride ??
        serverSettings.defaultModelSelection ??
        serverSettings.fallbackModelSelection ??
        resolveProjectDefaultProviderModelSelection(envProviders, serverSettings, hostProjectId);
      if (modelSelection === null) {
        onError?.(m(msg("Configure a default model before starting a Kilne conversation.")));
        return null;
      }
      const projectTitle =
        targetProjectId !== null
          ? (shellSnapshot?.projects.find((project) => project.id === targetProjectId)?.title ?? "")
          : "";
      const threadTitle =
        targetProjectId !== null && projectTitle.trim().length > 0
          ? `Superbot · ${projectTitle.trim()}`
          : "Superbot";
      const createdThreadId = ThreadId.make(randomUUID());
      const createResult = await createThread({
        environmentId: envId,
        input: {
          threadId: createdThreadId,
          projectId: hostProjectId,
          title: threadTitle,
          modelSelection,
          runtimeMode: "full-access",
          interactionMode: "default",
          branch: null,
          worktreePath: null,
        },
      });
      if (AsyncResult.isFailure(createResult)) {
        const failure = squashAtomCommandFailure(createResult);
        onError?.(
          failure instanceof Error && failure.message.trim().length > 0
            ? failure.message
            : m(msg("Could not create the Kilne conversation thread.")),
        );
        return null;
      }
      writeCachedSuperbotThreadId(envId, createdThreadId, targetProjectId);
      if (canWriteSettings) {
        await Promise.resolve(
          targetProjectId !== null
            ? updateEnvironmentSettings({
                superbotThreadIdsByProject: { [targetProjectId]: createdThreadId },
              })
            : updateEnvironmentSettings({ superbotThreadId: createdThreadId }),
        );
      }
      return createdThreadId;
    })().finally(() => {
      provisioningByScope.delete(key);
    });

    provisioningByScope.set(key, promise);
    return promise;
  };

  const ensureRealtimeSuperbotThread = async (): Promise<EnsureRealtimeThreadResult> => {
    if (conversationThreadId !== null) {
      return { ok: true, threadId: conversationThreadId };
    }
    if (environmentId === null || scopeKey === null || !canOperate || serverSettings === null) {
      return {
        ok: false,
        message: m(msg("Connect to an environment before starting a Kilne conversation.")),
      };
    }
    const existingPromise = provisioningByScope.get(scopeKey);
    if (existingPromise) {
      const resolved = await existingPromise;
      return resolved !== null
        ? { ok: true, threadId: resolved }
        : { ok: false, message: m(msg("Could not create the Kilne conversation thread.")) };
    }
    const created = await ensureSuperbotThread();
    if (created !== null) {
      return { ok: true, threadId: created };
    }
    return {
      ok: false,
      message: m(msg("Could not create the Kilne conversation thread.")),
    };
  };

  const elevenLabs = serverSettings?.elevenLabs;
  const voiceBlocker =
    environmentId === null
      ? m(msg("Connect to an environment to start a voice conversation."))
      : realtimeSupported || namedTalkSupported
        ? realtimeChatVoiceBlocker({
            realtimeSupported: realtimeSupported || namedTalkSupported,
            namedTalk: namedTalkSupported,
            connected: prepared !== null && canOperate,
            canRead,
            elevenLabsEnabled: elevenLabs?.enabled === true,
            keySaved: (elevenLabs?.apiKey ?? "") !== "",
            voiceId: elevenLabs?.voiceId ?? "",
            zeroRetention: elevenLabs?.zeroRetention ?? false,
            serverLocation: elevenLabs?.serverLocation ?? "us",
            consented: grant?.destination.environmentId === environmentId,
          })
        : voiceConversationBlocker({
            connected: prepared !== null && canOperate,
            elevenLabsEnabled: elevenLabs?.enabled === true,
            keySaved: (elevenLabs?.apiKey ?? "") !== "",
            voiceId: elevenLabs?.voiceId ?? "",
            voiceThreadId: serverSettings?.voiceRouterThreadId ?? null,
            consented: grant?.destination.environmentId === environmentId,
          });

  const startSuperbotVoice = (options?: {
    readonly realtimeSupportedOverride?: boolean;
    readonly namedTalkSupportedOverride?: boolean;
    readonly blockerOverride?: string | undefined;
    readonly onBlocked?: ((reason: string) => void) | undefined;
  }): boolean => {
    const effectiveRealtime = options?.realtimeSupportedOverride ?? realtimeSupported;
    const effectiveNamedTalk = options?.namedTalkSupportedOverride ?? namedTalkSupported;
    const effectiveBlocker =
      options && "blockerOverride" in options ? options.blockerOverride : voiceBlocker;
    if (effectiveBlocker !== undefined || environmentId === null || prepared === null || !grant) {
      const reason =
        effectiveBlocker ?? m(msg("Set up voice conversation in Settings before starting Talk."));
      options?.onBlocked?.(reason);
      onError?.(reason);
      return false;
    }

    const useRealtime = effectiveRealtime || effectiveNamedTalk;
    const targetThreadId = conversationThreadId;
    const provisionalThreadId =
      useRealtime && targetThreadId === null ? ThreadId.make(randomUUID()) : targetThreadId;
    // Never send a fallback workspace default as realtimeModelSelection for an existing thread:
    // if the thread's own model isn't hydrated yet, let the server use its persisted selection.
    const realtimeModelSelection =
      targetThreadId === null
        ? effectiveModelSelection
        : (selectedModelOverride ?? persistedThreadModelSelection);

    void startVoiceConversation({
      prepared,
      environmentId,
      grantId: grant.id,
      microphoneId,
      ...(useRealtime && provisionalThreadId !== null
        ? {
            realtimeThreadId: provisionalThreadId,
            ...(realtimeModelSelection ? { realtimeModelSelection } : {}),
            ...(effectiveNamedTalk ? { requireNamedAgent: true } : {}),
            ...(targetThreadId === null
              ? { ensureRealtimeThread: ensureRealtimeSuperbotThread }
              : {}),
          }
        : {}),
    });
    return true;
  };

  return {
    canRead,
    canOperate,
    canWriteSettings,
    prepared,
    grant,
    microphoneId,
    hasShellSnapshot,
    shellSnapshot,
    serverSettings,
    serverConfig,
    providers,
    voiceSupported,
    realtimeSupported,
    namedTalkSupported,
    activeThreads,
    archivedThreadIds,
    configuredSuperbotThreadIds,
    scopedProjectId,
    conversationThreadId,
    conversationProjection,
    conversationShell,
    effectiveModelSelection,
    voiceBlocker,
    ensureSuperbotThread,
    ensureRealtimeSuperbotThread,
    startSuperbotVoice,
  };
}
