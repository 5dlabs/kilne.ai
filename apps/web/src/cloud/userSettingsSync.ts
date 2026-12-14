import { safeErrorLogAttributes } from "@t3tools/client-runtime/errors";
import { ManagedRelay } from "@t3tools/client-runtime/relay";
import {
  extractSyncableClientSettings,
  mergeSyncedClientSettings,
} from "@t3tools/client-runtime/state/synced-user-settings";
import type { RelayUserSettingsResponse } from "@t3tools/contracts/relay";
import type { ClientSettings } from "@t3tools/contracts/settings";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";

import {
  applyRemoteClientSettings,
  ensureClientSettingsHydrated,
  getClientSettings,
  subscribeLocalClientSettingsSaved,
} from "../hooks/useSettings";
import { runtime } from "../lib/runtime";

const USER_SETTINGS_SYNC_LOG_SCOPE = "[USER_SETTINGS_SYNC]";
const WRITE_DEBOUNCE_MS = 400;

export interface UserSettingsSyncDependencies {
  readonly getUserSettings: (clerkToken: string) => Promise<RelayUserSettingsResponse>;
  readonly putUserSettings: (input: {
    readonly clerkToken: string;
    readonly settings: Record<string, unknown>;
    readonly expectedRevision?: number;
  }) => Promise<RelayUserSettingsResponse>;
  readonly ensureLocalHydrated: () => Promise<void>;
  readonly readLocalSettings: () => ClientSettings;
  readonly applyRemoteSettings: (settings: ClientSettings) => Promise<void>;
  readonly subscribeLocalSaved: (listener: (settings: ClientSettings) => void) => () => void;
  readonly debounceMs?: number;
}

function extractConflictCurrent(error: unknown): RelayUserSettingsResponse | null {
  if (typeof error !== "object" || error === null) return null;
  const record = error as {
    readonly _tag?: string;
    readonly relayError?: {
      readonly _tag?: string;
      readonly current?: RelayUserSettingsResponse;
    };
  };
  if (
    record._tag === "ManagedRelayRequestFailedError" &&
    record.relayError?._tag === "RelayUserSettingsConflictError" &&
    record.relayError.current
  ) {
    return record.relayError.current;
  }
  return null;
}

export function createUserSettingsSyncController(deps: UserSettingsSyncDependencies) {
  const debounceMs = deps.debounceMs ?? WRITE_DEBOUNCE_MS;
  let generation = 0;
  let activeAccountId: string | null = null;
  let activeReadToken: (() => Promise<string | null>) | null = null;
  let lastRevision: number | undefined = undefined;
  let lastRemoteSettings: Record<string, unknown> = {};
  let unsubscribeLocal: (() => void) | null = null;
  let debounceTimer: ReturnType<typeof setTimeout> | null = null;
  let pendingSettings: ClientSettings | null = null;
  let operationQueue: Promise<void> = Promise.resolve();

  function enqueue(work: () => Promise<void>): Promise<void> {
    const next = operationQueue.then(work);
    operationQueue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  function clearPendingTimer() {
    if (debounceTimer !== null) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    pendingSettings = null;
  }

  async function pushToRelay(settings: ClientSettings, expectedGen: number): Promise<void> {
    if (expectedGen !== generation || !activeReadToken) return;
    const clerkToken = await activeReadToken();
    if (!clerkToken || expectedGen !== generation) return;

    const localSyncable = extractSyncableClientSettings(settings);
    const mergedPayload: Record<string, unknown> = {
      ...lastRemoteSettings,
      ...localSyncable,
    };

    try {
      const saved = await deps.putUserSettings({
        clerkToken,
        settings: mergedPayload,
        ...(lastRevision !== undefined ? { expectedRevision: lastRevision } : {}),
      });
      if (expectedGen !== generation) return;
      lastRevision = saved.revision;
      lastRemoteSettings = { ...saved.settings };
    } catch (error) {
      const conflictCurrent = extractConflictCurrent(error);
      if (conflictCurrent && expectedGen === generation) {
        const retryPayload: Record<string, unknown> = {
          ...conflictCurrent.settings,
          ...localSyncable,
        };
        const saved = await deps.putUserSettings({
          clerkToken,
          settings: retryPayload,
          expectedRevision: conflictCurrent.revision,
        });
        if (expectedGen !== generation) return;
        lastRevision = saved.revision;
        lastRemoteSettings = { ...saved.settings };
        return;
      }
      throw error;
    }
  }

  function schedulePush(settings: ClientSettings, expectedGen: number) {
    if (expectedGen !== generation) return;
    if (debounceMs <= 0) {
      void enqueue(async () => {
        try {
          await pushToRelay(settings, expectedGen);
        } catch (error) {
          console.warn(`${USER_SETTINGS_SYNC_LOG_SCOPE} push failed`, {
            ...safeErrorLogAttributes(error),
          });
        }
      });
      return;
    }
    pendingSettings = settings;
    if (debounceTimer !== null) {
      clearTimeout(debounceTimer);
    }
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      const toPush = pendingSettings;
      pendingSettings = null;
      if (!toPush || expectedGen !== generation) return;
      void enqueue(async () => {
        try {
          await pushToRelay(toPush, expectedGen);
        } catch (error) {
          console.warn(`${USER_SETTINGS_SYNC_LOG_SCOPE} push failed`, {
            ...safeErrorLogAttributes(error),
          });
        }
      });
    }, debounceMs);
  }

  function deactivate(): void {
    generation += 1;
    activeAccountId = null;
    activeReadToken = null;
    lastRevision = undefined;
    lastRemoteSettings = {};
    clearPendingTimer();
    unsubscribeLocal?.();
    unsubscribeLocal = null;
  }

  function activate(
    accountId: string,
    readClerkToken: () => Promise<string | null>,
  ): Promise<void> {
    if (activeAccountId === accountId && activeReadToken !== null) {
      activeReadToken = readClerkToken;
      return operationQueue;
    }
    deactivate();
    const expectedGen = generation;
    activeAccountId = accountId;
    activeReadToken = readClerkToken;
    unsubscribeLocal = deps.subscribeLocalSaved((settings) => {
      schedulePush(settings, expectedGen);
    });

    return enqueue(async () => {
      if (expectedGen !== generation) return;
      try {
        await deps.ensureLocalHydrated();
        if (expectedGen !== generation) return;
        const clerkToken = await readClerkToken();
        if (!clerkToken || expectedGen !== generation) return;

        const remote = await deps.getUserSettings(clerkToken);
        if (expectedGen !== generation) return;

        lastRevision = remote.revision;
        lastRemoteSettings = { ...remote.settings };

        const local = deps.readLocalSettings();
        if (remote.revision > 0 && Object.keys(remote.settings).length > 0) {
          const merged = mergeSyncedClientSettings(local, remote.settings);
          await deps.applyRemoteSettings(merged);
        } else if (remote.revision === 0) {
          await pushToRelay(local, expectedGen);
        }
      } catch (error) {
        console.warn(`${USER_SETTINGS_SYNC_LOG_SCOPE} hydrate failed`, {
          ...safeErrorLogAttributes(error),
        });
      }
    });
  }

  return {
    activate,
    deactivate,
    flushForTests: () => operationQueue,
  };
}

async function runRelayEffect<A>(
  effect: Effect.Effect<A, ManagedRelay.ManagedRelayClientError, ManagedRelay.ManagedRelayClient>,
): Promise<A> {
  const exit = await runtime.runPromiseExit(effect);
  if (Exit.isSuccess(exit)) {
    return exit.value;
  }
  const failure = Cause.findErrorOption(exit.cause);
  if (failure._tag === "Some") {
    throw failure.value;
  }
  throw Cause.squash(exit.cause);
}

const defaultUserSettingsSync = createUserSettingsSyncController({
  getUserSettings: (clerkToken) =>
    runRelayEffect(
      ManagedRelay.ManagedRelayClient.pipe(
        Effect.flatMap((client) => client.getUserSettings({ clerkToken })),
      ),
    ),
  putUserSettings: ({ clerkToken, settings, expectedRevision }) =>
    runRelayEffect(
      ManagedRelay.ManagedRelayClient.pipe(
        Effect.flatMap((client) =>
          client.putUserSettings({
            clerkToken,
            payload: {
              settings,
              ...(expectedRevision !== undefined ? { expectedRevision } : {}),
            },
          }),
        ),
      ),
    ),
  ensureLocalHydrated: ensureClientSettingsHydrated,
  readLocalSettings: getClientSettings,
  applyRemoteSettings: applyRemoteClientSettings,
  subscribeLocalSaved: subscribeLocalClientSettingsSaved,
});

export function activateUserSettingsSync(
  accountId: string,
  readClerkToken: () => Promise<string | null>,
): void {
  void defaultUserSettingsSync.activate(accountId, readClerkToken);
}

export function deactivateUserSettingsSync(): void {
  defaultUserSettingsSync.deactivate();
}
