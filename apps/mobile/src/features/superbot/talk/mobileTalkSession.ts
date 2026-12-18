import type { RealtimeConversationStorage } from "@t3tools/client-runtime/voice-conversation";
import type { EnvironmentId, ModelSelection } from "@t3tools/contracts";
import { useSyncExternalStore } from "react";

import { applyPendingTalkVoice } from "./mobileTalkVoicePreference";
import { SUPERBOT_TALK_STOPPED, type SuperbotTalkState } from "./superbotTalk.logic";
import {
  startSuperbotTalk,
  type SuperbotTalkPorts,
  type SuperbotTalkSession,
  type SuperbotTalkTarget,
  type SuperbotTalkTranscriptEntry,
} from "./superbotTalkConversation";

export interface MobileTalkSnapshot {
  readonly state: SuperbotTalkState;
  readonly target: SuperbotTalkTarget | null;
  readonly targetTitle: string | null;
  readonly caption: string | null;
  /** Live Talk transcript for the Superbot thread, newest last. */
  readonly transcript: ReadonlyArray<SuperbotTalkTranscriptEntry>;
  readonly micMuted: boolean;
  readonly speakerMuted: boolean;
}

export interface MobileTalkRetryOverride {
  readonly target?: SuperbotTalkTarget;
  readonly targetTitle?: string;
}

export interface MobileTalkPresentationState {
  readonly openEnvironmentId: EnvironmentId | null;
  readonly unavailableError: string | null;
  readonly onRetry: ((override?: MobileTalkRetryOverride) => void) | null;
}

const STOPPED: MobileTalkSnapshot = {
  state: SUPERBOT_TALK_STOPPED,
  target: null,
  targetTitle: null,
  caption: null,
  transcript: [],
  micMuted: false,
  speakerMuted: false,
};

const TRANSCRIPT_LIMIT = 50;
const transcripts = new Map<string, ReadonlyArray<SuperbotTalkTranscriptEntry>>();

function transcriptKey(target: SuperbotTalkTarget): string {
  return `superbot-talk-transcript.${target.environmentId}.${target.threadId}`;
}

function isTranscriptEntry(value: unknown): value is SuperbotTalkTranscriptEntry {
  if (typeof value !== "object" || value === null) return false;
  const entry = value as Record<string, unknown>;
  return (
    typeof entry.id === "string" &&
    (entry.role === "user" || entry.role === "assistant") &&
    typeof entry.text === "string" &&
    typeof entry.final === "boolean"
  );
}

function loadTalkTranscript(
  target: SuperbotTalkTarget,
  storage: RealtimeConversationStorage | undefined,
): ReadonlyArray<SuperbotTalkTranscriptEntry> {
  const key = transcriptKey(target);
  const cached = transcripts.get(key);
  if (cached) return cached;
  let loaded: ReadonlyArray<SuperbotTalkTranscriptEntry> = [];
  try {
    const raw = storage?.getItem(key);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    if (Array.isArray(parsed)) loaded = parsed.filter(isTranscriptEntry).slice(-TRANSCRIPT_LIMIT);
  } catch {
    loaded = [];
  }
  transcripts.set(key, loaded);
  return loaded;
}

export function appendTalkTranscript(
  list: ReadonlyArray<SuperbotTalkTranscriptEntry>,
  entry: SuperbotTalkTranscriptEntry,
): ReadonlyArray<SuperbotTalkTranscriptEntry> {
  const index = list.findIndex((existing) => existing.id === entry.id);
  const next =
    index >= 0 ? list.map((existing, i) => (i === index ? entry : existing)) : [...list, entry];
  return next.slice(-TRANSCRIPT_LIMIT);
}

/** Test seam: forgets transcripts cached for this app session. */
export function resetMobileTalkTranscriptsForTest(): void {
  transcripts.clear();
}

const CLOSED_PRESENTATION: MobileTalkPresentationState = {
  openEnvironmentId: null,
  unavailableError: null,
  onRetry: null,
};

type ActiveTalkSession = { session: SuperbotTalkSession | null };

let snapshot = STOPPED;
let presentation = CLOSED_PRESENTATION;
let current: ActiveTalkSession | null = null;
const listeners = new Set<() => void>();
const presentationListeners = new Set<() => void>();
const beforeStartHooks = new Set<() => void | Promise<void>>();

function publish(next: MobileTalkSnapshot) {
  snapshot = next;
  for (const listener of listeners) listener();
}

function publishPresentation(next: MobileTalkPresentationState) {
  presentation = next;
  for (const listener of presentationListeners) listener();
}

export function isMobileTalkActive(state: SuperbotTalkState): boolean {
  return state.phase !== "stopped" && state.phase !== "error";
}

export function registerMobileTalkBeforeStart(hook: () => void | Promise<void>): () => void {
  beforeStartHooks.add(hook);
  return () => beforeStartHooks.delete(hook);
}

export function openMobileTalkView(input: {
  readonly environmentId: EnvironmentId;
  readonly unavailableError?: string | null;
  readonly onRetry?: ((override?: MobileTalkRetryOverride) => void) | null;
}): void {
  const nextUnavailableError = input.unavailableError ?? null;
  const nextOnRetry = input.onRetry !== undefined ? input.onRetry : presentation.onRetry;
  if (
    presentation.openEnvironmentId === input.environmentId &&
    presentation.unavailableError === nextUnavailableError &&
    presentation.onRetry === nextOnRetry
  ) {
    return;
  }
  publishPresentation({
    openEnvironmentId: input.environmentId,
    unavailableError: nextUnavailableError,
    onRetry: nextOnRetry,
  });
}

export function closeMobileTalkView(): void {
  if (presentation !== CLOSED_PRESENTATION) {
    publishPresentation(CLOSED_PRESENTATION);
  }
}

/**
 * Ends only the live Talk audio session while keeping the full-screen Superbot thread view open.
 */
export function endMobileTalkAudio(): void {
  const previous = current;
  current = null;
  previous?.session?.stop();
  if (snapshot !== STOPPED) publish(STOPPED);
}

export function stopMobileTalk(): void {
  endMobileTalkAudio();
  if (presentation !== CLOSED_PRESENTATION) publishPresentation(CLOSED_PRESENTATION);
}

export function interruptMobileTalk(): void {
  current?.session?.interrupt();
}

export function setMobileTalkMicMuted(muted: boolean): void {
  if (!isMobileTalkActive(snapshot.state)) return;
  if (snapshot.micMuted === muted) return;
  current?.session?.setMicMuted(muted);
  publish({ ...snapshot, micMuted: muted });
}

export function setMobileTalkSpeakerMuted(muted: boolean): void {
  if (!isMobileTalkActive(snapshot.state)) return;
  if (snapshot.speakerMuted === muted) return;
  current?.session?.setSpeakerMuted(muted);
  publish({ ...snapshot, speakerMuted: muted });
}

export function dismissMobileTalkError(): void {
  if (snapshot.state.phase === "error") publish(STOPPED);
}

export function ensureMobileTalkSession(input: {
  readonly target: SuperbotTalkTarget;
  readonly targetTitle: string;
  readonly createPorts: () => SuperbotTalkPorts;
}): { readonly started: boolean } {
  if (
    isMobileTalkActive(snapshot.state) &&
    snapshot.target?.environmentId === input.target.environmentId &&
    snapshot.target.threadId === input.target.threadId
  ) {
    return { started: false };
  }
  startMobileTalk({
    target: input.target,
    targetTitle: input.targetTitle,
    ports: input.createPorts(),
  });
  return { started: true };
}

export function startMobileTalk(input: {
  readonly target: SuperbotTalkTarget;
  readonly targetTitle: string;
  readonly ports: SuperbotTalkPorts;
}): () => void {
  const previous = current;
  current = null;
  previous?.session?.stop();
  const owner: ActiveTalkSession = { session: null };
  current = owner;
  const { ports, target, targetTitle } = input;
  let transcript = loadTalkTranscript(target, ports.transcriptStorage);
  const session = startSuperbotTalk({
    target,
    onTranscript(entry) {
      transcript = appendTalkTranscript(transcript, entry);
      const key = transcriptKey(target);
      transcripts.set(key, transcript);
      try {
        ports.transcriptStorage?.setItem(key, JSON.stringify(transcript));
      } catch {
        // The in-memory copy still serves this app session.
      }
      if (current === owner && isMobileTalkActive(snapshot.state)) {
        publish({ ...snapshot, transcript });
      }
    },
    ...(ports.requireNamedAgent
      ? { prepareVoice: () => applyPendingTalkVoice(target.environmentId) }
      : {}),
    ports: {
      ...ports,
      requestMicrophone: async () => {
        if (current !== owner) return false;
        await Promise.all([...beforeStartHooks].map((hook) => hook()));
        return current === owner && (await ports.requestMicrophone());
      },
    },
    onState(state, caption = null) {
      if (current !== owner) return;
      if (!isMobileTalkActive(state)) current = null;
      if (state.phase === "stopped") publish(STOPPED);
      else
        publish({
          state,
          target,
          targetTitle,
          caption: state.phase === "speaking" ? caption : null,
          transcript,
          micMuted: isMobileTalkActive(state) ? snapshot.micMuted : false,
          speakerMuted: isMobileTalkActive(state) ? snapshot.speakerMuted : false,
        });
    },
  });
  owner.session = session;
  if (current !== owner) session.stop();
  return () => {
    if (current === owner) stopMobileTalk();
  };
}

export function setMobileTalkModelSelection(
  target: Pick<SuperbotTalkTarget, "environmentId" | "threadId">,
  selection: ModelSelection,
): void {
  if (
    current?.session &&
    snapshot.target?.environmentId === target.environmentId &&
    snapshot.target.threadId === target.threadId
  ) {
    current.session.setModelSelection(selection);
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function subscribePresentation(listener: () => void): () => void {
  presentationListeners.add(listener);
  return () => presentationListeners.delete(listener);
}

export function getMobileTalkSnapshot(): MobileTalkSnapshot {
  return snapshot;
}

export function getMobileTalkPresentation(): MobileTalkPresentationState {
  return presentation;
}

export function useMobileTalk(): MobileTalkSnapshot {
  return useSyncExternalStore(subscribe, getMobileTalkSnapshot, getMobileTalkSnapshot);
}

export function useMobileTalkPresentation(): MobileTalkPresentationState {
  return useSyncExternalStore(
    subscribePresentation,
    getMobileTalkPresentation,
    getMobileTalkPresentation,
  );
}
