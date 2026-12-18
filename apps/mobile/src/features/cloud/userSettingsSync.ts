import { ManagedRelay } from "@t3tools/client-runtime/relay";
import type { RelayUserSettingsResponse } from "@t3tools/contracts/relay";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";

import { runtime } from "../../lib/runtime";
import type { Preferences } from "../../persistence/mobile-preferences";
import {
  applyRemoteMobilePreferences,
  loadLocalMobilePreferences,
  subscribeMobilePreferencesSaved,
} from "../../state/preferences";

const WRITE_DEBOUNCE_MS = 400;

const MOBILE_DEVICE_LOCAL_KEYS = new Set<string>([
  "microphones",
  "workspaceSelections",
  "threadListFilters",
  "pullRequestListFilters",
  "lastThreadProject",
  "dismissedDatabaseStorageNotices",
  "connectOnboardingOptOutAccounts",
  "androidNavigationStyle",
  "liveActivitiesEnabled",
  "threadListSettledShelfExpanded",
  "threadListSnoozedShelfExpanded",
  "threadListWorkingShelfExpanded",
  "collapsedProjectGroups",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Extracts syncable mobile preferences into both the shared top-level ClientSettings keys
 * (shared with Web/Desktop) and a `mobilePreferences` bag (shared across iOS/Android/Quest).
 */
export function buildRelaySettingsFromMobilePreferences(
  prefs: Preferences,
  baseRemote: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  const next: Record<string, unknown> = { ...baseRemote };
  const existingMobile = isRecord(baseRemote.mobilePreferences)
    ? { ...baseRemote.mobilePreferences }
    : {};

  for (const [key, value] of Object.entries(prefs)) {
    if (value !== undefined && !MOBILE_DEVICE_LOCAL_KEYS.has(key)) {
      existingMobile[key] = value;
    }
  }
  next.mobilePreferences = existingMobile;

  if (prefs.language !== undefined) next.language = prefs.language;
  if (prefs.toolCallVisibility !== undefined) next.toolCallVisibility = prefs.toolCallVisibility;
  if (prefs.mathRenderingEnabled !== undefined) {
    next.mathRenderingEnabled = prefs.mathRenderingEnabled;
  }
  if (prefs.followUpBehavior !== undefined) next.followUpBehavior = prefs.followUpBehavior;
  if (prefs.workingShelfEnabled !== undefined) {
    next.sidebarWorkingShelfEnabled = prefs.workingShelfEnabled;
  }
  if (prefs.projectGroupingMode !== undefined) {
    next.sidebarProjectGroupingMode = prefs.projectGroupingMode;
  }
  if (prefs.modelFavorites !== undefined) next.favorites = prefs.modelFavorites;
  if (prefs.codeWordBreak !== undefined) next.wordWrap = prefs.codeWordBreak;

  return next;
}

/**
 * Merges remote relay settings into a partial MobilePreferences patch.
 * Top-level shared keys take precedence over older values in `mobilePreferences`.
 */
export function extractMobilePreferencesPatchFromRelay(
  remote: Readonly<Record<string, unknown>>,
): Partial<Preferences> {
  const patch: Record<string, unknown> = {};

  if (isRecord(remote.mobilePreferences)) {
    for (const [key, value] of Object.entries(remote.mobilePreferences)) {
      if (value !== undefined && !MOBILE_DEVICE_LOCAL_KEYS.has(key)) {
        patch[key] = value;
      }
    }
  }

  if (typeof remote.language === "string") patch.language = remote.language;
  if (typeof remote.toolCallVisibility === "string") {
    patch.toolCallVisibility = remote.toolCallVisibility;
  }
  if (typeof remote.mathRenderingEnabled === "boolean") {
    patch.mathRenderingEnabled = remote.mathRenderingEnabled;
  }
  if (remote.followUpBehavior === "queue" || remote.followUpBehavior === "steer") {
    patch.followUpBehavior = remote.followUpBehavior;
  }
  if (typeof remote.sidebarWorkingShelfEnabled === "boolean") {
    patch.workingShelfEnabled = remote.sidebarWorkingShelfEnabled;
  }
  if (
    remote.sidebarProjectGroupingMode === "repository" ||
    remote.sidebarProjectGroupingMode === "repository_path" ||
    remote.sidebarProjectGroupingMode === "separate"
  ) {
    patch.projectGroupingMode = remote.sidebarProjectGroupingMode;
  }
  if (Array.isArray(remote.favorites)) {
    patch.modelFavorites = remote.favorites;
  }
  if (typeof remote.wordWrap === "boolean") {
    patch.codeWordBreak = remote.wordWrap;
  }

  return patch as Partial<Preferences>;
}

export interface MobileUserSettingsSyncDependencies {
  readonly getUserSettings: (clerkToken: string) => Promise<RelayUserSettingsResponse>;
  readonly putUserSettings: (input: {
    readonly clerkToken: string;
    readonly settings: Record<string, unknown>;
    readonly expectedRevision?: number;
  }) => Promise<RelayUserSettingsResponse>;
  readonly loadLocalPreferences: () => Promise<Preferences>;
  readonly applyRemotePreferences: (patch: Partial<Preferences>) => Promise<Preferences>;
  readonly subscribeLocalSaved: (listener: (prefs: Preferences) => void) => () => void;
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

export function createMobileUserSettingsSyncController(deps: MobileUserSettingsSyncDependencies) {
  const debounceMs = deps.debounceMs ?? WRITE_DEBOUNCE_MS;
  let generation = 0;
  let activeAccountId: string | null = null;
  let activeReadToken: (() => Promise<string | null>) | null = null;
  let lastRevision: number | undefined = undefined;
  let lastRemoteSettings: Record<string, unknown> = {};
  let unsubscribeLocal: (() => void) | null = null;
  let debounceTimer: ReturnType<typeof setTimeout> | null = null;
  let pendingPrefs: Preferences | null = null;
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
    pendingPrefs = null;
  }

  async function pushToRelay(prefs: Preferences, expectedGen: number): Promise<void> {
    if (expectedGen !== generation || !activeReadToken) return;
    const clerkToken = await activeReadToken();
    if (!clerkToken || expectedGen !== generation) return;

    const payloadSettings = buildRelaySettingsFromMobilePreferences(prefs, lastRemoteSettings);
    try {
      const saved = await deps.putUserSettings({
        clerkToken,
        settings: payloadSettings,
        ...(lastRevision !== undefined ? { expectedRevision: lastRevision } : {}),
      });
      if (expectedGen !== generation) return;
      lastRevision = saved.revision;
      lastRemoteSettings = { ...saved.settings };
    } catch (error) {
      const conflictCurrent = extractConflictCurrent(error);
      if (conflictCurrent && expectedGen === generation) {
        const retrySettings = buildRelaySettingsFromMobilePreferences(
          prefs,
          conflictCurrent.settings,
        );
        const saved = await deps.putUserSettings({
          clerkToken,
          settings: retrySettings,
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

  function schedulePush(prefs: Preferences, expectedGen: number) {
    if (expectedGen !== generation) return;
    if (debounceMs <= 0) {
      void enqueue(async () => {
        try {
          await pushToRelay(prefs, expectedGen);
        } catch {
          // Best-effort background sync; local persistence already succeeded.
        }
      });
      return;
    }
    pendingPrefs = prefs;
    if (debounceTimer !== null) {
      clearTimeout(debounceTimer);
    }
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      const toPush = pendingPrefs;
      pendingPrefs = null;
      if (!toPush || expectedGen !== generation) return;
      void enqueue(async () => {
        try {
          await pushToRelay(toPush, expectedGen);
        } catch {
          // Best-effort background sync; local persistence already succeeded.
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
    unsubscribeLocal = deps.subscribeLocalSaved((prefs) => {
      schedulePush(prefs, expectedGen);
    });

    return enqueue(async () => {
      if (expectedGen !== generation) return;
      try {
        const clerkToken = await readClerkToken();
        if (!clerkToken || expectedGen !== generation) return;

        const remote = await deps.getUserSettings(clerkToken);
        if (expectedGen !== generation) return;

        lastRevision = remote.revision;
        lastRemoteSettings = { ...remote.settings };

        if (remote.revision > 0 && Object.keys(remote.settings).length > 0) {
          const patch = extractMobilePreferencesPatchFromRelay(remote.settings);
          if (Object.keys(patch).length > 0) {
            await deps.applyRemotePreferences(patch);
          }
        } else if (remote.revision === 0) {
          const local = await deps.loadLocalPreferences();
          if (expectedGen !== generation) return;
          await pushToRelay(local, expectedGen);
        }
      } catch {
        // Best-effort hydration; keep local preferences intact if offline.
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

const defaultMobileUserSettingsSync = createMobileUserSettingsSyncController({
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
  loadLocalPreferences: loadLocalMobilePreferences,
  applyRemotePreferences: applyRemoteMobilePreferences,
  subscribeLocalSaved: subscribeMobilePreferencesSaved,
});

export function activateMobileUserSettingsSync(
  accountId: string,
  readClerkToken: () => Promise<string | null>,
): void {
  void defaultMobileUserSettingsSync.activate(accountId, readClerkToken);
}

export function deactivateMobileUserSettingsSync(): void {
  defaultMobileUserSettingsSync.deactivate();
}
