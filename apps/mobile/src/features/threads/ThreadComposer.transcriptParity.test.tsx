import { composerInputs } from "./ThreadComposer.testkit";

import { act, createRef } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vite-plus/test";

const { voiceStart } = composerInputs;

vi.mock("expo-crypto", () => ({
  randomUUID: () => "uuid-parity-1",
  getRandomBytes: (size: number) => new Uint8Array(size),
  digest: vi.fn(async () => new ArrayBuffer(32)),
  CryptoDigestAlgorithm: { SHA256: "SHA-256" },
}));

vi.mock("../../components/ui/ListChoiceRow", () => ({
  ListChoiceRow: ({ label, onPress }: { label: string; onPress?: () => void }) => (
    <button onClick={onPress}>{label}</button>
  ),
}));
vi.mock("../../state/threads", () => ({
  useEnvironmentThread: vi.fn(),
}));
vi.mock("../../state/entities", () => ({
  useProject: () => null,
  useVisibleThreadShells: () => [],
  useServerConfigs: vi.fn(),
  useThreadShells: vi.fn(),
  useThreadShell: vi.fn(),
  useEnvironmentServerConfig: vi.fn(),
  useProjects: vi.fn(() => []),
}));
vi.mock("../../state/environments", () => ({
  useMentionableEnvironments: () => [],
  useEnvironments: () => ({
    presentationById: new Map([
      ["env-parity-ios", { connection: { phase: "connected", error: null, traceId: null } }],
    ]),
  }),
}));

vi.mock(import("../../state/session"), async (original) => ({
  ...(await original()),
  readEnvironmentScope: vi.fn(() => true),
  useEnvironmentScope: vi.fn(),
  useEnvironmentScopeDenied: () => false,
  usePreparedConnection: vi.fn(),
}));

vi.mock("../superbot/talk/voiceModeVendor", () => ({
  hasVoiceModeVendor: () => true,
  VoiceModeVendor: ({ phase, caption }: { phase: string; caption: string | null }) => (
    <div>{`Vendor orb · ${phase}${caption ? ` · ${caption}` : ""}`}</div>
  ),
  VoiceModeComposerVendor: ({ text, onSend }: { text: string; onSend: () => void }) => (
    <button onClick={onSend}>{`Send ${text || "message"}`}</button>
  ),
}));
vi.mock("@t3tools/client-runtime/state/runtime", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@t3tools/client-runtime/state/runtime")>()),
  runAtomCommand: vi.fn(async () => ({
    _tag: "Success",
    value: { liveKitVoice: { geminiVoice: "Kore" } },
  })),
}));

import {
  createMemoryRealtimeConversationStorage,
  openRealtimeConversationRecord,
  type RealtimeVoiceSocket,
} from "@t3tools/client-runtime/voice-conversation";
import { RegistryContext } from "@effect/atom-react";
import { AuthOrchestrationOperateScope, AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import {
  EnvironmentId,
  MessageId,
  ProjectId,
  RunId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { VOICE_UTTERANCE_PREFIX } from "@t3tools/contracts/voiceSession";
import { type ModelSelection } from "@t3tools/contracts/modelSelection";
import { type ServerConfig } from "@t3tools/contracts/server";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";

import type { ComposerEditorHandle } from "../../components/ComposerEditor";
import { appAtomRegistry } from "../../state/atom-registry";
import { newTaskDraftKey } from "../../state/new-task-draft-key";
import {
  useEnvironmentServerConfig,
  useProjects,
  useServerConfigs,
  useThreadShell,
  useThreadShells,
} from "../../state/entities";
import { useEnvironmentScope, usePreparedConnection } from "../../state/session";
import { useEnvironmentThread } from "../../state/threads";
import { getMobileTalkSnapshot, stopMobileTalk } from "../superbot/talk/mobileTalkSession";
import { createSuperbotTalkPorts } from "../superbot/talk/superbotTalkPorts";
import type { SuperbotTalkPorts } from "../superbot/talk/superbotTalkConversation";
import { ThreadComposer } from "./ThreadComposer";

const ENV = EnvironmentId.make("env-parity-ios");
const PROJECT = ProjectId.make("proj-parity");
const SUPERBOT_THREAD = ThreadId.make("thread-superbot-parity");
const TASK_THREAD = ThreadId.make("thread-mobile-ui-review");
const DRAFT_THREAD = ThreadId.make("thread-draft-parity");
const MODEL_SELECTION = {
  instanceId: ProviderInstanceId.make("codex"),
  model: "gpt-5.4",
} as ModelSelection;

const SYNTH_LONG_HUMAN = `Please inspect /Users/dev/synth/layout.ts and \`const retries = 3\` across desktop and iPhone. ${"Keep every word unabridged in the live transcript. ".repeat(4)}End of request.`;
const SYNTH_LONG_SUPERBOT = `I checked the shared room binding and \`retries = 3\` is already in place. ${"I asked Mobile UI review to verify the safe-area spacing cleanly. ".repeat(4)}Ready when you are.`;
const SYNTH_NAMED_THREAD_REPLY = `Safe-area insets and collapsed updates drawer checks passed cleanly. ${"No truncation or layout drift observed across breakpoints. ".repeat(3)}All green.`;
const SYNTH_RAW_REPORT = [
  "## Verification Report",
  "- Audited [SuperbotScreen.tsx](file:///Users/dev/synth/apps/mobile/SuperbotScreen.tsx)",
  "- environmentId: env-parity-ios, runId: run:99887766, threadId: thread:abc12345",
  "```bash",
  "vp test run src/features/superbot/",
  "```",
].join("\n");
const SYNTH_MCP_WATCHDOG = "Watchdog alert: thread:abc12345 idle; runId=run:77665544";
const SYNTH_RAW_CAPTION =
  "## Live Report\nSee [file](file:///Users/dev/synth/App.tsx) runId: run:55443322";

function createServerConfig(): ServerConfig {
  return {
    environment: {
      environmentId: ENV,
      label: "Local Mac",
      capabilities: {
        voiceRealtime: true,
        liveKitVoiceRuntime: true,
      },
    },
    providers: [
      {
        instanceId: MODEL_SELECTION.instanceId,
        driver: "codex",
        enabled: true,
        status: "ready",
        models: [{ slug: MODEL_SELECTION.model, name: "GPT-5.4", isDefault: true }],
      },
    ],
    settings: {
      superbotThreadId: SUPERBOT_THREAD,
      liveKitVoice: {
        geminiVoice: "Kore",
      },
      projectSettingsOverrides: {},
      providerInstances: {},
      providers: {},
    },
  } as unknown as ServerConfig;
}

function createTalkFixture() {
  const sent: Array<Record<string, unknown>> = [];
  const room = { disconnects: 0 };
  const socket: RealtimeVoiceSocket & { receive: (frame: object) => void } = {
    readyState: 1,
    bufferedAmount: 0,
    onopen: null,
    onmessage: null,
    onerror: null,
    onclose: null,
    send(data) {
      const parsed = JSON.parse(data) as Record<string, unknown>;
      sent.push(parsed);
      if (parsed.type !== "start") return;
      queueMicrotask(() => {
        socket.receive({
          type: "room-ready",
          url: "wss://superbot-fixture.livekit.cloud",
          token: "room-scoped.fixture.jwt",
          threadId: SUPERBOT_THREAD,
          inputTrack: "t3-voice-input",
          outputTrack: "t3-voice-output",
          attemptId: "mt-parity-1",
          effectiveTransport: "livekit",
          namedAgent: true,
          namedSpeechMode: "gemini-live",
        });
        socket.receive({ type: "provider-event", event: { type: "session.created" } });
      });
    },
    close() {},
    receive(frame) {
      socket.onmessage?.({ data: JSON.stringify(frame) });
    },
  };
  let id = 0;
  const ports: SuperbotTalkPorts = {
    environmentId: ENV,
    requireNamedAgent: true,
    requestMicrophone: vi.fn(async () => true),
    mediaSocketUrl: async () => "wss://mini.example/ws/voice-realtime?wsTicket=one-use",
    createSocket: () => {
      queueMicrotask(() => socket.onopen?.());
      return socket;
    },
    connectRoom: async (input) => {
      input.onConnected();
      return {
        disconnect: () => void (room.disconnects += 1),
        fenceOutput: () => undefined,
      };
    },
    record: openRealtimeConversationRecord(createMemoryRealtimeConversationStorage(), "t", () => 1),
    newId: () => `parity-${++id}`,
  };
  return {
    ports,
    sent,
    room,
    emitSpeakingCaption(text: string) {
      socket.receive({
        type: "provider-event",
        event: { type: "response.audio_transcript.delta", delta: text },
      });
      socket.receive({
        type: "provider-event",
        event: { type: "output_audio_buffer.started" },
      });
    },
  };
}

function setupSharedMocks(talkFixture: ReturnType<typeof createTalkFixture>) {
  const serverConfig = createServerConfig();
  const superbotShell = {
    environmentId: ENV,
    id: SUPERBOT_THREAD,
    projectId: PROJECT,
    title: "Kilne Router",
    updatedAt: "2026-12-01T10:05:00.000Z",
    archivedAt: null,
    deletedAt: null,
    lineage: { kind: "root", sideChat: false },
    runtime: { status: "idle" },
    latestRun: { status: "completed" },
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    blockedOnThreadWait: false,
    modelSelection: MODEL_SELECTION,
  };
  const taskShell = {
    environmentId: ENV,
    id: TASK_THREAD,
    projectId: PROJECT,
    title: "Mobile UI review",
    updatedAt: "2026-12-01T10:04:00.000Z",
    archivedAt: null,
    deletedAt: null,
    lineage: { kind: "root", sideChat: false },
    runtime: { status: "idle" },
    latestRun: { status: "completed" },
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    blockedOnThreadWait: false,
    modelSelection: MODEL_SELECTION,
  };
  const draftShell = {
    ...superbotShell,
    id: DRAFT_THREAD,
    title: "New thread",
  };

  const superbotProjection = {
    messages: [
      {
        id: MessageId.make("m-human-1"),
        role: "user",
        text: `${VOICE_UTTERANCE_PREFIX} ${SYNTH_LONG_HUMAN}\n\n[Mobile UI review](t3-context://v1/thread/thread-mobile-ui-review)`,
        streaming: false,
        createdBy: "user",
        creationSource: "web",
        createdAt: "2026-12-01T10:00:00.000Z",
      },
      {
        id: MessageId.make("m-sb-plain-1"),
        role: "assistant",
        runId: RunId.make("run-sb-1"),
        text: SYNTH_LONG_SUPERBOT,
        streaming: false,
        createdBy: "agent",
        creationSource: "web",
        createdAt: "2026-12-01T10:00:05.000Z",
      },
      {
        id: MessageId.make("m-sb-raw-report"),
        role: "assistant",
        runId: RunId.make("run-sb-report"),
        text: SYNTH_RAW_REPORT,
        streaming: false,
        createdBy: "agent",
        creationSource: "web",
        createdAt: "2026-12-01T10:00:10.000Z",
      },
      {
        id: MessageId.make("m-mcp-watchdog"),
        role: "user",
        text: SYNTH_MCP_WATCHDOG,
        streaming: false,
        createdBy: "agent",
        creationSource: "mcp",
        createdAt: "2026-12-01T10:00:12.000Z",
      },
      {
        id: MessageId.make("m-delegated-thread-reply"),
        role: "user",
        text: `Delegated task [completed]: ${SYNTH_NAMED_THREAD_REPLY}`,
        streaming: false,
        createdBy: "agent",
        creationSource: "server",
        senderThreadId: TASK_THREAD,
        notification: { summary: 'Delegated task "Mobile UI review" completed' },
        createdAt: "2026-12-01T10:00:20.000Z",
      },
    ],
    visibleTurnItems: [
      {
        item: {
          id: TurnItemId.make("sb-tool-1"),
          type: "dynamic_tool",
          runId: RunId.make("run-sb-1"),
          toolName: "t3_thread_send",
        },
      },
    ],
    runs: [],
    runtimeRequests: [],
  };

  const taskProjection = {
    messages: [
      {
        id: MessageId.make("m-task-raw-report"),
        role: "assistant",
        runId: RunId.make("run-task-1"),
        text: SYNTH_RAW_REPORT,
        streaming: false,
        createdBy: "agent",
        creationSource: "web",
        createdAt: "2026-12-01T10:01:00.000Z",
        updatedAt: "2026-12-01T10:01:00.000Z",
      },
    ],
    visibleTurnItems: [
      {
        item: {
          id: TurnItemId.make("task-cmd-1"),
          threadId: TASK_THREAD,
          runId: RunId.make("run-task-1"),
          type: "command_execution",
          input: "vp test run src/features/superbot/",
          exitCode: 0,
          createdAt: DateTime.makeUnsafe("2026-12-01T10:00:55.000Z"),
        },
      },
      {
        item: {
          id: TurnItemId.make("task-msg-1"),
          threadId: TASK_THREAD,
          runId: RunId.make("run-task-1"),
          type: "assistant_message",
          messageId: MessageId.make("m-task-raw-report"),
          text: SYNTH_RAW_REPORT,
          createdAt: DateTime.makeUnsafe("2026-12-01T10:01:00.000Z"),
        },
      },
    ],
    runs: [],
    runtimeRequests: [],
  };

  const prepared = {} as Option.Option.Value<ReturnType<typeof usePreparedConnection>>;
  vi.mocked(useEnvironmentScope).mockImplementation(
    (envId, scope) =>
      envId === ENV &&
      (scope === AuthOrchestrationReadScope || scope === AuthOrchestrationOperateScope),
  );
  vi.mocked(usePreparedConnection).mockReturnValue(Option.some(prepared));
  vi.mocked(useServerConfigs).mockReturnValue(new Map([[ENV, serverConfig]]));
  vi.mocked(useEnvironmentServerConfig).mockReturnValue(serverConfig);
  vi.mocked(useProjects).mockReturnValue([
    { environmentId: ENV, id: PROJECT, title: "t3code", name: "t3code" },
  ] as unknown as ReturnType<typeof useProjects>);
  vi.mocked(useThreadShells).mockReturnValue([superbotShell, taskShell] as unknown as ReturnType<
    typeof useThreadShells
  >);
  vi.mocked(useThreadShell).mockImplementation((target) => {
    if (!target) return null;
    if (target.threadId === SUPERBOT_THREAD) {
      return superbotShell as unknown as ReturnType<typeof useThreadShell>;
    }
    if (target.threadId === TASK_THREAD) {
      return taskShell as unknown as ReturnType<typeof useThreadShell>;
    }
    return null;
  });
  vi.mocked(useEnvironmentThread).mockImplementation((_envId, threadId) => {
    if (threadId === SUPERBOT_THREAD) {
      return {
        status: "live",
        error: Option.none(),
        data: Option.some(superbotProjection),
      } as unknown as ReturnType<typeof useEnvironmentThread>;
    }
    if (threadId === TASK_THREAD) {
      return {
        status: "live",
        error: Option.none(),
        data: Option.some(taskProjection),
      } as unknown as ReturnType<typeof useEnvironmentThread>;
    }
    return {
      status: "empty",
      error: Option.none(),
      data: Option.none(),
    } as unknown as ReturnType<typeof useEnvironmentThread>;
  });
  vi.mocked(createSuperbotTalkPorts).mockReset().mockReturnValue(talkFixture.ports);

  return { serverConfig, superbotShell, taskShell, draftShell, prepared };
}

describe("mobile-transcript-parity-20261201: both iOS entry points match desktop 5ae4666 transcript parity", () => {
  it("Entry 1 (New Chat one-tap): renders unabridged You / Superbot / named work thread, withholds raw reports & audit IDs from transcript and live caption, retains raw reports behind collapsed Thread updates, and keeps dictation distinct", async () => {
    stopMobileTalk();
    voiceStart.mockClear();
    const talkFixture = createTalkFixture();
    const { serverConfig, draftShell } = setupSharedMocks(talkFixture);

    const editorRef = createRef<ComposerEditorHandle>();
    editorRef.current = {
      focus: vi.fn(),
      blur: vi.fn(),
      flushPendingInput: vi.fn(async () => {}),
    } as unknown as ComposerEditorHandle;

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(
          <RegistryContext.Provider value={appAtomRegistry}>
            <ThreadComposer
              isDraft
              draftKey={newTaskDraftKey("parity-new-chat-entry")}
              canOperateThread
              reportedModelSelection={MODEL_SELECTION}
              editorRef={editorRef}
              placeholder="Ask anything"
              contentMaxWidth={420}
              connectionState="connected"
              environmentLabel="Local Mac"
              selectedThread={
                draftShell as unknown as Parameters<typeof ThreadComposer>[0]["selectedThread"]
              }
              hasCompactableConversation={false}
              offersSideChat={false}
              serverConfig={serverConfig}
              queueCount={0}
              activeThreadBusy={false}
              redirectsApproval={false}
              canStopThread={false}
              environmentId={ENV}
              projectCwd="/workspace/app"
              followUpBehavior="steer"
              canSteerActiveTurn
              hidden={false}
              onChangeDraftMessage={vi.fn()}
              onPickDraftMedia={vi.fn(async () => undefined)}
              onPickDraftFiles={vi.fn(async () => undefined)}
              onNativePasteImages={vi.fn(async () => true)}
              onNativePasteText={vi.fn(async () => true)}
              onRemoveDraftImage={vi.fn()}
              onStopThread={vi.fn()}
              onResumeQueue={vi.fn(async () => undefined)}
              onShowUsageLimits={vi.fn()}
              canSwitchProvider
              onSendMessage={vi.fn(async () => null)}
            />
          </RegistryContext.Provider>,
        );
      });

      // Dictation mic stays distinct from Open Superbot.
      const dictateButton = container.querySelector<HTMLButtonElement>(
        'button[aria-label="Start dictation"]',
      );
      const openSuperbotButton = container.querySelector<HTMLButtonElement>(
        'button[aria-label="Open Kilne"]',
      );
      expect(dictateButton).toBeTruthy();
      expect(openSuperbotButton).toBeTruthy();

      await act(async () => {
        openSuperbotButton?.click();
      });
      await act(async () => {
        talkFixture.emitSpeakingCaption(SYNTH_RAW_CAPTION);
      });

      const dialog = container.querySelector('[role="dialog"]');
      expect(dialog).toBeTruthy();
      const collapsedText = dialog?.textContent ?? "";

      // Same Talk room bound to durable Superbot thread.
      expect(getMobileTalkSnapshot().target?.threadId).toBe(SUPERBOT_THREAD);
      expect(voiceStart).not.toHaveBeenCalled();

      // Unabridged You, Superbot, and named work thread appear cleanly.
      expect(collapsedText).toContain("You");
      expect(collapsedText).not.toContain("Human");
      expect(collapsedText).toContain(SYNTH_LONG_HUMAN);
      expect(collapsedText).not.toContain("t3-context://");
      expect(collapsedText).toContain("Kilne");
      expect(collapsedText).toContain(SYNTH_LONG_SUPERBOT);
      expect(collapsedText).toContain("Mobile UI review");
      expect(collapsedText).toContain(SYNTH_NAMED_THREAD_REPLY);
      expect(collapsedText).not.toContain("Delegated task [completed]:");

      // Raw report, file:/// links, audit IDs, MCP watchdog, and raw live caption MUST stay out while Thread updates is collapsed.
      expect(collapsedText).not.toContain("## Verification Report");
      expect(collapsedText).not.toContain("file:///Users/dev/synth/");
      expect(collapsedText).not.toContain("run:99887766");
      expect(collapsedText).not.toContain(SYNTH_MCP_WATCHDOG);
      expect(collapsedText).not.toContain("## Live Report");
      expect(collapsedText).not.toContain("run:55443322");

      // Expand collapsed Thread updates -> raw report and command execution detail ARE retained behind Thread updates.
      const expandUpdatesBtn = [
        ...(dialog?.querySelectorAll<HTMLButtonElement>("button") ?? []),
      ].find((btn) => btn.getAttribute("aria-label")?.startsWith("Thread updates"));
      expect(expandUpdatesBtn).toBeDefined();
      await act(async () => {
        expandUpdatesBtn?.click();
      });

      const expandedText = dialog?.textContent ?? "";
      expect(expandedText).toContain("vp test run src/features/superbot/");
      expect(expandedText).toContain("## Verification Report");
      expect(expandedText).toContain("run:99887766");
    } finally {
      await act(async () => root.unmount());
      stopMobileTalk();
      container.remove();
    }
  });

  it("Entry 2 (Existing-thread entry/readout): binds same Talk room, renders identical unabridged You / Superbot / named work thread transcript, gates raw caption, and keeps raw reports & tool logs behind collapsed Thread updates", async () => {
    stopMobileTalk();
    voiceStart.mockClear();
    const talkFixture = createTalkFixture();
    const { serverConfig, superbotShell } = setupSharedMocks(talkFixture);

    const editorRef = createRef<ComposerEditorHandle>();
    editorRef.current = {
      focus: vi.fn(),
      blur: vi.fn(),
      flushPendingInput: vi.fn(async () => {}),
    } as unknown as ComposerEditorHandle;

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(
          <RegistryContext.Provider value={appAtomRegistry}>
            <ThreadComposer
              isDraft={false}
              draftKey={newTaskDraftKey("parity-existing-thread-entry")}
              canOperateThread
              reportedModelSelection={MODEL_SELECTION}
              editorRef={editorRef}
              placeholder="Message Kilne"
              contentMaxWidth={420}
              connectionState="connected"
              environmentLabel="Local Mac"
              selectedThread={
                superbotShell as unknown as Parameters<typeof ThreadComposer>[0]["selectedThread"]
              }
              hasCompactableConversation={false}
              offersSideChat={false}
              serverConfig={serverConfig}
              queueCount={0}
              activeThreadBusy={false}
              redirectsApproval={false}
              canStopThread={false}
              environmentId={ENV}
              projectCwd="/workspace/app"
              followUpBehavior="steer"
              canSteerActiveTurn
              hidden={false}
              onChangeDraftMessage={vi.fn()}
              onPickDraftMedia={vi.fn(async () => undefined)}
              onPickDraftFiles={vi.fn(async () => undefined)}
              onNativePasteImages={vi.fn(async () => true)}
              onNativePasteText={vi.fn(async () => true)}
              onRemoveDraftImage={vi.fn()}
              onStopThread={vi.fn()}
              onResumeQueue={vi.fn(async () => undefined)}
              onShowUsageLimits={vi.fn()}
              canSwitchProvider
              onSendMessage={vi.fn(async () => null)}
            />
          </RegistryContext.Provider>,
        );
      });

      // Dictation mic stays distinct from existing-thread Talk button.
      const dictateButton = container.querySelector<HTMLButtonElement>(
        'button[aria-label="Start dictation"]',
      );
      expect(dictateButton).toBeTruthy();

      const talkButton = [...container.querySelectorAll<HTMLButtonElement>("button")].find((btn) =>
        btn.getAttribute("aria-label")?.toLowerCase().includes("talk"),
      );
      expect(talkButton).toBeDefined();

      await act(async () => {
        talkButton?.click();
      });

      // Same Talk room bound to durable Superbot thread.
      expect(getMobileTalkSnapshot().target?.threadId).toBe(SUPERBOT_THREAD);
      expect(voiceStart).not.toHaveBeenCalled();

      const expandVoiceModeBtn = [...container.querySelectorAll<HTMLButtonElement>("button")].find(
        (btn) => btn.textContent?.includes("Expand voice mode"),
      );
      expect(expandVoiceModeBtn).toBeDefined();
      await act(async () => {
        expandVoiceModeBtn?.click();
      });
      await act(async () => {
        talkFixture.emitSpeakingCaption(SYNTH_RAW_CAPTION);
      });

      const dialog = container.querySelector('[role="dialog"]');
      expect(dialog).toBeTruthy();
      const collapsedText = dialog?.textContent ?? "";

      // Identical live transcript parity: You, Superbot, named work thread, unabridged.
      expect(collapsedText).toContain("You");
      expect(collapsedText).not.toContain("Human");
      expect(collapsedText).toContain(SYNTH_LONG_HUMAN);
      expect(collapsedText).not.toContain("t3-context://");
      expect(collapsedText).toContain("Kilne");
      expect(collapsedText).toContain(SYNTH_LONG_SUPERBOT);
      expect(collapsedText).toContain("Mobile UI review");
      expect(collapsedText).toContain(SYNTH_NAMED_THREAD_REPLY);
      expect(collapsedText).not.toContain("Delegated task [completed]:");
      expect(collapsedText).not.toContain("T3Bot · ");

      // Raw report, file:/// links, audit IDs, MCP watchdog, and raw live caption MUST stay out.
      expect(collapsedText).not.toContain("## Verification Report");
      expect(collapsedText).not.toContain("file:///Users/dev/synth/");
      expect(collapsedText).not.toContain("run:99887766");
      expect(collapsedText).not.toContain(SYNTH_MCP_WATCHDOG);
      expect(collapsedText).not.toContain("## Live Report");
      expect(collapsedText).not.toContain("run:55443322");

      // Select Mobile UI review in existing-thread readout -> Thread updates stays COLLAPSED by default!
      const selectThreadBtn = [
        ...(dialog?.querySelectorAll<HTMLButtonElement>("button") ?? []),
      ].find((btn) => btn.textContent?.includes("Select a Kilne thread"));
      expect(selectThreadBtn).toBeDefined();
      await act(async () => {
        selectThreadBtn?.click();
      });
      const watchMobileBtn = [
        ...(dialog?.querySelectorAll<HTMLButtonElement>("button") ?? []),
      ].find((btn) => btn.textContent?.includes("Mobile UI review"));
      expect(watchMobileBtn).toBeDefined();
      await act(async () => {
        watchMobileBtn?.click();
      });

      const selectedCollapsedText = dialog?.textContent ?? "";
      expect(selectedCollapsedText).not.toContain("## Verification Report");
      expect(selectedCollapsedText).not.toContain("file:///Users/dev/synth/");
      expect(selectedCollapsedText).not.toContain("run:99887766");

      // Expand Thread updates -> raw report and tool command ARE retained behind updates.
      const expandUpdatesBtn = [
        ...(dialog?.querySelectorAll<HTMLButtonElement>("button") ?? []),
      ].find(
        (btn) =>
          btn.getAttribute("aria-label")?.startsWith("Thread updates") ||
          btn.textContent?.includes("Thread updates"),
      );
      expect(expandUpdatesBtn).toBeDefined();
      await act(async () => {
        expandUpdatesBtn?.click();
      });

      const expandedText = dialog?.textContent ?? "";
      expect(expandedText).toContain("vp test run src/features/superbot/");
      expect(expandedText).toContain("## Verification Report");
      expect(expandedText).toContain("run:99887766");
    } finally {
      await act(async () => root.unmount());
      stopMobileTalk();
      container.remove();
    }
  });
});
