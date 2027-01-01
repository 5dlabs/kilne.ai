/* oxlint-disable t3code/no-mock-soup-in-tests -- pre-existing Kilne test suite; TODO migrate away from vi.mock */
import type { PreparedConnection } from "@t3tools/client-runtime/connection";
import {
  EnvironmentId,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
  VOICE_REALTIME_PATH,
  type ModelSelection,
} from "@t3tools/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { resolveComposerRealtimeVoiceTarget } from "../components/chat/composerVoiceThread";
import {
  dockBackSuperbot,
  getSuperbotSurfaceSnapshot,
  popOutSuperbot,
  resetSuperbotSurfaceStoreForTests,
} from "../components/superbot/superbotSurfaceStore";
import { type Thread } from "../types";

const {
  getEnvironmentMediaSocketUrlMock,
  runEnvironmentSpeechMock,
  bindVoiceConversationGrantMock,
} = vi.hoisted(() => ({
  getEnvironmentMediaSocketUrlMock: vi.fn((_prepared: unknown, path: string) => ({ path })),
  runEnvironmentSpeechMock: vi.fn(
    async (effect: { path: string }) => `wss://t3.synthetic.invalid${effect.path}`,
  ),
  bindVoiceConversationGrantMock: vi.fn(() => () => true),
}));

vi.mock("./pcmWorklet.ts?worker&url", () => ({ default: "blob:pcm-worklet" }));
vi.mock("./runEnvironmentSpeech", () => ({
  runEnvironmentSpeech: runEnvironmentSpeechMock,
}));
vi.mock("./voiceConversationConsent", () => ({
  bindVoiceConversationGrant: bindVoiceConversationGrantMock,
  readVoiceAcknowledgement: () => "off",
}));
vi.mock("@t3tools/client-runtime/voice-input", () => ({
  getEnvironmentMediaSocketUrl: getEnvironmentMediaSocketUrlMock,
}));

import {
  getVoiceConversationSnapshot,
  selectRealtimeVoiceThread,
  startVoiceConversation,
  stopVoiceConversation,
  syncRealtimeVoiceModelSelection,
} from "./voiceConversation";

class SyntheticWebSocket {
  static instances: Array<{ url: string; socket: SyntheticWebSocket }> = [];
  readyState = 1;
  bufferedAmount = 0;
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: ((event: { code: number; wasClean: boolean; reason: string }) => void) | null = null;
  sent: Array<Record<string, unknown>> = [];

  constructor(public readonly url: string) {
    SyntheticWebSocket.instances.push({ url, socket: this });
  }

  send(data: string) {
    this.sent.push(JSON.parse(data) as Record<string, unknown>);
  }

  receive(payload: object) {
    this.onmessage?.({ data: JSON.stringify(payload) });
  }

  close() {
    this.readyState = 3;
  }
}

const ENV_ID = EnvironmentId.make("env:synthetic-local");
const PROJECT_ID = ProjectId.make("proj:synthetic-alpha");
const BOUND_THREAD_ID = ThreadId.make("thread:synthetic-chat-1");
const OTHER_THREAD_ID = ThreadId.make("thread:synthetic-chat-2");
const PREPARED = {} as PreparedConnection;

const STALE_THREAD_MODEL: ModelSelection = {
  instanceId: ProviderInstanceId.make("synthetic-stale-default"),
  model: "stale-model-v0",
};

const ACTIVE_CHAT_SELECTION: ModelSelection = {
  instanceId: ProviderInstanceId.make("synthetic-claude-work"),
  model: "claude-sonnet-4-6",
  options: [{ id: "reasoningEffort", value: "high" }],
};

const UPDATED_CHAT_SELECTION: ModelSelection = {
  instanceId: ProviderInstanceId.make("synthetic-codex-prod"),
  model: "gpt-5.4",
  options: [{ id: "reasoningEffort", value: "medium" }],
};

const OTHER_CHAT_SELECTION: ModelSelection = {
  instanceId: ProviderInstanceId.make("synthetic-gemini-fast"),
  model: "gemini-2.5-flash",
};

function makeThread(
  id: ThreadId,
  _modelSelection: ModelSelection,
): Pick<Thread, "id" | "title" | "branch" | "worktreePath"> {
  return {
    id,
    title: "Synthetic Voice Chat",
    branch: "main",
    worktreePath: "/tmp/synthetic-repo",
  };
}

describe("current-chat voice modelSelection continuity across pop-out and dock-back", () => {
  const originalWebSocket = globalThis.WebSocket;
  const originalAudioContext = globalThis.AudioContext;
  const originalAudioWorkletNode = globalThis.AudioWorkletNode;
  const originalNavigator = globalThis.navigator;
  const originalLocalStorage = globalThis.localStorage;

  beforeEach(() => {
    SyntheticWebSocket.instances = [];
    getEnvironmentMediaSocketUrlMock.mockClear();
    runEnvironmentSpeechMock.mockClear();
    bindVoiceConversationGrantMock.mockClear();
    resetSuperbotSurfaceStoreForTests();

    const storageMap = new Map<string, string>();
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: {
        getItem: (key: string) => storageMap.get(key) ?? null,
        setItem: (key: string, value: string) => void storageMap.set(key, value),
        removeItem: (key: string) => void storageMap.delete(key),
      },
    });

    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      value: {
        mediaDevices: {
          getUserMedia: vi.fn(async () => ({
            getTracks: () => [{ stop: vi.fn(), addEventListener: vi.fn() }],
            getAudioTracks: () => [{ enabled: true, stop: vi.fn() }],
          })),
        },
      },
    });

    class FakeAudioContext {
      state = "running";
      currentTime = 0;
      destination = {};
      audioWorklet = { addModule: vi.fn(async () => undefined) };
      resume = vi.fn(async () => undefined);
      close = vi.fn(async () => undefined);
      createGain = () => ({ gain: { value: 1 }, connect: vi.fn() });
      createMediaStreamSource = () => ({ connect: vi.fn() });
    }

    class FakeAudioWorkletNode {
      port = { onmessage: null, postMessage: vi.fn(), close: vi.fn() };
      connect = vi.fn();
      disconnect = vi.fn();
    }

    globalThis.WebSocket = SyntheticWebSocket as unknown as typeof WebSocket;
    globalThis.AudioContext = FakeAudioContext as unknown as typeof AudioContext;
    globalThis.AudioWorkletNode = FakeAudioWorkletNode as unknown as typeof AudioWorkletNode;
  });

  afterEach(() => {
    stopVoiceConversation();
    resetSuperbotSurfaceStoreForTests();
    globalThis.WebSocket = originalWebSocket;
    globalThis.AudioContext = originalAudioContext;
    globalThis.AudioWorkletNode = originalAudioWorkletNode;
    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      value: originalNavigator,
    });
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: originalLocalStorage,
    });
  });

  it("dispatches spoken turns with the active chat's exact provider instance and model and preserves it across pop-out and dock-back without reconnecting", async () => {
    const createThread = vi.fn(async () => ({ _tag: "Success" as const }));

    // Server thread whose persisted thread.modelSelection is stale, while composer has a newer
    // cross-provider selection held in draft state (matching normal composer semantics).
    const voiceTarget = resolveComposerRealtimeVoiceTarget(
      {
        environmentId: ENV_ID,
        isServerThread: true,
        activeThread: makeThread(BOUND_THREAD_ID, STALE_THREAD_MODEL),
        activeProjectId: PROJECT_ID,
        projectSelectionRequired: false,
        selectedModelSelection: ACTIVE_CHAT_SELECTION,
        noProviderAvailable: false,
        providerCatalogPending: false,
        providerSendBlockReason: null,
        runtimeModeCeilingDenial: null,
        multipleModelSelections: null,
        runtimeMode: "full-access",
      },
      { createThread },
    );

    expect(voiceTarget.realtimeThreadBlockedReason).toBeUndefined();
    expect(voiceTarget.modelSelection).toEqual(ACTIVE_CHAT_SELECTION);

    await startVoiceConversation({
      prepared: PREPARED,
      environmentId: ENV_ID,
      grantId: "synthetic-grant",
      microphoneId: "",
      realtimeThreadId: voiceTarget.threadId!,
      ...(voiceTarget.modelSelection ? { realtimeModelSelection: voiceTarget.modelSelection } : {}),
    });

    // Must connect to the active chat's Realtime route, never silently substituting /ws/voice-session.
    expect(getEnvironmentMediaSocketUrlMock).toHaveBeenCalledWith(PREPARED, VOICE_REALTIME_PATH);
    expect(SyntheticWebSocket.instances).toHaveLength(1);
    const control = SyntheticWebSocket.instances[0]!.socket;
    control.onopen?.();
    control.receive({
      type: "ready",
      threadId: BOUND_THREAD_ID,
      value: "synthetic-ephemeral-token",
    });
    control.receive({
      type: "target",
      threadId: BOUND_THREAD_ID,
      title: "Synthetic Voice Chat",
    });

    expect(SyntheticWebSocket.instances).toHaveLength(2);
    const provider = SyntheticWebSocket.instances[1]!.socket;
    provider.receive({ type: "session.created" });

    expect(getVoiceConversationSnapshot()?.phase).toBe("live");
    expect(getVoiceConversationSnapshot()?.realtimeTarget).toEqual({
      threadId: BOUND_THREAD_ID,
      title: "Synthetic Voice Chat",
      modelSelection: ACTIVE_CHAT_SELECTION,
    });

    const speak = (itemId: string, transcript: string) => {
      provider.receive({ type: "input_audio_buffer.speech_started", item_id: itemId });
      provider.receive({ type: "input_audio_buffer.speech_stopped", item_id: itemId });
      provider.receive({ type: "input_audio_buffer.committed", item_id: itemId });
      provider.receive({
        type: "conversation.item.input_audio_transcription.completed",
        item_id: itemId,
        transcript,
      });
    };

    // 1. Docked turn dispatches exact composer selection (not stale thread model).
    speak("turn-docked-1", "Check synthetic status while docked.");
    expect(control.sent.at(-1)).toMatchObject({
      type: "submit",
      threadId: BOUND_THREAD_ID,
      text: "Check synthetic status while docked.",
      modelSelection: ACTIVE_CHAT_SELECTION,
    });

    // 2. Pop out into standalone Orb Session: zero reconnects, selection preserved.
    popOutSuperbot();
    expect(getSuperbotSurfaceSnapshot().surface).toBe("popout");
    expect(SyntheticWebSocket.instances).toHaveLength(2);
    expect(getVoiceConversationSnapshot()?.realtimeTarget?.modelSelection).toEqual(
      ACTIVE_CHAT_SELECTION,
    );

    // Viewing another thread in T3 while popped out must NOT clobber the bound thread's selection.
    syncRealtimeVoiceModelSelection(OTHER_THREAD_ID, {
      modelSelection: OTHER_CHAT_SELECTION,
    });

    speak("turn-popout-2", "Run synthetic follow-up while popped out.");
    expect(control.sent.at(-1)).toMatchObject({
      type: "submit",
      threadId: BOUND_THREAD_ID,
      text: "Run synthetic follow-up while popped out.",
      modelSelection: ACTIVE_CHAT_SELECTION,
    });

    // 3. Changing the bound chat's composer model updates live session and survives dock-back.
    syncRealtimeVoiceModelSelection(BOUND_THREAD_ID, {
      modelSelection: UPDATED_CHAT_SELECTION,
    });
    expect(getVoiceConversationSnapshot()?.realtimeTarget?.modelSelection).toEqual(
      UPDATED_CHAT_SELECTION,
    );

    dockBackSuperbot({ focusDock: false });
    expect(getSuperbotSurfaceSnapshot().surface).toBe("docked");
    expect(SyntheticWebSocket.instances).toHaveLength(2);
    expect(getVoiceConversationSnapshot()?.realtimeTarget?.modelSelection).toEqual(
      UPDATED_CHAT_SELECTION,
    );

    speak("turn-dockback-3", "Confirm synthetic selection after dock-back.");
    expect(control.sent.at(-1)).toMatchObject({
      type: "submit",
      threadId: BOUND_THREAD_ID,
      text: "Confirm synthetic selection after dock-back.",
      modelSelection: UPDATED_CHAT_SELECTION,
    });

    // 4. Explicitly opting into the other chat switches both target and modelSelection cleanly.
    selectRealtimeVoiceThread(OTHER_THREAD_ID, OTHER_CHAT_SELECTION);
    control.receive({
      type: "target",
      threadId: OTHER_THREAD_ID,
      title: "Other Synthetic Chat",
    });
    expect(getVoiceConversationSnapshot()?.realtimeTarget).toEqual({
      threadId: OTHER_THREAD_ID,
      title: "Other Synthetic Chat",
      modelSelection: OTHER_CHAT_SELECTION,
    });

    speak("turn-switched-4", "Ask in switched chat.");
    expect(control.sent.at(-1)).toMatchObject({
      type: "submit",
      threadId: OTHER_THREAD_ID,
      text: "Ask in switched chat.",
      modelSelection: OTHER_CHAT_SELECTION,
    });
  });
});
