/* oxlint-disable t3code/no-mock-soup-in-tests -- pre-existing Kilne test suite; TODO migrate away from vi.mock */
import "~/index.css";
import { DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts/settings";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { type ServerSettings, type ServerSettingsPatch } from "@t3tools/contracts/settings";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import { useSyncExternalStore } from "react";
import { render } from "../../../test/render";

const ENV_ID = EnvironmentId.make("env:popout-identity");
const PROJECT_MONO = ProjectId.make("project:monorepo");
const SUPERBOT_THREAD_ID = ThreadId.make("thread:superbot-persisted-id");
const TASK_A_ID = ThreadId.make("thread:task-a-voice");
const TASK_B_ID = ThreadId.make("thread:task-b-voice");

const harnessState = vi.hoisted(() => {
  const voiceListeners = new Set<() => void>();
  const projectionListeners = new Set<() => void>();
  let projectionVersion = 0;
  return {
    voiceListeners,
    projectionListeners,
    getProjectionVersion: () => projectionVersion,
    notifyProjection: () => {
      projectionVersion += 1;
      for (const listener of projectionListeners) listener();
    },
    notifyVoice: () => {
      for (const listener of voiceListeners) listener();
    },
    voiceSnapshot: null as {
      readonly environmentId: EnvironmentId;
      readonly phase: "connecting" | "live" | "idle" | "failed" | "ended";
      readonly micMuted: boolean;
      readonly speakerMuted?: boolean;
      readonly heard?: string;
      readonly heardFinal?: boolean;
      readonly realtimeTarget: { readonly threadId: ThreadId; readonly title: string } | null;
      readonly transcript: ReadonlyArray<{
        readonly id: string;
        readonly role: "user" | "assistant";
        readonly text: string;
        readonly final: boolean;
      }>;
      readonly speaking?: { readonly text: string } | null;
      readonly error?: { readonly message: string } | null;
    } | null,
    startVoiceConversation: vi.fn<(...args: ReadonlyArray<unknown>) => Promise<void>>(
      async () => undefined,
    ),
    stopVoiceConversation: vi.fn<() => void>(),
    syncRealtimeVoiceModelSelection: vi.fn<(...args: ReadonlyArray<unknown>) => void>(),
    setRealtimeVoiceGeminiVoice: vi.fn<(...args: ReadonlyArray<unknown>) => void>(),
    setVoiceConversationMicMuted: vi.fn<(muted: boolean) => void>(),
    setVoiceConversationSpeakerMuted: vi.fn<(muted: boolean) => void>(),
    interruptVoiceConversation: vi.fn<() => void>(),
    serverSettings: null as ServerSettings | null,
    serverSettingsAtom: null as Atom.Atom<ServerSettings | null> | null,
    snapshotAtom: null as Atom.Atom<unknown> | null,
    serverConfigsMap: new Map<unknown, unknown>(),
    serverConfigsAtom: null as Atom.Atom<Map<unknown, unknown>> | null,
    primaryEnvironmentIdAtom: null as Atom.Atom<EnvironmentId | null> | null,
    createdThreads: [] as Array<unknown>,
    updatedMetadata: [] as Array<unknown>,
    startedTurns: [] as Array<unknown>,
    updatedSettingsPatches: [] as Array<ServerSettingsPatch>,
    durableMessagesByThread: new Map<
      ThreadId,
      ReadonlyArray<{
        readonly id: string;
        readonly role: "user" | "assistant";
        readonly text: string;
        readonly streaming: boolean;
        readonly createdBy?: "user" | "agent" | "system";
        readonly creationSource?: "web" | "mcp" | "server" | "provider";
        readonly senderThreadId?: ThreadId;
        readonly notification?: { readonly summary: string };
      }>
    >(),
    turnItemsByThread: new Map<ThreadId, ReadonlyArray<Record<string, unknown>>>(),
  };
});

vi.mock("../../lib/attachmentUploadQueue", () => ({
  releaseDraftAttachment: () => undefined,
  releaseDraftAttachments: () => undefined,
  releaseAttachmentUpload: () => undefined,
  releasePersistedAttachmentUpload: () => undefined,
  verifyStashedAttachmentUpload: async () => ({ status: "missing" }),
  refreshExpiredAttachmentUploads: async () => undefined,
  retryAttachmentUpload: () => undefined,
  useAttachmentUploadStore: () => ({ uploadsByImageId: {} }),
  readAttachmentUpload: () => undefined,
  startAttachmentUpload: () => undefined,
  awaitAttachmentUploads: async () => undefined,
  getUploadedAttachments: ({
    images,
  }: {
    images: ReadonlyArray<{
      type: string;
      id: string;
      name: string;
      mimeType: string;
      sizeBytes: number;
    }>;
  }) => images.map((attachment) => ({ ...attachment, id: `uploaded:${attachment.id}` })),
}));

vi.mock("../../speech/voiceConversation", () => ({
  useVoiceConversation: () =>
    useSyncExternalStore(
      (listener) => {
        harnessState.voiceListeners.add(listener);
        return () => harnessState.voiceListeners.delete(listener);
      },
      () => harnessState.voiceSnapshot,
      () => harnessState.voiceSnapshot,
    ),
  getVoiceConversationSnapshot: () => harnessState.voiceSnapshot,
  getVoiceConversationLevels: () => ({ inputLevel: 0, outputLevel: 0 }),
  subscribeVoiceConversation: () => () => undefined,
  startVoiceConversation: (...args: ReadonlyArray<unknown>) =>
    harnessState.startVoiceConversation(...args),
  stopVoiceConversation: () => harnessState.stopVoiceConversation(),
  syncRealtimeVoiceModelSelection: (...args: ReadonlyArray<unknown>) =>
    harnessState.syncRealtimeVoiceModelSelection(...args),
  setRealtimeVoiceGeminiVoice: (...args: ReadonlyArray<unknown>) =>
    harnessState.setRealtimeVoiceGeminiVoice(...args),
  setVoiceConversationMicMuted: (muted: boolean) =>
    harnessState.setVoiceConversationMicMuted(muted),
  setVoiceConversationSpeakerMuted: (muted: boolean) =>
    harnessState.setVoiceConversationSpeakerMuted(muted),
  interruptVoiceConversation: () => harnessState.interruptVoiceConversation(),
}));

vi.mock("../../state/primaryEnvironment", () => ({
  get primaryEnvironmentIdAtom() {
    return (harnessState.primaryEnvironmentIdAtom ??= Atom.make<EnvironmentId | null>(
      EnvironmentId.make("env:popout-identity"),
    ));
  },
}));

vi.mock("../../state/server", () => ({
  get environmentServerConfigsAtom() {
    return (harnessState.serverConfigsAtom ??= Atom.make(harnessState.serverConfigsMap));
  },
  serverEnvironment: {
    configValueAtom: (environmentId: EnvironmentId) =>
      Atom.make(harnessState.serverConfigsMap.get(environmentId) ?? null),
    settingsValueAtom: () =>
      (harnessState.serverSettingsAtom ??= Atom.make<ServerSettings | null>(null)),
  },
}));

vi.mock("../../state/shell", () => ({
  environmentSnapshotAtom: () => (harnessState.snapshotAtom ??= Atom.make<unknown>(null)),
  useEnvironmentShellHasSnapshot: () => true,
  useEnvironmentShellStatus: () => "live",
}));

vi.mock("../../state/session", () => ({
  readPreparedConnection: () => null,
  useEnvironmentScope: () => true,
  usePreparedConnection: (environmentId: EnvironmentId | null) =>
    environmentId
      ? Option.some({
          environmentId,
          target: { _tag: "PrimaryConnectionTarget" },
          httpBaseUrl: "http://127.0.0.1",
        })
      : Option.none(),
}));

vi.mock("../../state/entities", () => ({
  useVisibleThreadShells: () => [
    {
      environmentId: ENV_ID,
      id: TASK_A_ID,
      projectId: PROJECT_MONO,
      title: "Deploy API",
      updatedAt: "2026-11-27T10:05:00.000Z",
      archivedAt: null,
      lineage: { sideChat: false },
      runtime: { status: "running" },
      latestRun: null,
      hasPendingApprovals: false,
      hasPendingUserInput: false,
      blockedOnThreadWait: false,
    },
    {
      environmentId: ENV_ID,
      id: TASK_B_ID,
      projectId: PROJECT_MONO,
      title: "Fix migration",
      updatedAt: "2026-11-27T10:04:00.000Z",
      archivedAt: null,
      lineage: { sideChat: false },
      runtime: { status: "failed" },
      latestRun: null,
      hasPendingApprovals: false,
      hasPendingUserInput: false,
      blockedOnThreadWait: false,
    },
  ],
  useThreadProjection: (ref: { readonly threadId: ThreadId } | null) => {
    useSyncExternalStore(
      (listener) => {
        harnessState.projectionListeners.add(listener);
        return () => harnessState.projectionListeners.delete(listener);
      },
      () => harnessState.getProjectionVersion(),
      () => harnessState.getProjectionVersion(),
    );
    if (!ref) return null;
    const messages = harnessState.durableMessagesByThread.get(ref.threadId) ?? [];
    const turnItems = harnessState.turnItemsByThread.get(ref.threadId) ?? [];
    return {
      projection: {
        thread: {
          id: ref.threadId,
          title: ref.threadId === SUPERBOT_THREAD_ID ? "Superbot" : "Task",
          runtimeMode: "full-access",
          interactionMode: "default",
          modelSelection:
            ref.threadId === SUPERBOT_THREAD_ID
              ? { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" }
              : { instanceId: ProviderInstanceId.make("claudeAgent"), model: "claude-sonnet-4-6" },
        },
        messages,
        turnItems,
        visibleTurnItems: turnItems.map((item) => ({ item })),
      },
    };
  },
}));

vi.mock("../../hooks/useSettings", () => ({
  useClientSettings: () => ({ voiceMicrophone: "" }),
  useEnvironmentSettings: (
    _environmentId: EnvironmentId | null,
    select: (settings: ServerSettings) => unknown,
  ) => select(harnessState.serverSettings ?? DEFAULT_SERVER_SETTINGS),
  useUpdateEnvironmentSettings: () => (patch: ServerSettingsPatch) => {
    harnessState.updatedSettingsPatches.push(patch);
    const current = harnessState.serverSettings ?? DEFAULT_SERVER_SETTINGS;
    const next: ServerSettings = {
      ...current,
      ...(patch.superbotThreadId !== undefined ? { superbotThreadId: patch.superbotThreadId } : {}),
      ...(patch.liveKitVoice !== undefined
        ? {
            liveKitVoice: {
              ...current.liveKitVoice,
              ...patch.liveKitVoice,
            },
          }
        : {}),
    };
    harnessState.serverSettings = next;
    harnessState.serverSettingsAtom = Atom.make<ServerSettings | null>(next);
    return Promise.resolve();
  },
}));

vi.mock("../../state/use-orchestration-command", () => ({
  useOrchestrationCommand: (command: unknown) => {
    return async (payload: { readonly input: Record<string, unknown> }) => {
      if (command === "create") {
        harnessState.createdThreads.push(payload.input);
      } else if (command === "updateMetadata") {
        harnessState.updatedMetadata.push(payload.input);
      } else {
        harnessState.startedTurns.push(payload.input);
      }
      return AsyncResult.success(undefined);
    };
  },
}));

vi.mock("../../state/threads", () => ({
  environmentThreadDetails: { stateAtom: () => Atom.make(null) },
  threadEnvironment: {
    create: "create",
    updateMetadata: "updateMetadata",
    startTurn: "startTurn",
  },
}));

vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: () => async () => AsyncResult.success({ id: PROJECT_MONO }),
}));

vi.mock("../../state/projects", () => ({
  projectEnvironment: {
    openScratch: "openScratch",
  },
}));

import {
  grantVoiceConversation,
  revokeVoiceConversation,
} from "../../speech/voiceConversationConsent";
import { ComposerSpeechControls } from "../chat/ComposerSpeechButton";
import { ComposerVoiceConversationButton } from "../chat/ComposerVoiceConversationButton";
import { SidebarVoiceConversation } from "../sidebar/SidebarVoiceConversation";
import { SuperbotPopoutHost } from "./SuperbotPopoutHost";
import {
  dockBackSuperbot,
  getSuperbotSurfaceSnapshot,
  popOutSuperbot,
  resetSuperbotSurfaceStoreForTests,
} from "./superbotSurfaceStore";
import { resetSuperbotTaskContextForTests, selectSuperbotTask } from "./superbotTaskContext";
import { resetProvisionedSuperbotThreadsForTests } from "./useSuperbotThread";

function scopedPopoutHostTest(): Disposable {
  const openSpy = vi.spyOn(window, "open").mockReturnValue(null);
  resetSuperbotSurfaceStoreForTests();
  resetSuperbotTaskContextForTests();
  resetProvisionedSuperbotThreadsForTests();
  revokeVoiceConversation();
  window.localStorage.removeItem(`t3:superbot-thread-id:v1:${ENV_ID}`);
  harnessState.startVoiceConversation.mockReset();
  harnessState.startVoiceConversation.mockResolvedValue(undefined);
  harnessState.stopVoiceConversation.mockReset();
  harnessState.syncRealtimeVoiceModelSelection.mockReset();
  harnessState.setRealtimeVoiceGeminiVoice.mockReset();
  harnessState.setVoiceConversationMicMuted.mockReset();
  harnessState.setVoiceConversationSpeakerMuted.mockReset();
  harnessState.interruptVoiceConversation.mockReset();
  harnessState.createdThreads = [];
  harnessState.updatedMetadata = [];
  harnessState.startedTurns = [];
  harnessState.updatedSettingsPatches = [];
  harnessState.durableMessagesByThread.clear();
  harnessState.turnItemsByThread.clear();
  harnessState.voiceSnapshot = null;
  harnessState.serverSettings = null;
  harnessState.serverSettingsAtom = Atom.make<ServerSettings | null>(null);
  harnessState.snapshotAtom = Atom.make<unknown>(null);
  harnessState.serverConfigsMap.clear();
  harnessState.primaryEnvironmentIdAtom = Atom.make<EnvironmentId | null>(ENV_ID);

  return {
    [Symbol.dispose]() {
      resetSuperbotSurfaceStoreForTests();
      resetSuperbotTaskContextForTests();
      resetProvisionedSuperbotThreadsForTests();
      revokeVoiceConversation();
      window.localStorage.removeItem(`t3:superbot-thread-id:v1:${ENV_ID}`);
      harnessState.createdThreads = [];
      harnessState.updatedMetadata = [];
      harnessState.startedTurns = [];
      harnessState.updatedSettingsPatches = [];
      harnessState.durableMessagesByThread.clear();
      harnessState.turnItemsByThread.clear();
      harnessState.serverConfigsMap.clear();
      harnessState.voiceSnapshot = null;
      openSpy.mockRestore();
    },
  };
}

describe("SuperbotPopoutHost durable Super Thread identity", () => {
  it("stays pinned to the persisted ServerSettings.superbotThreadId across popout close/reopen and live voice target changes", async () => {
    using _scope = scopedPopoutHostTest();

    const initialSettings: ServerSettings = {
      ...DEFAULT_SERVER_SETTINGS,
      superbotThreadId: SUPERBOT_THREAD_ID,
      voiceRouterThreadId: TASK_A_ID,
    };
    harnessState.serverSettings = initialSettings;
    harnessState.serverSettingsAtom = Atom.make<ServerSettings | null>(initialSettings);
    harnessState.snapshotAtom = Atom.make({
      projects: [{ id: PROJECT_MONO, title: "monorepo", workspaceRoot: "/tmp/monorepo" }],
      archivedThreads: [],
    });
    harnessState.durableMessagesByThread.set(SUPERBOT_THREAD_ID, [
      { id: "m1", role: "user", text: "Persisted Superbot question", streaming: false },
      { id: "m2", role: "assistant", text: "Persisted Superbot answer", streaming: false },
    ]);
    // Voice is currently targeting Task A (a separate task thread).
    harnessState.voiceSnapshot = {
      environmentId: ENV_ID,
      phase: "live",
      micMuted: false,
      realtimeTarget: { threadId: TASK_A_ID, title: "Deploy API" },
      transcript: [
        {
          id: "v1",
          role: "user",
          text: "Voice on Task A must not overwrite Superbot",
          final: true,
        },
      ],
    };

    popOutSuperbot();
    {
      await using screen = await render(<SuperbotPopoutHost />);
      const container = screen.container.querySelector('[data-slot="superbot-session-container"]');
      expect(container?.getAttribute("data-superbot-thread-id")).toBe(SUPERBOT_THREAD_ID);
      await expect.element(screen.getByText("Persisted Superbot answer")).toBeVisible();
      expect(screen.container.textContent).not.toContain(
        "Voice on Task A must not overwrite Superbot",
      );
    }

    // Close popout, switch live voice target to Task B, and reopen popout.
    dockBackSuperbot();
    harnessState.voiceSnapshot = {
      environmentId: ENV_ID,
      phase: "live",
      micMuted: false,
      realtimeTarget: { threadId: TASK_B_ID, title: "Fix migration" },
      transcript: [],
    };
    popOutSuperbot();

    {
      await using screen = await render(<SuperbotPopoutHost />);
      const container = screen.container.querySelector('[data-slot="superbot-session-container"]');
      expect(container?.getAttribute("data-superbot-thread-id")).toBe(SUPERBOT_THREAD_ID);
      await expect.element(screen.getByText("Persisted Superbot answer")).toBeVisible();

      // Send a message while Task B is selected -> dispatches strictly to SUPERBOT_THREAD_ID!
      selectSuperbotTask({ environmentId: ENV_ID, threadId: TASK_B_ID, title: "Fix migration" });
      const input = screen.getByRole("textbox", { name: "Send a text message to Kilne" });
      await input.fill("Where are we at?");
      await screen.getByRole("button", { name: "Send message" }).click();

      expect(harnessState.startedTurns).toHaveLength(1);
      expect(harnessState.startedTurns[0]).toEqual(
        expect.objectContaining({
          threadId: SUPERBOT_THREAD_ID,
          message: expect.objectContaining({
            text: "Where are we at?",
            context: expect.objectContaining({
              records: [
                expect.objectContaining({
                  threadId: TASK_B_ID,
                  scopeMode: "superbot-task",
                }),
              ],
            }),
          }),
        }),
      );
    }
  });

  it("provisions and persists one stable Super Thread when superbotThreadId and voiceRouterThreadId are both unset", async () => {
    using _scope = scopedPopoutHostTest();

    const initialSettings: ServerSettings = {
      ...DEFAULT_SERVER_SETTINGS,
      superbotThreadId: null,
      voiceRouterThreadId: null,
      defaultModelSelection: {
        instanceId: ProviderInstanceId.make("codex"),
        model: "gpt-5.4",
      },
    };
    harnessState.serverSettings = initialSettings;
    harnessState.serverSettingsAtom = Atom.make<ServerSettings | null>(initialSettings);
    harnessState.snapshotAtom = Atom.make({
      projects: [{ id: PROJECT_MONO, title: "monorepo", workspaceRoot: "/tmp/monorepo" }],
      archivedThreads: [],
    });
    harnessState.voiceSnapshot = {
      environmentId: ENV_ID,
      phase: "idle",
      micMuted: false,
      realtimeTarget: { threadId: TASK_A_ID, title: "Deploy API" },
      transcript: [],
    };

    popOutSuperbot();
    let provisionedId: string | null = null;
    {
      await using screen = await render(<SuperbotPopoutHost />);
      const input = screen.getByRole("textbox", { name: "Send a text message to Kilne" });
      await input.fill("Hello brand new Superbot");
      await screen.getByRole("button", { name: "Send message" }).click();

      expect(harnessState.createdThreads).toHaveLength(1);
      const created = harnessState.createdThreads[0] as {
        readonly threadId: ThreadId;
        readonly title: string;
      };
      provisionedId = created.threadId;
      expect(created.title).toBe("Superbot");
      expect(provisionedId).not.toBe(TASK_A_ID);
      expect(harnessState.updatedSettingsPatches).toEqual([{ superbotThreadId: provisionedId }]);
      expect(harnessState.startedTurns[0]).toEqual(
        expect.objectContaining({ threadId: provisionedId }),
      );
    }

    // Close and reopen popout -> resolves the exact same persisted Super Thread ID, never TASK_A_ID.
    dockBackSuperbot();
    popOutSuperbot();
    {
      await using screen = await render(<SuperbotPopoutHost />);
      const container = screen.container.querySelector('[data-slot="superbot-session-container"]');
      expect(container?.getAttribute("data-superbot-thread-id")).toBe(provisionedId);
    }
  });

  it("renders persistent Superbot conversation with preserved thread attribution, collapsible read-only Thread updates, and independent T3 harness/model selection", async () => {
    using _scope = scopedPopoutHostTest();

    const persistedSettings: ServerSettings = {
      ...DEFAULT_SERVER_SETTINGS,
      superbotThreadId: SUPERBOT_THREAD_ID,
      voiceRouterThreadId: null,
    };
    harnessState.serverSettings = persistedSettings;
    harnessState.serverSettingsAtom = Atom.make<ServerSettings | null>(persistedSettings);
    harnessState.snapshotAtom = Atom.make({
      projects: [{ id: PROJECT_MONO, title: "monorepo", workspaceRoot: "/tmp/monorepo" }],
      archivedThreads: [],
    });
    harnessState.serverConfigsMap.set(ENV_ID, {
      environment: { capabilities: {} },
      providers: [
        {
          instanceId: ProviderInstanceId.make("codex"),
          driver: "codex",
          displayName: "Codex",
          enabled: true,
          models: [{ slug: "gpt-5.4", name: "GPT-5.4" }],
        },
        {
          instanceId: ProviderInstanceId.make("claudeAgent"),
          driver: "claudeAgent",
          displayName: "Claude",
          enabled: true,
          models: [{ slug: "claude-sonnet-4-6", name: "Claude Sonnet 4.6" }],
        },
      ],
    });
    harnessState.durableMessagesByThread.set(SUPERBOT_THREAD_ID, [
      {
        id: "super-u1",
        role: "user",
        text: "Ask Deploy API to verify staging health.",
        streaming: false,
      },
      {
        id: "raw-report",
        role: "assistant",
        text: "## Verification Report\n[file](file:///Users/dev/example.ts)\nrunId: run:12345",
        streaming: false,
      },
      {
        id: "super-a1",
        role: "assistant",
        text: "I delegated the staging health check to Deploy API.",
        streaming: false,
      },
      {
        id: "message:superbot-delegation-return:thread:task-a-voice:run-1",
        role: "user",
        text: "Delegated task [completed]: Staging health is 200 OK.",
        streaming: false,
        createdBy: "agent",
        creationSource: "server",
        senderThreadId: TASK_A_ID,
        notification: { summary: 'Delegated task "Deploy API" completed' },
      },
    ]);
    harnessState.durableMessagesByThread.set(TASK_A_ID, [
      {
        id: "task-a-delegated-1",
        role: "user",
        text: "Run staging health check and return HTTP status.",
        streaming: false,
        createdBy: "agent",
        creationSource: "mcp",
      },
      {
        id: "task-a-assistant-1",
        role: "assistant",
        text: "Staging /healthz returned 200 OK across all 3 pods.",
        streaming: false,
      },
    ]);

    harnessState.voiceSnapshot = {
      environmentId: ENV_ID,
      phase: "idle",
      micMuted: false,
      realtimeTarget: null,
      transcript: [],
    };

    selectSuperbotTask({ environmentId: ENV_ID, threadId: TASK_A_ID, title: "Deploy API" });
    popOutSuperbot();

    await using screen = await render(<SuperbotPopoutHost />);

    // Persistent conversation owns Human text, Superbot reply, and attributed Deploy API return without leaking raw task messages.
    const superPane = screen.container.querySelector('[data-slot="superbot-conversation-pane"]');
    expect(superPane?.textContent).toContain("Ask Deploy API to verify staging health.");
    expect(superPane?.textContent).not.toContain("Verification Report");
    expect(superPane?.textContent).not.toContain("file:///Users/dev");
    expect(superPane?.textContent).toContain("I delegated the staging health check to Deploy API.");
    expect(superPane?.textContent).toContain("Deploy API");
    expect(superPane?.textContent).toContain("Staging health is 200 OK.");
    expect(superPane?.textContent).not.toContain(
      "Staging /healthz returned 200 OK across all 3 pods.",
    );
    const workThreadReply = superPane?.querySelector(
      `[data-speaker-kind="thread"][data-origin-thread-id="${TASK_A_ID}"]`,
    );
    expect(workThreadReply).not.toBeNull();

    // Thread updates section is collapsed by default, strictly read-only, and expands to show real selected thread output.
    const threadUpdates = screen.container.querySelector('[data-slot="superbot-thread-updates"]');
    expect(threadUpdates).not.toBeNull();
    expect(threadUpdates?.getAttribute("aria-readonly")).toBe("true");
    expect(threadUpdates?.getAttribute("data-selected-task-thread-id")).toBe(TASK_A_ID);
    expect(threadUpdates?.getAttribute("data-expanded")).toBe("false");

    const updatesToggle = screen.container.querySelector<HTMLButtonElement>(
      '[data-slot="superbot-thread-updates-toggle"]',
    );
    expect(updatesToggle).not.toBeNull();
    await userEvent.click(updatesToggle!);

    await vi.waitFor(() => {
      expect(threadUpdates?.getAttribute("data-expanded")).toBe("true");
      expect(threadUpdates?.textContent).toContain(
        "Staging /healthz returned 200 OK across all 3 pods.",
      );
    });
    expect(threadUpdates?.textContent).not.toContain("Ask Deploy API to verify staging health.");
    expect(threadUpdates?.querySelector("input, textarea, form")).toBeNull();

    // Independent T3 harness/model selector updates Super Thread's modelSelection independently of Gemini speech.
    const modelSelect = screen.getByRole("combobox", {
      name: "Kilne harness and model",
    });
    await modelSelect.selectOptions("claudeAgent::claude-sonnet-4-6");

    expect(harnessState.updatedMetadata).toEqual([
      {
        threadId: SUPERBOT_THREAD_ID,
        modelSelection: {
          instanceId: ProviderInstanceId.make("claudeAgent"),
          model: "claude-sonnet-4-6",
        },
      },
    ]);

    // Submitting a message sends strictly to Super Thread with the newly chosen T3 harness/model.
    const input = screen.getByRole("textbox", { name: "Send a text message to Kilne" });
    await input.fill("Summarize what Deploy API found.");
    await screen.getByRole("button", { name: "Send message" }).click();

    expect(harnessState.startedTurns).toHaveLength(1);
    expect(harnessState.startedTurns[0]).toEqual(
      expect.objectContaining({
        threadId: SUPERBOT_THREAD_ID,
        modelSelection: {
          instanceId: ProviderInstanceId.make("claudeAgent"),
          model: "claude-sonnet-4-6",
        },
      }),
    );
  });

  it("exercises the actual window.open + createPortal popout entrypoint across held Task A, Task B switch, synthetic voice + typed input, popout close/disconnect, Task A release, and reopen without duplicates or mirroring", async () => {
    dockBackSuperbot();
    resetSuperbotTaskContextForTests();
    window.localStorage.removeItem(`t3:superbot-thread-id:v1:${ENV_ID}`);
    harnessState.createdThreads = [];
    harnessState.updatedMetadata = [];
    harnessState.startedTurns = [];
    harnessState.updatedSettingsPatches = [];
    harnessState.durableMessagesByThread.clear();
    harnessState.serverConfigsMap.clear();
    harnessState.primaryEnvironmentIdAtom = Atom.make<EnvironmentId | null>(ENV_ID);

    const openSpy = vi.spyOn(window, "open");
    const openedPopups: Array<Window> = [];
    const relativeStylesheet = document.createElement("link");
    relativeStylesheet.rel = "stylesheet";
    relativeStylesheet.setAttribute("href", "/superbot-popout-verify.css");
    document.head.appendChild(relativeStylesheet);

    try {
      const persistedSettings: ServerSettings = {
        ...DEFAULT_SERVER_SETTINGS,
        superbotThreadId: SUPERBOT_THREAD_ID,
        voiceRouterThreadId: SUPERBOT_THREAD_ID,
      };
      harnessState.serverSettings = persistedSettings;
      harnessState.serverSettingsAtom = Atom.make<ServerSettings | null>(persistedSettings);
      // Use real OrchestrationV2ShellSnapshot project shape (`title`, not `name`).
      harnessState.snapshotAtom = Atom.make({
        projects: [{ id: PROJECT_MONO, title: "monorepo", workspaceRoot: "/tmp/monorepo" }],
        archivedThreads: [],
      });

      const syntheticVoicePrompt = "Synthetic voice: keep monitoring Deploy API while I check B.";
      const delegatedPromptA = "Run the staging smoke test and report exact status codes.";
      const taskAReply = "Staging smoke test passed: 200 OK on /healthz and /readyz.";
      const taskBSuperbotInput = "Check if Fix migration needs a follow-up after Deploy API.";

      harnessState.durableMessagesByThread.set(SUPERBOT_THREAD_ID, [
        {
          id: "super-u1",
          role: "user",
          text: "Ask Deploy API to run the staging smoke test.",
          streaming: false,
        },
        {
          id: "super-a1",
          role: "assistant",
          text: "Delegated the staging smoke test to Deploy API.",
          streaming: false,
        },
      ]);
      // Task A is held mid-run with only its explicitly authored delegated prompt.
      harnessState.durableMessagesByThread.set(TASK_A_ID, [
        {
          id: "task-a-delegated-1",
          role: "user",
          text: delegatedPromptA,
          streaming: false,
          createdBy: "agent",
          creationSource: "mcp",
        },
      ]);
      // Task B starts completely empty.
      harnessState.durableMessagesByThread.set(TASK_B_ID, []);

      // Synthetic live voice transcript targeting Superbot (no real mic or LiveKit network).
      harnessState.voiceSnapshot = {
        environmentId: ENV_ID,
        phase: "live",
        micMuted: true,
        realtimeTarget: { threadId: SUPERBOT_THREAD_ID, title: "Superbot" },
        transcript: [
          // Duplicate of persisted message must be deduplicated cleanly.
          {
            id: "voice-dup-1",
            role: "user",
            text: "Ask Deploy API to run the staging smoke test.",
            final: true,
          },
          // Unpersisted synthetic voice utterance must remain visible alongside durable history.
          {
            id: "voice-synth-1",
            role: "user",
            text: syntheticVoicePrompt,
            final: true,
          },
        ],
      };

      selectSuperbotTask({ environmentId: ENV_ID, threadId: TASK_A_ID, title: "Deploy API" });

      // Phase 1: Click the real SidebarVoiceConversation Pop out button to open the actual popout window,
      // then verify split-screen panes + Task A held + Task B switch + typed Superbot input.
      {
        await using screen = await render(
          <>
            <SidebarVoiceConversation />
            <SuperbotPopoutHost />
          </>,
        );

        await screen.getByRole("button", { name: "Pop out Voice Assistant" }).click();
        await vi.waitFor(() => {
          expect(
            screen.container.querySelector('[data-slot="superbot-docked-placeholder"]'),
          ).not.toBeNull();
          expect(openSpy).toHaveBeenCalledTimes(1);
        });

        expect(openSpy).toHaveBeenCalledWith(
          "about:blank",
          "t3-superbot-voice",
          "popup=yes,width=840,height=680,resizable=yes,scrollbars=yes",
        );
        const popup = openSpy.mock.results[0]?.value as Window | null | undefined;
        expect(popup).not.toBeNull();
        expect(popup).toBeDefined();
        openedPopups.push(popup!);

        const popoutRoot = popup!.document.getElementById("t3-superbot-popout-root");
        expect(popup!.document.title).toBe("Kilne: Voice Assistant");
        expect(popoutRoot).not.toBeNull();
        // Relative stylesheet link in opener must resolve to an absolute URL in about:blank popout.
        const clonedLinks = Array.from(
          popup!.document.head.querySelectorAll('link[rel="stylesheet"]'),
        );
        const clonedFixtureLink = clonedLinks.find((link) =>
          link.getAttribute("href")?.endsWith("/superbot-popout-verify.css"),
        );
        expect(clonedFixtureLink?.getAttribute("href")).toMatch(/^https?:\/\//);

        const activeRoot: ParentNode = popoutRoot!;

        const container = activeRoot.querySelector('[data-slot="superbot-session-container"]');
        expect(container?.getAttribute("data-superbot-thread-id")).toBe(SUPERBOT_THREAD_ID);
        expect(activeRoot.querySelector('[data-slot="superbot-approved-session"]')).not.toBeNull();
        expect(activeRoot.querySelector('[data-slot="superbot-scope-bar"]')?.textContent).toContain(
          "monorepo",
        );

        // Durable Superbot pane merges persisted history + synthetic voice without hiding either or duplicating.
        const superPane = activeRoot.querySelector('[data-slot="superbot-conversation-pane"]');
        expect(superPane?.textContent).toContain("Ask Deploy API to run the staging smoke test.");
        expect(superPane?.textContent).toContain("Delegated the staging smoke test to Deploy API.");
        expect(superPane?.textContent).toContain(syntheticVoicePrompt);
        expect(
          superPane?.textContent?.split("Ask Deploy API to run the staging smoke test.").length,
        ).toBe(2);

        // Selected Task A updates feed starts collapsed, expands cleanly, and stays strictly read-only with no composer/form.
        const taskAUpdates = activeRoot.querySelector('[data-slot="superbot-thread-updates"]');
        expect(taskAUpdates?.getAttribute("aria-readonly")).toBe("true");
        expect(taskAUpdates?.getAttribute("data-selected-task-thread-id")).toBe(TASK_A_ID);
        expect(taskAUpdates?.getAttribute("data-expanded")).toBe("false");
        activeRoot
          .querySelector<HTMLButtonElement>('[data-slot="superbot-thread-updates-toggle"]')
          ?.click();
        await vi.waitFor(() => {
          expect(taskAUpdates?.getAttribute("data-expanded")).toBe("true");
          expect(taskAUpdates?.textContent).toContain(delegatedPromptA);
        });
        expect(taskAUpdates?.textContent).not.toContain(syntheticVoicePrompt);
        expect(taskAUpdates?.querySelector("input, textarea, form")).toBeNull();

        // Switch selected task to Task B via the running-threads popover inside the popup while Task A is held.
        const runningTrigger = activeRoot.querySelector<HTMLButtonElement>(
          '[data-slot="superbot-running-threads-trigger"]',
        );
        expect(runningTrigger).not.toBeNull();
        expect(runningTrigger?.textContent).toContain("1 thread running");
        runningTrigger!.click();
        await vi.waitFor(() => {
          expect(
            activeRoot.querySelector<HTMLButtonElement>(
              `[data-slot="superbot-running-threads-popover"] button[data-thread-id="${TASK_B_ID}"]`,
            ),
          ).not.toBeNull();
        });
        activeRoot
          .querySelector<HTMLButtonElement>(
            `[data-slot="superbot-running-threads-popover"] button[data-thread-id="${TASK_B_ID}"]`,
          )!
          .click();

        await vi.waitFor(() => {
          const updatedFeed = activeRoot.querySelector('[data-slot="superbot-thread-updates"]');
          expect(updatedFeed?.getAttribute("data-selected-task-thread-id")).toBe(TASK_B_ID);
        });

        const taskBUpdates = activeRoot.querySelector('[data-slot="superbot-thread-updates"]');
        expect(taskBUpdates?.getAttribute("aria-readonly")).toBe("true");
        expect(taskBUpdates?.textContent).toContain("No updates in Fix migration yet.");
        expect(taskBUpdates?.textContent).not.toContain(syntheticVoicePrompt);
        expect(taskBUpdates?.querySelector("input, textarea, form")).toBeNull();

        // Submit typed Superbot input while Task B is selected -> dispatches strictly to SUPERBOT_THREAD_ID.
        const inputEl = activeRoot.querySelector<HTMLInputElement>(
          'input[aria-label="Send a text message to Kilne"]',
        );
        const sendBtn = activeRoot.querySelector<HTMLButtonElement>(
          'button[aria-label="Send message"]',
        );
        expect(inputEl).not.toBeNull();
        expect(sendBtn).not.toBeNull();
        const inputWin = inputEl!.ownerDocument.defaultView ?? window;
        const valueSetter = Object.getOwnPropertyDescriptor(
          inputWin.HTMLInputElement.prototype,
          "value",
        )?.set;
        valueSetter?.call(inputEl, taskBSuperbotInput);
        inputEl!.dispatchEvent(new inputWin.Event("input", { bubbles: true }));
        await vi.waitFor(() => expect(sendBtn!.disabled).toBe(false));
        sendBtn!.click();

        await vi.waitFor(() => expect(harnessState.startedTurns).toHaveLength(1));
        expect(harnessState.startedTurns[0]).toEqual(
          expect.objectContaining({
            threadId: SUPERBOT_THREAD_ID,
            message: expect.objectContaining({
              text: taskBSuperbotInput,
              context: expect.objectContaining({
                records: [
                  expect.objectContaining({
                    threadId: TASK_B_ID,
                    scopeMode: "superbot-task",
                  }),
                ],
              }),
            }),
          }),
        );

        // Close/disconnect the actual popout window cleanly.
        popup!.dispatchEvent(new Event("pagehide"));
        popup!.close();
        await vi.waitFor(() => {
          expect(popup!.closed).toBe(true);
          expect(
            screen.container.querySelector('[data-slot="superbot-docked-placeholder"]'),
          ).toBeNull();
          expect(screen.container.querySelector('[data-slot="superbot-session-container"]')).toBe(
            null,
          );
        });
      }

      // Phase 2: While popout is closed, release Task A -> Task A completes and ONE persisted completion lands in Super Thread.
      harnessState.durableMessagesByThread.set(TASK_A_ID, [
        {
          id: "task-a-delegated-1",
          role: "user",
          text: delegatedPromptA,
          streaming: false,
          createdBy: "agent",
          creationSource: "mcp",
        },
        {
          id: "task-a-assistant-1",
          role: "assistant",
          text: taskAReply,
          streaming: false,
        },
      ]);
      harnessState.durableMessagesByThread.set(SUPERBOT_THREAD_ID, [
        {
          id: "super-u1",
          role: "user",
          text: "Ask Deploy API to run the staging smoke test.",
          streaming: false,
        },
        {
          id: "super-a1",
          role: "assistant",
          text: "Delegated the staging smoke test to Deploy API.",
          streaming: false,
        },
        {
          id: "super-u2",
          role: "user",
          text: taskBSuperbotInput,
          streaming: false,
        },
        {
          id: `message:superbot-delegation-return:${TASK_A_ID}:run-a-1`,
          role: "user",
          text: `Delegated task [completed]: ${taskAReply}`,
          streaming: false,
          createdBy: "agent",
          creationSource: "server",
          senderThreadId: TASK_A_ID,
          notification: { summary: 'Delegated task "Deploy API" completed' },
        },
      ]);

      // Phase 3: Reopen the popout via the real SidebarVoiceConversation button on the same Super Thread
      // and verify exact state with zero duplicates and zero mirroring.
      {
        await using screen = await render(
          <>
            <SidebarVoiceConversation />
            <SuperbotPopoutHost />
          </>,
        );
        await screen.getByRole("button", { name: "Pop out Voice Assistant" }).click();
        await vi.waitFor(() => {
          expect(openSpy).toHaveBeenCalledTimes(2);
        });
        const reopenedPopup = openSpy.mock.results.at(-1)?.value as Window | null | undefined;
        expect(reopenedPopup).not.toBeNull();
        expect(reopenedPopup).toBeDefined();
        openedPopups.push(reopenedPopup!);
        const activeRoot: ParentNode =
          reopenedPopup!.document.getElementById("t3-superbot-popout-root")!;
        expect(activeRoot).not.toBeNull();

        const container = activeRoot.querySelector('[data-slot="superbot-session-container"]');
        expect(container?.getAttribute("data-superbot-thread-id")).toBe(SUPERBOT_THREAD_ID);

        const superPane = activeRoot.querySelector('[data-slot="superbot-conversation-pane"]');
        expect(superPane?.textContent).toContain(taskBSuperbotInput);
        expect(superPane?.textContent).toContain(syntheticVoicePrompt);
        expect(superPane?.textContent).toContain(taskAReply);
        const threadReturnItems = superPane?.querySelectorAll(
          '[data-slot="superbot-conversation-item"][data-speaker-kind="thread"]',
        );
        expect(threadReturnItems?.length).toBe(1);
        expect(threadReturnItems?.[0]?.getAttribute("data-origin-thread-id")).toBe(TASK_A_ID);
        expect(threadReturnItems?.[0]?.textContent).toContain("Deploy API");
        expect(superPane?.textContent?.split(taskAReply).length).toBe(2);

        // Task B remains completely unmirrored.
        const taskBUpdates = activeRoot.querySelector('[data-slot="superbot-thread-updates"]');
        expect(taskBUpdates?.getAttribute("data-selected-task-thread-id")).toBe(TASK_B_ID);
        activeRoot
          .querySelector<HTMLButtonElement>('[data-slot="superbot-thread-updates-toggle"]')
          ?.click();
        await vi.waitFor(() => {
          expect(taskBUpdates?.getAttribute("data-expanded")).toBe("true");
          expect(taskBUpdates?.textContent).toContain("No updates in Fix migration yet.");
        });
        expect(taskBUpdates?.textContent).not.toContain(taskBSuperbotInput);
        expect(taskBUpdates?.textContent).not.toContain(syntheticVoicePrompt);

        // Re-select Task A via the top Thread selector -> displays delegated prompt + completed Task A reply, strictly read-only with zero mirrored voice/text.
        const threadSelect = activeRoot.querySelector<HTMLSelectElement>(
          '[data-slot="superbot-thread-selector"]',
        );
        expect(threadSelect).not.toBeNull();
        const selectWin = threadSelect!.ownerDocument.defaultView ?? window;
        const selectSetter = Object.getOwnPropertyDescriptor(
          selectWin.HTMLSelectElement.prototype,
          "value",
        )?.set;
        selectSetter?.call(threadSelect, TASK_A_ID);
        threadSelect!.dispatchEvent(new selectWin.Event("change", { bubbles: true }));

        await vi.waitFor(() => {
          const updatedFeed = activeRoot.querySelector('[data-slot="superbot-thread-updates"]');
          expect(updatedFeed?.getAttribute("data-selected-task-thread-id")).toBe(TASK_A_ID);
          expect(updatedFeed?.textContent).toContain(taskAReply);
        });

        const taskAUpdates = activeRoot.querySelector('[data-slot="superbot-thread-updates"]');
        expect(taskAUpdates?.getAttribute("aria-readonly")).toBe("true");
        expect(taskAUpdates?.textContent).toContain(delegatedPromptA);
        expect(taskAUpdates?.textContent).toContain(taskAReply);
        expect(taskAUpdates?.textContent).not.toContain(syntheticVoicePrompt);
        expect(taskAUpdates?.textContent).not.toContain(taskBSuperbotInput);
        expect(taskAUpdates?.querySelector("input, textarea, form")).toBeNull();
      }
    } finally {
      relativeStylesheet.remove();
      for (const popup of openedPopups) {
        if (!popup.closed) {
          popup.close();
        }
      }
      dockBackSuperbot();
      resetSuperbotTaskContextForTests();
      window.localStorage.removeItem(`t3:superbot-thread-id:v1:${ENV_ID}`);
      openSpy.mockRestore();
    }
  });

  it("End Talk ends audio only while keeping Superbot conversation open and restarting Talk cleanly", async () => {
    using _scope = scopedPopoutHostTest();
    grantVoiceConversation(ENV_ID);

    const settings: ServerSettings = {
      ...DEFAULT_SERVER_SETTINGS,
      superbotThreadId: SUPERBOT_THREAD_ID,
    };
    harnessState.serverSettings = settings;
    harnessState.serverSettingsAtom = Atom.make<ServerSettings | null>(settings);
    harnessState.snapshotAtom = Atom.make({
      projects: [{ id: PROJECT_MONO, title: "monorepo", workspaceRoot: "/tmp/monorepo" }],
      archivedThreads: [],
    });
    harnessState.durableMessagesByThread.set(SUPERBOT_THREAD_ID, [
      { id: "m-keep-1", role: "user", text: "Keep this history after End Talk.", streaming: false },
      {
        id: "m-keep-2",
        role: "assistant",
        text: "History remains open and editable.",
        streaming: false,
      },
    ]);
    harnessState.serverConfigsMap.set(ENV_ID, {
      environment: {
        capabilities: {
          voiceConversation: true,
          voiceRealtime: true,
          voiceNamedTalk: true,
        },
      },
      providers: [],
    });
    harnessState.voiceSnapshot = {
      environmentId: ENV_ID,
      phase: "live",
      micMuted: false,
      realtimeTarget: { threadId: SUPERBOT_THREAD_ID, title: "Superbot" },
      transcript: [],
    };

    popOutSuperbot();
    await using screen = await render(<SuperbotPopoutHost key="live" />);

    // Click End Talk icon-only button.
    const endButton = screen.getByRole("button", { name: "End Talk" });
    await expect.element(endButton).toHaveTextContent("");
    await endButton.click();
    expect(harnessState.stopVoiceConversation).toHaveBeenCalledOnce();

    // Simulate ended/null snapshot -> "Ready" status, persistent conversation still visible, and Start Talk button.
    harnessState.voiceSnapshot = null;
    await screen.rerender(<SuperbotPopoutHost key="after-stop" />);
    await expect.element(screen.getByText("Ready")).toBeVisible();
    await expect.element(screen.getByText("Keep this history after End Talk.")).toBeVisible();
    await expect.element(screen.getByText("History remains open and editable.")).toBeVisible();

    const talkButton = screen.getByRole("button", { name: "Start Talk" });
    await expect.element(talkButton).toHaveTextContent("");
    await expect.element(talkButton).not.toHaveAttribute("title");
    const dockBackButton = screen.getByRole("button", { name: "Dock back into Kilne" });
    await expect.element(dockBackButton).toHaveTextContent("");
    await expect.element(dockBackButton).not.toHaveAttribute("title");

    await talkButton.click();
    expect(harnessState.startVoiceConversation).toHaveBeenCalledOnce();
    expect(harnessState.startVoiceConversation).toHaveBeenLastCalledWith(
      expect.objectContaining({
        environmentId: ENV_ID,
        realtimeThreadId: SUPERBOT_THREAD_ID,
        requireNamedAgent: true,
      }),
    );

    // Clicking Open Superbot again with autoStartTalk automatically resumes listening once.
    popOutSuperbot({ autoStartTalk: true });
    await vi.waitFor(() => {
      expect(harnessState.startVoiceConversation).toHaveBeenCalledTimes(2);
    });
  });

  it("hides realtime transcript while docked, shows lossless deduped transcript on undock, auto-scrolls conversation to latest, hides scrollbar tracks, and avoids layout overlaps", async () => {
    using _scope = scopedPopoutHostTest();

    const settings: ServerSettings = {
      ...DEFAULT_SERVER_SETTINGS,
      superbotThreadId: SUPERBOT_THREAD_ID,
    };
    harnessState.serverSettings = settings;
    harnessState.serverSettingsAtom = Atom.make<ServerSettings | null>(settings);
    harnessState.snapshotAtom = Atom.make({
      projects: [{ id: PROJECT_MONO, title: "monorepo", workspaceRoot: "/tmp/monorepo" }],
      archivedThreads: [],
    });

    // Populate long history in BOTH Superbot and Task A so both scroll regions overflow vertically.
    const superHistory = Array.from({ length: 18 }, (_, index) => ({
      id: `super-msg-${index}`,
      role: (index % 2 === 0 ? "user" : "assistant") as "user" | "assistant",
      text:
        index === 16
          ? "[voice] Status check on staging deploy"
          : `Superbot history line ${index} with enough text to ensure vertical scrolling inside the pane.`,
      streaming: false,
    }));
    const taskHistory = Array.from({ length: 18 }, (_, index) => ({
      id: `task-msg-${index}`,
      role: (index % 2 === 0 ? "user" : "assistant") as "user" | "assistant",
      text: `Task A history line ${index} with actual task activity and detailed output for scrolling.`,
      streaming: false,
    }));
    harnessState.durableMessagesByThread.set(SUPERBOT_THREAD_ID, superHistory);
    harnessState.durableMessagesByThread.set(TASK_A_ID, taskHistory);

    harnessState.voiceSnapshot = {
      environmentId: ENV_ID,
      phase: "live",
      micMuted: false,
      heard: "Still speaking live",
      heardFinal: false,
      realtimeTarget: { threadId: SUPERBOT_THREAD_ID, title: "Superbot" },
      transcript: [
        // Duplicates persisted "[voice] Status check on staging deploy" -> must dedupe cleanly.
        {
          id: "live-u1",
          role: "user",
          text: "Status check on staging deploy",
          final: true,
        },
        // Unpersisted assistant reply -> must appear live without loss on undock.
        {
          id: "live-a1",
          role: "assistant",
          text: "I am checking the staging deploy now.",
          final: false,
        },
      ],
    };

    selectSuperbotTask({
      environmentId: ENV_ID,
      threadId: TASK_A_ID,
      title: "Deploy API",
    });

    await using screen = await render(
      <>
        <SidebarVoiceConversation />
        <SuperbotPopoutHost />
      </>,
    );

    // 1. While docked in sidebar, realtime transcript is hidden.
    const docked = screen.container.querySelector('[data-slot="voice-agent-dock"]');
    expect(docked).not.toBeNull();
    expect(docked?.textContent).not.toContain("Status check on staging deploy");
    expect(docked?.textContent).not.toContain("I am checking the staging deploy now.");

    // 2. Undock / pop out: live transcript renders in conversation pane with zero loss & zero duplicates.
    await screen.getByRole("button", { name: "Pop out Voice Assistant" }).click();

    await vi.waitFor(() => {
      expect(
        screen.container.querySelector('[data-slot="superbot-approved-session"]'),
      ).not.toBeNull();
      expect(
        screen.container
          .querySelector('[data-slot="superbot-thread-updates"]')
          ?.getAttribute("data-selected-task-thread-id"),
      ).toBe(TASK_A_ID);
    });

    const conversationPane = screen.container.querySelector<HTMLElement>(
      '[data-slot="superbot-conversation-pane"]',
    );
    const updatesSection = screen.container.querySelector<HTMLElement>(
      '[data-slot="superbot-thread-updates"]',
    );
    expect(conversationPane).not.toBeNull();
    expect(updatesSection).not.toBeNull();

    // Persisted "[voice] " entry is shown ONCE (no duplicate with live transcript entry),
    // unpersisted live assistant reply & provisional heard text both appear without loss.
    expect(conversationPane!.textContent?.split("Status check on staging deploy").length).toBe(2);
    expect(conversationPane!.textContent).not.toContain("[voice] ");
    expect(conversationPane!.textContent).toContain("I am checking the staging deploy now.");
    expect(conversationPane!.textContent).toContain("Still speaking live");

    // Expand Thread updates -> shows ONLY actual task activity (no mirrored Superbot voice transcript).
    await userEvent.click(
      screen.container.querySelector<HTMLButtonElement>(
        '[data-slot="superbot-thread-updates-toggle"]',
      )!,
    );
    await vi.waitFor(() => {
      expect(updatesSection!.getAttribute("data-expanded")).toBe("true");
    });
    const updatesScroll = screen.container.querySelector<HTMLElement>(
      '[data-slot="superbot-thread-updates-body"]',
    );
    expect(updatesScroll).not.toBeNull();
    expect(updatesSection!.textContent).toContain("Task A history line 17");
    expect(updatesSection!.textContent).not.toContain("Status check on staging deploy");
    expect(updatesSection!.textContent).not.toContain("Still speaking live");

    // 3. Conversation auto-scrolls to latest and hides scrollbar tracks.
    await vi.waitFor(() => {
      expect(conversationPane!.scrollHeight).toBeGreaterThan(conversationPane!.clientHeight);
      expect(conversationPane!.scrollTop).toBeGreaterThan(0);
      expect(conversationPane!.scrollTop + conversationPane!.clientHeight).toBeGreaterThanOrEqual(
        conversationPane!.scrollHeight - 4,
      );
    });
    expect(window.getComputedStyle(conversationPane!).scrollbarWidth).toBe("none");
    expect(window.getComputedStyle(updatesScroll!).scrollbarWidth).toBe("none");

    // 4. Zero visible vertical overlaps across header, scope bar, presence stage, conversation, composer, and audio bar.
    const session = screen.container.querySelector<HTMLElement>(
      '[data-slot="superbot-approved-session"]',
    )!;
    const header = session.querySelector<HTMLElement>('[data-slot="superbot-approved-header"]')!;
    const scopeBar = session.querySelector<HTMLElement>('[data-slot="superbot-scope-bar"]')!;
    const presence = session.querySelector<HTMLElement>('[data-slot="superbot-presence-stage"]')!;
    const form = session.querySelector<HTMLElement>('[data-slot="superbot-composer-bar"]')!;
    const audioBar = session.querySelector<HTMLElement>('[data-slot="superbot-audio-bar"]')!;

    const headerRect = header.getBoundingClientRect();
    const scopeRect = scopeBar.getBoundingClientRect();
    const presenceRect = presence.getBoundingClientRect();
    const conversationRect = conversationPane!.getBoundingClientRect();
    const formRect = form.getBoundingClientRect();
    const audioRect = audioBar.getBoundingClientRect();

    expect(headerRect.bottom).toBeLessThanOrEqual(scopeRect.top + 1);
    expect(scopeRect.bottom).toBeLessThanOrEqual(presenceRect.top + 1);
    expect(presenceRect.bottom).toBeLessThanOrEqual(conversationRect.top + 1);
    expect(conversationRect.bottom).toBeLessThanOrEqual(formRect.top + 1);
    expect(formRect.bottom).toBeLessThanOrEqual(audioRect.top + 1);
  });

  it("from a regular task, one-tap Talk immediately opens Superbot, and End Talk -> Start Talk in the same UI binds both attempts to the same durable Super Thread", async () => {
    using _scope = scopedPopoutHostTest();
    grantVoiceConversation(ENV_ID);

    const settings: ServerSettings = {
      ...DEFAULT_SERVER_SETTINGS,
      superbotThreadId: SUPERBOT_THREAD_ID,
    };
    harnessState.serverSettings = settings;
    harnessState.serverSettingsAtom = Atom.make<ServerSettings | null>(settings);
    harnessState.snapshotAtom = Atom.make({
      projects: [{ id: PROJECT_MONO, title: "monorepo", workspaceRoot: "/tmp/monorepo" }],
      archivedThreads: [],
    });
    harnessState.serverConfigsMap.set(ENV_ID, {
      environment: {
        capabilities: {
          voiceConversation: true,
          voiceRealtime: true,
          voiceNamedTalk: true,
        },
      },
      providers: [],
    });

    const ui = (phaseKey: string) => (
      <div key={phaseKey}>
        <ComposerVoiceConversationButton environmentId={ENV_ID} threadId={TASK_A_ID} />
        <SidebarVoiceConversation />
        <SuperbotPopoutHost />
      </div>
    );

    await using screen = await render(ui("initial"));

    // 1. From regular task TASK_A_ID, one tap on Talk starts Talk bound to durable
    //    SUPERBOT_THREAD_ID AND immediately opens the full-size Superbot orb view without
    //    any secondary "Pop out Voice Assistant" tap.
    await screen.getByRole("button", { name: "Talk" }).click();
    expect(harnessState.startVoiceConversation).toHaveBeenCalledTimes(1);
    expect(harnessState.startVoiceConversation).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        environmentId: ENV_ID,
        realtimeThreadId: SUPERBOT_THREAD_ID,
        requireNamedAgent: true,
      }),
    );
    expect(getSuperbotSurfaceSnapshot().surface).toBe("popout");
    await vi.waitFor(() => {
      expect(
        screen.container.querySelector('[data-slot="superbot-approved-session"]'),
      ).not.toBeNull();
    });
    expect(screen.getByRole("button", { name: "Pop out Voice Assistant" }).query()).toBeNull();

    // 2. Simulate attempt #1 live on durable Super Thread inside the already-open Superbot view.
    harnessState.voiceSnapshot = {
      environmentId: ENV_ID,
      phase: "live",
      micMuted: false,
      realtimeTarget: { threadId: SUPERBOT_THREAD_ID, title: "Superbot" },
      transcript: [],
    };
    await screen.rerender(ui("attempt-1-live"));
    await vi.waitFor(() => {
      expect(
        screen.container.querySelector('[data-slot="superbot-approved-session"]'),
      ).not.toBeNull();
    });

    // 3. Click End Talk inside the popout window.
    await screen.getByRole("button", { name: "End Talk" }).click();
    expect(harnessState.stopVoiceConversation).toHaveBeenCalledTimes(1);

    // 4. Simulate attempt #1 ended, then click Start Talk again inside the same popout UI without restarting.
    harnessState.voiceSnapshot = null;
    await screen.rerender(ui("after-stop"));
    const sessionEl = screen.container.querySelector<HTMLElement>(
      '[data-slot="superbot-approved-session"]',
    );
    expect(sessionEl).not.toBeNull();
    const popoutTalkButton = sessionEl!.querySelector<HTMLButtonElement>(
      'button[aria-label="Start Talk"]',
    );
    expect(popoutTalkButton).not.toBeNull();
    popoutTalkButton!.click();

    expect(harnessState.startVoiceConversation).toHaveBeenCalledTimes(2);
    expect(harnessState.startVoiceConversation).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        environmentId: ENV_ID,
        realtimeThreadId: SUPERBOT_THREAD_ID,
        requireNamedAgent: true,
      }),
    );
  });

  it("renders Dock back, Start Talk, Appearance, and Send as icon-only controls with semantic aria-labels, no native title=, and intact keyboard activation", async () => {
    using _scope = scopedPopoutHostTest();
    grantVoiceConversation(ENV_ID);

    const settings: ServerSettings = {
      ...DEFAULT_SERVER_SETTINGS,
      superbotThreadId: SUPERBOT_THREAD_ID,
    };
    harnessState.serverSettings = settings;
    harnessState.serverSettingsAtom = Atom.make<ServerSettings | null>(settings);
    harnessState.snapshotAtom = Atom.make({
      projects: [{ id: PROJECT_MONO, title: "monorepo", workspaceRoot: "/tmp/monorepo" }],
      archivedThreads: [],
    });
    harnessState.serverConfigsMap.set(ENV_ID, {
      environment: {
        capabilities: {
          voiceConversation: true,
          voiceRealtime: true,
          voiceNamedTalk: true,
        },
      },
      providers: [],
    });
    harnessState.voiceSnapshot = null;

    popOutSuperbot();

    await using screen = await render(<SuperbotPopoutHost />);
    await vi.waitFor(() => {
      expect(
        screen.container.querySelector('[data-slot="superbot-approved-session"]'),
      ).not.toBeNull();
    });

    const dockBackButton = screen.container.querySelector<HTMLButtonElement>(
      'button[aria-label="Dock back into Kilne"]',
    );
    const talkButton = screen.container.querySelector<HTMLButtonElement>(
      'button[aria-label="Start Talk"]',
    );
    const appearanceButton = screen.container.querySelector<HTMLButtonElement>(
      'button[aria-label="Appearance"]',
    );
    const sendButton = screen.container.querySelector<HTMLButtonElement>(
      'button[aria-label="Send message"]',
    );

    expect(dockBackButton).not.toBeNull();
    expect(talkButton).not.toBeNull();
    expect(appearanceButton).not.toBeNull();
    expect(sendButton).not.toBeNull();

    // Visually icon-only: no visible text labels and no native title= attributes.
    for (const button of [dockBackButton!, talkButton!, appearanceButton!, sendButton!]) {
      expect(button.textContent?.trim()).toBe("");
      expect(button.getAttribute("title")).toBeNull();
    }

    // Keyboard activation on Start Talk triggers voice start cleanly.
    talkButton!.focus();
    await userEvent.keyboard("{Enter}");
    expect(harnessState.startVoiceConversation).toHaveBeenCalledTimes(1);

    // Keyboard activation on Dock back returns cleanly to docked surface.
    dockBackButton!.focus();
    await userEvent.keyboard("{Enter}");
    await vi.waitFor(() => {
      expect(getSuperbotSurfaceSnapshot().surface).toBe("docked");
    });
  });

  it("renders the Gemini Live Voice dropdown in the top bar, switches voice live, and persists liveKitVoice.geminiVoice", async () => {
    using _cleanup = scopedPopoutHostTest();

    const settings: ServerSettings = {
      ...DEFAULT_SERVER_SETTINGS,
      superbotThreadId: SUPERBOT_THREAD_ID,
      liveKitVoice: {
        ...DEFAULT_SERVER_SETTINGS.liveKitVoice,
        geminiVoice: "Puck",
      },
    };
    harnessState.serverSettings = settings;
    harnessState.serverSettingsAtom = Atom.make<ServerSettings | null>(settings);
    harnessState.snapshotAtom = Atom.make({
      projects: [{ id: PROJECT_MONO, title: "monorepo", workspaceRoot: "/tmp/monorepo" }],
      archivedThreads: [],
    });
    harnessState.serverConfigsMap.set(ENV_ID, {
      environment: {
        capabilities: {
          voiceConversation: true,
          voiceRealtime: true,
          voiceNamedTalk: true,
        },
      },
      providers: [
        {
          instanceId: ProviderInstanceId.make("codex"),
          driver: "codex",
          displayName: "Codex",
          enabled: true,
          models: [{ slug: "gpt-5.4", name: "GPT-5.4" }],
        },
      ],
    });
    harnessState.voiceSnapshot = {
      environmentId: ENV_ID,
      phase: "live",
      micMuted: false,
      realtimeTarget: { threadId: SUPERBOT_THREAD_ID, title: "Superbot" },
      transcript: [],
    };

    popOutSuperbot();

    await using screen = await render(<SuperbotPopoutHost />);
    await vi.waitFor(() => {
      expect(
        screen.container.querySelector('[data-slot="superbot-model-selector"]'),
      ).not.toBeNull();
      expect(
        screen.container.querySelector('[data-slot="superbot-thread-selector"]'),
      ).not.toBeNull();
      expect(
        screen.container.querySelector('[data-slot="superbot-voice-selector"]'),
      ).not.toBeNull();
    });

    const threadSelect = screen.container.querySelector<HTMLSelectElement>(
      '[data-slot="superbot-thread-selector"]',
    )!;
    const voiceSelect = screen.container.querySelector<HTMLSelectElement>(
      '[data-slot="superbot-voice-selector"]',
    )!;
    expect(threadSelect.closest("label")?.nextElementSibling).toBe(voiceSelect.closest("label"));
    expect(voiceSelect.value).toBe("Puck");
    expect(voiceSelect.options.length).toBe(31); // Default (Puck) + 30 official voices

    await userEvent.selectOptions(voiceSelect, "Aoede");

    expect(voiceSelect.value).toBe("Aoede");
    expect(harnessState.setRealtimeVoiceGeminiVoice).toHaveBeenCalledWith("Aoede");
    expect(harnessState.updatedSettingsPatches).toContainEqual({
      liveKitVoice: { geminiVoice: "Aoede" },
    });
  });

  it("one-tap composer entry opens the desktop popout window synchronously with 01 Open glyph, leaves dictation untouched, shows connecting and error inside the orb view, and focuses without duplicates", async () => {
    using _scope = scopedPopoutHostTest();
    grantVoiceConversation(ENV_ID);

    const createFakePopup = () => {
      const popupDoc = document.implementation.createHTMLDocument("T3 Superbot");
      let closed = false;
      const listeners = new Map<string, Set<EventListener>>();
      const focus = vi.fn();
      const close = vi.fn(() => {
        closed = true;
      });
      const fakeWindow = {
        document: popupDoc,
        get closed() {
          return closed;
        },
        focus,
        close,
        addEventListener: (type: string, listener: EventListener) => {
          const set = listeners.get(type) ?? new Set<EventListener>();
          set.add(listener);
          listeners.set(type, set);
        },
        removeEventListener: (type: string, listener: EventListener) => {
          listeners.get(type)?.delete(listener);
        },
      } as unknown as Window;
      return { fakeWindow, popupDoc, focus, close };
    };

    const popups: Array<ReturnType<typeof createFakePopup>> = [];
    const openSpy = vi.mocked(window.open).mockImplementation(() => {
      const next = createFakePopup();
      popups.push(next);
      return next.fakeWindow;
    });

    const settings: ServerSettings = {
      ...DEFAULT_SERVER_SETTINGS,
      superbotThreadId: SUPERBOT_THREAD_ID,
    };
    harnessState.serverSettings = settings;
    harnessState.serverSettingsAtom = Atom.make<ServerSettings | null>(settings);
    harnessState.snapshotAtom = Atom.make({
      projects: [{ id: PROJECT_MONO, title: "monorepo", workspaceRoot: "/tmp/monorepo" }],
      archivedThreads: [],
    });
    harnessState.serverConfigsMap.set(ENV_ID, {
      environment: {
        capabilities: {
          voiceConversation: true,
          voiceRealtime: true,
          voiceNamedTalk: true,
        },
      },
      providers: [],
    });

    const dictationStart = vi.fn();
    await using screen = await render(
      <div>
        <ComposerSpeechControls
          floatingStatus
          onCancel={vi.fn()}
          onSkipPostProcessing={vi.fn()}
          state={{ phase: "idle", error: null, errorAction: null }}
          onStart={dictationStart}
          onStop={vi.fn()}
        />
        <ComposerVoiceConversationButton environmentId={ENV_ID} />
        <SidebarVoiceConversation />
        <SuperbotPopoutHost />
      </div>,
    );

    // Dictation remains untouched beside the new 01 Open Superbot entry glyph.
    const dictationButton = screen.getByRole("button", { name: "Start voice input" });
    await expect.element(dictationButton).toBeVisible();
    const talkButton = screen.getByRole("button", { name: "Talk" });
    expect(screen.container.querySelector('[data-glyph="superbot-01-open"]')).not.toBeNull();
    expect(screen.container.querySelector(".lucide-audio-lines")).toBeNull();
    expect(screen.getByRole("button", { name: "Pop out Voice Assistant" }).query()).toBeNull();

    // 1. One tap synchronously starts Talk AND opens the allowlisted desktop popout window.
    harnessState.startVoiceConversation.mockImplementation(async () => {
      harnessState.voiceSnapshot = {
        environmentId: ENV_ID,
        phase: "connecting",
        micMuted: false,
        realtimeTarget: { threadId: SUPERBOT_THREAD_ID, title: "Superbot" },
        transcript: [],
      };
      harnessState.notifyVoice();
    });

    await userEvent.click(talkButton);

    expect(harnessState.startVoiceConversation).toHaveBeenCalledTimes(1);
    expect(openSpy).toHaveBeenCalledTimes(1);
    expect(openSpy).toHaveBeenCalledWith(
      "about:blank",
      "t3-superbot-voice",
      expect.stringContaining("popup=yes"),
    );
    expect(getSuperbotSurfaceSnapshot().surface).toBe("popout");
    expect(popups).toHaveLength(1);

    // 2. Connecting state renders directly inside the full-size Superbot orb view (no extra dialog)
    //    and the sidebar placeholder reports truthful "Connecting…" status.
    const popupDoc1 = popups[0]!.popupDoc;
    await vi.waitFor(() => {
      expect(popupDoc1.querySelector('[data-slot="superbot-approved-session"]')).not.toBeNull();
      expect(popupDoc1.body.textContent).toContain("Connecting…");
    });
    expect(popupDoc1.querySelector('button[aria-label="Cancel connection"]')).not.toBeNull();
    expect(
      screen.container.querySelector('[data-slot="superbot-docked-placeholder"]')?.textContent,
    ).toContain("Connecting…");
    expect(
      screen.container.querySelector('[data-slot="superbot-docked-placeholder"]')?.textContent,
    ).not.toContain("Mic live");

    // 3. Re-tapping while connecting focuses the existing popup without duplicate windows/sessions.
    const focusBeforeRetap = popups[0]!.focus.mock.calls.length;
    await userEvent.click(screen.getByLabelText("Open Kilne"));
    expect(openSpy).toHaveBeenCalledTimes(1);
    expect(harnessState.startVoiceConversation).toHaveBeenCalledTimes(1);
    expect(harnessState.stopVoiceConversation).not.toHaveBeenCalled();
    expect(popups[0]!.focus.mock.calls.length).toBeGreaterThan(focusBeforeRetap);

    // 4. Mic/startup error renders inline inside the same full-size Superbot orb view with Retry Talk.
    harnessState.voiceSnapshot = {
      environmentId: ENV_ID,
      phase: "failed",
      micMuted: false,
      realtimeTarget: { threadId: SUPERBOT_THREAD_ID, title: "Superbot" },
      transcript: [],
      error: { message: "Microphone permission denied." },
    };
    harnessState.notifyVoice();
    await vi.waitFor(() => {
      expect(popupDoc1.querySelector('[role="alert"]')?.textContent).toContain(
        "Microphone permission denied.",
      );
    });
    const retryButton = popupDoc1.querySelector<HTMLButtonElement>(
      'button[aria-label="Retry Talk"]',
    );
    expect(retryButton).not.toBeNull();
    expect(
      screen.container.querySelector('[data-slot="superbot-docked-placeholder"]')?.textContent,
    ).toContain("Needs attention");

    // Retrying from inside the orb view restarts Talk without spawning a duplicate window.
    retryButton!.click();
    expect(harnessState.startVoiceConversation).toHaveBeenCalledTimes(2);
    expect(openSpy).toHaveBeenCalledTimes(1);

    // 5. Transition to live, dock back without stopping, then one-tap composer button to rejoin.
    harnessState.voiceSnapshot = {
      environmentId: ENV_ID,
      phase: "live",
      micMuted: false,
      realtimeTarget: { threadId: SUPERBOT_THREAD_ID, title: "Superbot" },
      transcript: [],
    };
    harnessState.notifyVoice();
    await vi.waitFor(() => {
      expect(popupDoc1.querySelector('button[aria-label="End Talk"]')).not.toBeNull();
    });
    const dockBackBtn = popupDoc1.querySelector<HTMLButtonElement>(
      'button[aria-label="Dock back into Kilne"]',
    );
    expect(dockBackBtn).not.toBeNull();
    dockBackBtn!.click();
    await vi.waitFor(() => {
      expect(getSuperbotSurfaceSnapshot().surface).toBe("docked");
    });
    expect(harnessState.stopVoiceConversation).not.toHaveBeenCalled();

    await userEvent.click(screen.getByLabelText("Open Kilne"));
    expect(getSuperbotSurfaceSnapshot().surface).toBe("popout");
    expect(openSpy).toHaveBeenCalledTimes(2);
    expect(harnessState.startVoiceConversation).toHaveBeenCalledTimes(2);
    expect(harnessState.stopVoiceConversation).not.toHaveBeenCalled();
    expect(dictationStart).not.toHaveBeenCalled();
  });

  it("one-tap composer entry opens the fallback Superbot orb view with a single window.open attempt when popups are blocked", async () => {
    using _scope = scopedPopoutHostTest();
    grantVoiceConversation(ENV_ID);
    const openSpy = vi.mocked(window.open).mockReturnValue(null);

    const settings: ServerSettings = {
      ...DEFAULT_SERVER_SETTINGS,
      superbotThreadId: SUPERBOT_THREAD_ID,
    };
    harnessState.serverSettings = settings;
    harnessState.serverSettingsAtom = Atom.make<ServerSettings | null>(settings);
    harnessState.snapshotAtom = Atom.make({
      projects: [{ id: PROJECT_MONO, title: "monorepo", workspaceRoot: "/tmp/monorepo" }],
      archivedThreads: [],
    });
    harnessState.serverConfigsMap.set(ENV_ID, {
      environment: {
        capabilities: {
          voiceConversation: true,
          voiceRealtime: true,
          voiceNamedTalk: true,
        },
      },
      providers: [],
    });

    harnessState.startVoiceConversation.mockImplementation(async () => {
      harnessState.voiceSnapshot = {
        environmentId: ENV_ID,
        phase: "connecting",
        micMuted: false,
        realtimeTarget: { threadId: SUPERBOT_THREAD_ID, title: "Superbot" },
        transcript: [],
      };
      harnessState.notifyVoice();
    });

    await using screen = await render(
      <div>
        <ComposerVoiceConversationButton environmentId={ENV_ID} />
        <SuperbotPopoutHost />
      </div>,
    );
    await userEvent.click(screen.getByRole("button", { name: "Talk" }));

    await vi.waitFor(() => {
      expect(
        screen.container.querySelector('[data-slot="superbot-popout-fallback"]'),
      ).not.toBeNull();
      expect(
        screen.container.querySelector('[data-slot="superbot-approved-session"]'),
      ).not.toBeNull();
      expect(screen.container.textContent).toContain("Connecting…");
    });
    expect(openSpy).toHaveBeenCalledTimes(1);
    expect(getSuperbotSurfaceSnapshot().popupBlocked).toBe(true);

    // Re-tap focuses fallback without calling window.open again or duplicating Talk.
    await userEvent.click(screen.getByRole("button", { name: "Open Kilne" }));
    expect(openSpy).toHaveBeenCalledTimes(1);
    expect(harnessState.startVoiceConversation).toHaveBeenCalledTimes(1);
    expect(harnessState.stopVoiceConversation).not.toHaveBeenCalled();
  });

  it("supports live Orb/Mascot appearance switching, tiles-only Thread updates Pause/Resume with expandable real tool details, independent Speaker/Mic mutes, Interrupt barge-in, and mixed attachments on the Superbot conversation", async () => {
    using _scope = scopedPopoutHostTest();
    grantVoiceConversation(ENV_ID);

    const settings: ServerSettings = {
      ...DEFAULT_SERVER_SETTINGS,
      superbotThreadId: SUPERBOT_THREAD_ID,
    };
    harnessState.serverSettings = settings;
    harnessState.serverSettingsAtom = Atom.make<ServerSettings | null>(settings);
    harnessState.snapshotAtom = Atom.make({
      projects: [{ id: PROJECT_MONO, title: "monorepo", workspaceRoot: "/tmp/monorepo" }],
      archivedThreads: [],
    });
    harnessState.serverConfigsMap.set(ENV_ID, {
      environment: {
        capabilities: {
          voiceConversation: true,
          voiceRealtime: true,
          voiceNamedTalk: true,
        },
      },
      providers: [],
    });
    harnessState.durableMessagesByThread.set(SUPERBOT_THREAD_ID, [
      { id: "m1", role: "user", text: "Deploy the staging build.", streaming: false },
      { id: "m2", role: "assistant", text: "Running the staging checks now.", streaming: false },
    ]);
    harnessState.turnItemsByThread.set(TASK_A_ID, [
      {
        id: "cmd-1",
        type: "command_execution",
        runId: "run-1",
        input: "pnpm test:smoke --filter api",
        exitCode: 0,
        createdAt: "2026-11-30T18:59:00.000Z",
        completedAt: "2026-11-30T18:59:10.000Z",
      },
      {
        id: "file-1",
        type: "file_change",
        runId: "run-1",
        fileName: "apps/api/health.ts",
        additions: 12,
        deletions: 3,
        createdAt: "2026-11-30T18:59:12.000Z",
        completedAt: "2026-11-30T18:59:14.000Z",
      },
    ]);
    harnessState.voiceSnapshot = {
      environmentId: ENV_ID,
      phase: "live",
      micMuted: false,
      speakerMuted: false,
      speaking: { text: "All checks are green." },
      realtimeTarget: { threadId: SUPERBOT_THREAD_ID, title: "Superbot" },
      transcript: [],
    };

    selectSuperbotTask({ environmentId: ENV_ID, threadId: TASK_A_ID, title: "Deploy API" });
    popOutSuperbot();

    harnessState.serverConfigsMap.set(ENV_ID, {
      environment: { capabilities: { fileAttachments: { maxUploadBytes: 1024 * 1024 } } },
      providers: [],
    });
    await using screen = await render(<SuperbotPopoutHost />);

    // 1. Default appearance is Orb; switching to Mascot and back via quiet Appearance gear never restarts or stops Talk.
    const stage = screen.container.querySelector<HTMLElement>(
      '[data-slot="superbot-presence-stage"]',
    )!;
    expect(stage.getAttribute("data-appearance")).toBe("orb");
    expect(screen.container.querySelector('[data-slot="superbot-orb-button"]')).not.toBeNull();
    const initialStageHeight = stage.getBoundingClientRect().height;

    const appearanceButton = screen.container.querySelector<HTMLButtonElement>(
      '[data-slot="superbot-appearance-trigger"]',
    )!;
    const focused = () => appearanceButton.ownerDocument.activeElement;
    appearanceButton.focus();
    await userEvent.keyboard("{ArrowDown}");
    const orbOption = screen.container.querySelector<HTMLButtonElement>(
      '[data-appearance-option="orb"]',
    )!;
    const mascotOption = screen.container.querySelector<HTMLButtonElement>(
      '[data-appearance-option="mascot"]',
    )!;
    await vi.waitFor(() => expect(focused()).toBe(orbOption));
    await userEvent.keyboard("{ArrowDown}");
    expect(focused()).toBe(mascotOption);
    await userEvent.keyboard("{Enter}");
    expect(focused()).toBe(appearanceButton);
    await vi.waitFor(() => {
      expect(stage.getAttribute("data-appearance")).toBe("mascot");
      expect(screen.container.querySelector('[data-slot="superbot-mascot-svg"]')).not.toBeNull();
    });
    expect(harnessState.stopVoiceConversation).not.toHaveBeenCalled();
    expect(harnessState.startVoiceConversation).not.toHaveBeenCalled();
    // Zero layout footprint jump when opening/switching Appearance.
    expect(Math.abs(stage.getBoundingClientRect().height - initialStageHeight)).toBeLessThanOrEqual(
      4,
    );

    await userEvent.keyboard("{ArrowDown}");
    await vi.waitFor(() =>
      expect(focused()?.getAttribute("data-appearance-option")).toBe("mascot"),
    );
    await userEvent.keyboard("{Escape}");
    expect(focused()).toBe(appearanceButton);
    expect(appearanceButton.getAttribute("aria-expanded")).toBe("false");

    await userEvent.click(screen.getByRole("button", { name: "Appearance" }));
    await userEvent.click(
      screen.container.querySelector<HTMLButtonElement>('[data-appearance-option="orb"]')!,
    );
    await vi.waitFor(() => {
      expect(stage.getAttribute("data-appearance")).toBe("orb");
    });

    // 2. Interrupt barge-in works while Speaking, and Speaker mute + Mic mute are independent.
    await userEvent.click(screen.getByRole("button", { name: "Interrupt speaking" }));
    expect(harnessState.interruptVoiceConversation).toHaveBeenCalledOnce();

    const speakerButton = screen.getByRole("button", { name: "Mute speaker" });
    const micButton = screen.getByRole("button", { name: "Mute microphone" });
    await expect.element(speakerButton).toHaveTextContent("Mute speaker");
    await expect.element(micButton).toHaveTextContent("Mute mic");
    await userEvent.click(speakerButton);
    expect(harnessState.setVoiceConversationSpeakerMuted).toHaveBeenCalledWith(true);
    expect(harnessState.setVoiceConversationMicMuted).not.toHaveBeenCalled();
    expect(harnessState.stopVoiceConversation).not.toHaveBeenCalled();

    await userEvent.click(micButton);
    expect(harnessState.setVoiceConversationMicMuted).toHaveBeenCalledWith(true);

    // 3. The main composer’s upload payload keeps images and files on Superbot,
    // with the selected thread carried only as work context.
    const image = await (
      await fetch(
        "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=",
      )
    ).blob();
    const chooser = screen.container.querySelector<HTMLInputElement>('input[type="file"]')!;
    const files = new DataTransfer();
    files.items.add(new File([image], "fixture.png", { type: "image/png" }));
    files.items.add(new File(["example"], "fixture.txt", { type: "text/plain" }));
    chooser.files = files.files;
    chooser.dispatchEvent(new Event("change", { bubbles: true }));
    await expect.element(screen.getByText("fixture.png")).toBeVisible();
    await expect.element(screen.getByText("fixture.txt")).toBeVisible();
    await screen
      .getByRole("textbox", { name: "Send a text message to Kilne" })
      .fill("Compare these.");
    await screen.getByRole("button", { name: "Send message" }).click();
    await vi.waitFor(() =>
      expect(harnessState.startedTurns).toContainEqual(
        expect.objectContaining({
          threadId: SUPERBOT_THREAD_ID,
          message: expect.objectContaining({
            text: "Compare these.",
            context: expect.objectContaining({
              records: expect.arrayContaining([
                expect.objectContaining({ threadId: TASK_A_ID, scopeMode: "superbot-task" }),
              ]),
            }),
            attachments: expect.arrayContaining([
              expect.objectContaining({
                type: "image",
                name: "fixture.png",
                mimeType: "image/png",
              }),
              expect.objectContaining({
                type: "file",
                name: "fixture.txt",
                mimeType: "text/plain",
              }),
            ]),
          }),
        }),
      ),
    );

    // 4. Thread updates shows plain-language collapsed summary tile; expanding reveals exact command/file details.
    await userEvent.click(
      screen.container.querySelector<HTMLButtonElement>(
        '[data-slot="superbot-thread-updates-toggle"]',
      )!,
    );
    const updatesFeed = screen.container.querySelector('[data-slot="superbot-thread-updates"]')!;
    await vi.waitFor(() => {
      expect(updatesFeed.getAttribute("data-expanded")).toBe("true");
      expect(updatesFeed.textContent).toContain("Updated apps/api/health.ts.");
    });
    expect(updatesFeed.textContent).not.toContain("pnpm test:smoke --filter api");

    await userEvent.click(
      screen.container.querySelector<HTMLButtonElement>(
        '[data-slot="superbot-update-tile-trigger"]',
      )!,
    );
    await vi.waitFor(() => {
      expect(updatesFeed.textContent).toContain("pnpm test:smoke --filter api");
      expect(updatesFeed.textContent).toContain("apps/api/health.ts (+12/-3)");
    });

    // 5. Pause freezes Thread updates tiles only, queues new incoming tiles as "Paused · 1 new", and Resume reveals them without touching Talk audio.
    await userEvent.click(
      screen.container.querySelector<HTMLButtonElement>('[data-slot="superbot-pause-toggle"]')!,
    );
    expect(updatesFeed.getAttribute("data-paused")).toBe("true");
    expect(harnessState.stopVoiceConversation).not.toHaveBeenCalled();

    harnessState.turnItemsByThread.set(TASK_A_ID, [
      ...(harnessState.turnItemsByThread.get(TASK_A_ID) ?? []),
      {
        id: "cmd-2",
        type: "command_execution",
        runId: "run-2",
        input: "curl -fsS https://staging.example.com/healthz",
        exitCode: 0,
        createdAt: "2026-11-30T19:00:00.000Z",
        completedAt: "2026-11-30T19:00:05.000Z",
      },
    ]);
    harnessState.notifyProjection();

    await vi.waitFor(() => {
      expect(
        screen.container.querySelector('[data-slot="superbot-paused-badge"]')?.textContent,
      ).toContain("Paused · 1 new");
    });

    await userEvent.click(
      screen.container.querySelector<HTMLButtonElement>('[data-slot="superbot-pause-toggle"]')!,
    );
    await vi.waitFor(() => {
      expect(updatesFeed.getAttribute("data-paused")).toBe("false");
      expect(updatesFeed.querySelectorAll('[data-slot="superbot-update-tile"]').length).toBe(2);
    });
  });

  it("switches Superbot conversation and transcript cleanly when changing the active Project scope", async () => {
    using _scope = scopedPopoutHostTest();

    const projectAlpha = PROJECT_MONO;
    const projectBeta = ProjectId.make("project:beta");
    const superAlphaId = ThreadId.make("thread:superbot-alpha");
    const superBetaId = ThreadId.make("thread:superbot-beta");

    const settings: ServerSettings = {
      ...DEFAULT_SERVER_SETTINGS,
      superbotThreadId: SUPERBOT_THREAD_ID,
      superbotThreadIdsByProject: {
        [projectAlpha]: superAlphaId,
        [projectBeta]: superBetaId,
      },
    };
    harnessState.serverSettings = settings;
    harnessState.serverSettingsAtom = Atom.make<ServerSettings | null>(settings);
    harnessState.snapshotAtom = Atom.make({
      projects: [
        { id: projectAlpha, title: "Alpha", workspaceRoot: "/tmp/alpha" },
        { id: projectBeta, title: "Beta", workspaceRoot: "/tmp/beta" },
      ],
      archivedThreads: [],
    });
    harnessState.durableMessagesByThread.set(superAlphaId, [
      { id: "a1", role: "assistant", text: "Alpha isolated Superbot reply", streaming: false },
    ]);
    harnessState.durableMessagesByThread.set(superBetaId, [
      { id: "b1", role: "assistant", text: "Beta isolated Superbot reply", streaming: false },
    ]);

    popOutSuperbot();
    await using screen = await render(<SuperbotPopoutHost />);

    const selector = screen.container.querySelector<HTMLSelectElement>(
      '[data-slot="superbot-project-selector"]',
    )!;
    await userEvent.selectOptions(selector, projectAlpha);
    await vi.waitFor(() => {
      expect(
        screen.container
          .querySelector('[data-slot="superbot-session-container"]')
          ?.getAttribute("data-superbot-thread-id"),
      ).toBe(superAlphaId);
      expect(screen.container.textContent).toContain("Alpha isolated Superbot reply");
      expect(screen.container.textContent).not.toContain("Beta isolated Superbot reply");
    });

    await userEvent.selectOptions(selector, projectBeta);
    await vi.waitFor(() => {
      expect(
        screen.container
          .querySelector('[data-slot="superbot-session-container"]')
          ?.getAttribute("data-superbot-thread-id"),
      ).toBe(superBetaId);
      expect(screen.container.textContent).toContain("Beta isolated Superbot reply");
      expect(screen.container.textContent).not.toContain("Alpha isolated Superbot reply");
    });
  });
});
