import { msg } from "gt-react";
import { useEffect, useSyncExternalStore } from "react";
import { m } from "../../i18n/messages";
import {
  type VoiceConversationSnapshot,
  getVoiceConversationLevels,
  useVoiceConversation,
} from "../../speech/voiceConversation";
import { type MotionValue, createMotionValue } from "./beui/lib/motion";

export type SuperbotLifecycleStatus =
  | "idle"
  | "connecting"
  | "listening"
  | "thinking"
  | "speaking"
  | "ended"
  | "error";

export type SuperbotPresenceAppearance = "orb" | "mascot";

const APPEARANCE_STORAGE_KEY = "t3:superbot-appearance:v1";

function readPersistedAppearance(): SuperbotPresenceAppearance {
  if (typeof window === "undefined") return "orb";
  try {
    const raw = window.localStorage?.getItem(APPEARANCE_STORAGE_KEY);
    return raw === "mascot" ? "mascot" : "orb";
  } catch {
    return "orb";
  }
}

function writePersistedAppearance(next: SuperbotPresenceAppearance): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage?.setItem(APPEARANCE_STORAGE_KEY, next);
  } catch {
    // Ignore storage errors in restricted contexts.
  }
}

export type SuperbotSurface = "docked" | "popout";

export interface SuperbotSurfaceSnapshot {
  readonly surface: SuperbotSurface;
  readonly popupBlocked: boolean;
  readonly transitionSeq: number;
  readonly popOutCount: number;
  readonly dockBackCount: number;
  /** Incremented whenever the user explicitly opens Superbot expecting immediate listening. */
  readonly autoStartTalkSeq: number;
}

const INITIAL_SURFACE_SNAPSHOT: SuperbotSurfaceSnapshot = {
  surface: "docked",
  popupBlocked: false,
  transitionSeq: 0,
  popOutCount: 0,
  dockBackCount: 0,
  autoStartTalkSeq: 0,
};

export interface SuperbotPopoutHostController {
  /** Synchronously open or focus the standalone popout window during a user gesture. */
  readonly openOrFocus: () => void;
  /** Focus an already-open popout window (or fallback overlay) without spawning a duplicate. */
  readonly focus: () => void;
}

export type SuperbotComputerLayout = "split" | "focus";

export interface SuperbotComputerPaneState {
  readonly open: boolean;
  readonly layout: SuperbotComputerLayout;
}

const INITIAL_COMPUTER_PANE_STATE: SuperbotComputerPaneState = {
  open: false,
  layout: "split",
};

let surfaceState: SuperbotSurfaceSnapshot = INITIAL_SURFACE_SNAPSHOT;
let appearanceState: SuperbotPresenceAppearance = readPersistedAppearance();
let computerPaneState: SuperbotComputerPaneState = INITIAL_COMPUTER_PANE_STATE;
let voiceContextSeq = 0;
const listeners = new Set<() => void>();
const appearanceListeners = new Set<() => void>();
const computerPaneListeners = new Set<() => void>();
let dockFocusTarget: (() => void) | null = null;
let popoutHostController: SuperbotPopoutHostController | null = null;

/** Shared audio activity MotionValue driven outside React so Orb updates never cause render loops. */
const sharedActivity = createMotionValue(0);
let levelTimer: ReturnType<typeof setInterval> | null = null;
let levelSubscribers = 0;

function acquireSuperbotActivityPolling(): () => void {
  if (typeof window === "undefined") return () => {};
  levelSubscribers += 1;
  if (levelTimer === null) {
    levelTimer = setInterval(() => {
      const levels = getVoiceConversationLevels();
      sharedActivity.set(Math.max(levels.inputLevel, levels.outputLevel));
    }, 33);
  }
  return () => {
    levelSubscribers = Math.max(0, levelSubscribers - 1);
    if (levelSubscribers === 0 && levelTimer !== null) {
      clearInterval(levelTimer);
      levelTimer = null;
      sharedActivity.set(0);
    }
  };
}

function emit() {
  for (const listener of listeners) listener();
}

export function getSuperbotSurfaceSnapshot(): SuperbotSurfaceSnapshot {
  return surfaceState;
}

function subscribeSuperbotSurface(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useSuperbotSurface(): SuperbotSurfaceSnapshot {
  return useSyncExternalStore(
    subscribeSuperbotSurface,
    getSuperbotSurfaceSnapshot,
    getSuperbotSurfaceSnapshot,
  );
}

export function registerDockFocusTarget(focus: (() => void) | null): void {
  dockFocusTarget = focus;
}

export function registerPopoutHostController(
  controller: SuperbotPopoutHostController | null,
): void {
  popoutHostController = controller;
}

/**
 * Pop out into (or focus) the standalone Voice Assistant (Orb Session) window.
 * Never disconnects or recreates the active voice session, and never spawns duplicate windows.
 */
export function popOutSuperbot(options?: { readonly autoStartTalk?: boolean }): void {
  const nextAutoStartTalkSeq = options?.autoStartTalk
    ? surfaceState.autoStartTalkSeq + 1
    : surfaceState.autoStartTalkSeq;
  if (surfaceState.surface === "popout") {
    if (nextAutoStartTalkSeq !== surfaceState.autoStartTalkSeq) {
      surfaceState = {
        ...surfaceState,
        autoStartTalkSeq: nextAutoStartTalkSeq,
      };
      emit();
    }
    popoutHostController?.focus();
    return;
  }
  surfaceState = {
    ...surfaceState,
    surface: "popout",
    popupBlocked: false,
    transitionSeq: surfaceState.transitionSeq + 1,
    popOutCount: surfaceState.popOutCount + 1,
    autoStartTalkSeq: nextAutoStartTalkSeq,
  };
  popoutHostController?.openOrFocus();
  emit();
}

/**
 * Dock back into T3's Voice Dock.
 * Explicitly distinct from Stop: preserves the active voice session and transcript,
 * and transfers keyboard focus back to the docked control.
 */
export function dockBackSuperbot(options?: { readonly focusDock?: boolean }): void {
  if (surfaceState.surface === "docked") return;
  surfaceState = {
    ...surfaceState,
    surface: "docked",
    popupBlocked: false,
    transitionSeq: surfaceState.transitionSeq + 1,
    dockBackCount: surfaceState.dockBackCount + 1,
  };
  emit();
  if (options?.focusDock !== false) {
    queueMicrotask(() => dockFocusTarget?.());
  }
}

export function markSuperbotPopupBlocked(blocked: boolean): void {
  if (surfaceState.popupBlocked === blocked) return;
  surfaceState = { ...surfaceState, popupBlocked: blocked };
  emit();
}

export function getSuperbotAppearance(): SuperbotPresenceAppearance {
  return appearanceState;
}

/**
 * Switches visual presence between Orb (default) and optional Mascot.
 * Purely cosmetic local state: never restarts, interrupts, or alters Talk audio or Super Thread identity.
 */
export function setSuperbotAppearance(next: SuperbotPresenceAppearance): void {
  if (appearanceState === next) return;
  appearanceState = next;
  writePersistedAppearance(next);
  for (const listener of appearanceListeners) listener();
}

function subscribeSuperbotAppearance(listener: () => void): () => void {
  appearanceListeners.add(listener);
  return () => {
    appearanceListeners.delete(listener);
  };
}

export function useSuperbotAppearance(): SuperbotPresenceAppearance {
  return useSyncExternalStore(
    subscribeSuperbotAppearance,
    getSuperbotAppearance,
    getSuperbotAppearance,
  );
}

function emitComputerPane(): void {
  for (const listener of computerPaneListeners) listener();
}

function getSuperbotComputerPaneState(): SuperbotComputerPaneState {
  return computerPaneState;
}

function subscribeSuperbotComputerPane(listener: () => void): () => void {
  computerPaneListeners.add(listener);
  return () => {
    computerPaneListeners.delete(listener);
  };
}

export function useSuperbotComputerPane(): SuperbotComputerPaneState {
  return useSyncExternalStore(
    subscribeSuperbotComputerPane,
    getSuperbotComputerPaneState,
    getSuperbotComputerPaneState,
  );
}

export function toggleSuperbotComputerPane(): void {
  computerPaneState = { ...computerPaneState, open: !computerPaneState.open };
  emitComputerPane();
}

export function setSuperbotComputerLayout(layout: SuperbotComputerLayout): void {
  if (computerPaneState.layout === layout) return;
  computerPaneState = { ...computerPaneState, layout };
  emitComputerPane();
}

/**
 * Monotonic context sequence counter shared across popout mount/unmount cycles so docking
 * and reopening the popout while Talk stays live never emits a lower contextSeq.
 */
export function nextSuperbotVoiceContextSeq(): number {
  voiceContextSeq += 1;
  return voiceContextSeq;
}

export function resetSuperbotSurfaceStoreForTests(): void {
  surfaceState = INITIAL_SURFACE_SNAPSHOT;
  appearanceState = "orb";
  computerPaneState = INITIAL_COMPUTER_PANE_STATE;
  voiceContextSeq = 0;
  if (typeof window !== "undefined") {
    try {
      window.localStorage?.removeItem(APPEARANCE_STORAGE_KEY);
    } catch {
      // Ignore storage errors in restricted contexts.
    }
  }
  dockFocusTarget = null;
  popoutHostController = null;
  sharedActivity.jump(0);
  if (levelTimer !== null) {
    clearInterval(levelTimer);
    levelTimer = null;
  }
  levelSubscribers = 0;
  emit();
  for (const listener of appearanceListeners) listener();
  emitComputerPane();
}

export function mapSnapshotToVoiceAgentStatus(
  snapshot: VoiceConversationSnapshot | null,
): SuperbotLifecycleStatus {
  if (!snapshot) return "idle";
  if (snapshot.phase === "connecting") return "connecting";
  if (snapshot.phase === "failed") return "error";
  if (snapshot.phase === "ended") return "ended";
  if (snapshot.speaking !== null || snapshot.replySpeaking) return "speaking";
  if (snapshot.acknowledged && !snapshot.userSpeaking) return "thinking";
  return "listening";
}

export type SuperbotTransportState = "livekit" | "direct" | "pending" | "none";

export interface SuperbotTransportBadge {
  readonly state: SuperbotTransportState;
  readonly label: string;
  readonly effectiveTransport?: "livekit" | "direct-elevenlabs";
  readonly attemptId?: string;
  readonly diagnosticSummary?: string;
}

/**
 * Resolves the compact per-session transport indicator strictly from server-confirmed
 * `effectiveTransport` (never inferred from settings, credentials, or preferences),
 * with explicit pending and no-route states and redacted attempt-correlated diagnostics.
 */
export function resolveSuperbotTransportBadge(
  snapshot: VoiceConversationSnapshot | null,
): SuperbotTransportBadge {
  const diag = snapshot?.realtimeDiagnostic;
  const attemptId = diag?.attemptId ?? snapshot?.attemptId;
  const diagParts: Array<string> = [];
  if (diag?.stage) diagParts.push(diag.stage);
  if (diag?.category) diagParts.push(diag.category);
  if (diag?.providerCode) diagParts.push(diag.providerCode);
  if (diag?.browserAudioPlaying) {
    diagParts.push(m(msg("Browser received and started room audio")));
  }
  if (attemptId) diagParts.push(`attempt ${attemptId}`);
  const diagnosticSummary = diagParts.length > 0 ? diagParts.join(" · ") : undefined;

  if (!snapshot || snapshot.phase === "ended") {
    return {
      state: "none",
      label: m(msg("No active route")),
      ...(attemptId ? { attemptId } : {}),
      ...(diagnosticSummary ? { diagnosticSummary } : {}),
    };
  }

  const confirmedTransport = diag?.routeConfirmed === true ? diag.effectiveTransport : undefined;

  if (confirmedTransport === "livekit") {
    return {
      state: "livekit",
      label:
        diag?.namedSpeechMode === "gemini-live"
          ? m(msg("t3-superbot-local · Gemini 3.8 Live configured"))
          : diag?.namedSpeechMode === "google-split"
            ? m(msg("Named worker · Google speech configured"))
            : diag?.namedAgent
              ? m(msg("LiveKit · t3-superbot-local"))
              : m(msg("LiveKit Cloud · ElevenLabs voice")),
      effectiveTransport: "livekit",
      ...(attemptId ? { attemptId } : {}),
      ...(diagnosticSummary ? { diagnosticSummary } : {}),
    };
  }
  if (confirmedTransport === "direct-elevenlabs") {
    return {
      state: "direct",
      label: m(msg("Direct ElevenLabs")),
      effectiveTransport: "direct-elevenlabs",
      ...(attemptId ? { attemptId } : {}),
      ...(diagnosticSummary ? { diagnosticSummary } : {}),
    };
  }
  if (snapshot.phase === "connecting") {
    return {
      state: "pending",
      label: m(msg("Connecting route…")),
      ...(attemptId ? { attemptId } : {}),
      ...(diagnosticSummary ? { diagnosticSummary } : {}),
    };
  }
  return {
    state: "none",
    label: m(msg("No active route")),
    ...(attemptId ? { attemptId } : {}),
    ...(diagnosticSummary ? { diagnosticSummary } : {}),
  };
}

export function useSuperbotActivityValue(): MotionValue<number> {
  const snapshot = useVoiceConversation();
  const active = snapshot?.phase === "live" || snapshot?.phase === "connecting";

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Keeps the external audio-meter polling timer active while a voice session is live or connecting.
  useEffect(() => {
    if (!active) return;
    return acquireSuperbotActivityPolling();
  }, [active]);

  return sharedActivity;
}
