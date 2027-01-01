import { RegistryContext } from "@effect/atom-react";
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

const {
  reducedMotion,
  selectThreadModelMock,
  enqueueThreadOutboxMessageMock,
  pickMediaMock,
  pickFilesMock,
} = vi.hoisted(() => {
  (globalThis as { __DEV__?: boolean }).__DEV__ = false;
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  return {
    reducedMotion: { value: false },
    selectThreadModelMock: vi.fn(),
    enqueueThreadOutboxMessageMock: vi.fn(async () => undefined),
    pickMediaMock: vi.fn(async () => undefined),
    pickFilesMock: vi.fn(async () => undefined),
  };
});

vi.mock("../../../lib/clock", () => ({
  useNowMinuteMs: () => Date.parse("2026-12-01T12:00:00.000Z"),
}));
vi.mock("../../../lib/uuid", () => ({ uuidv4: () => "uuid-superbot-1" }));
vi.mock("../../../lib/composerImages", () => ({
  composerStripAttachments: (items: ReadonlyArray<unknown>) => items,
}));
vi.mock("../../../lib/composerAttachmentUploadQueue", () => ({
  composerAttachmentUploadKey: (_environmentId: string, id: string) => id,
}));
vi.mock("../../../state/composer-attachment-uploads", async () => {
  const { Atom } = await import("effect/reactivity");
  return { composerAttachmentUploadsAtom: Atom.make({}) };
});
vi.mock("../../../state/environments", () => ({
  useEnvironments: () => ({
    presentationById: new Map([
      ["env-1", { connection: { phase: "connected", error: null, traceId: null } }],
    ]),
  }),
}));
vi.mock("../../../state/entities", () => ({
  useEnvironmentServerConfig: vi.fn(),
  useProjects: vi.fn(),
  useThreadShells: vi.fn(),
}));
vi.mock("../../../state/session", () => ({
  useEnvironmentScope: () => true,
  readEnvironmentScope: () => true,
}));
vi.mock("../../../state/threads", () => ({ useEnvironmentThread: vi.fn() }));
vi.mock("../../../state/server", () => ({ serverEnvironment: {} }));
vi.mock("../../../state/thread-model-selection", () => ({
  selectThreadModel: selectThreadModelMock,
}));
vi.mock("../../../state/thread-outbox", () => ({
  enqueueThreadOutboxMessage: enqueueThreadOutboxMessageMock,
}));
vi.mock("../../../state/use-composer-attachment-actions", () => ({
  useComposerAttachmentActions: () => ({
    onPickDraftMedia: pickMediaMock,
    onPickDraftFiles: pickFilesMock,
  }),
}));
vi.mock("../../keyboard/useSoftKeyboardShowing", () => ({ useSoftKeyboardShowing: () => false }));
vi.mock("../../../components/ComposerAttachmentStrip", () => ({
  ComposerAttachmentStrip: ({ attachments }: { attachments: ReadonlyArray<{ id: string }> }) => (
    <div data-testid="attachment-strip">{attachments.length} attachment(s)</div>
  ),
}));
vi.mock("../../threads/ComposerAttachmentButton", () => ({
  ComposerAttachmentButton: (props: { disabled?: boolean; onPickMedia: () => Promise<void> }) => (
    <button
      aria-label="Add attachment"
      disabled={props.disabled}
      onClick={() => void props.onPickMedia()}
    >
      +
    </button>
  ),
}));
vi.mock("../../../components/ui/AppActivityIndicator", () => ({
  AppActivityIndicator: () => <span data-testid="activity-indicator" />,
}));
vi.mock("../../../components/ui/AppSymbol", () => ({
  SymbolView: ({ name }: { name: string }) => <span data-icon={name} />,
}));
vi.mock("../../../components/ui/AppText", () => ({
  AppText: ({
    children,
    accessibilityLiveRegion,
    accessibilityRole,
  }: {
    children?: ReactNode;
    accessibilityLiveRegion?: string;
    accessibilityRole?: string;
  }) => (
    <p role={accessibilityRole ?? (accessibilityLiveRegion ? "status" : undefined)}>{children}</p>
  ),
}));
vi.mock("../../../components/ui/Button", () => ({
  Button: ({ label, onPress }: { label: string; onPress?: () => void }) => (
    <button onClick={onPress}>{label}</button>
  ),
}));
vi.mock("react-native-reanimated", () => ({
  default: { View: ({ children }: { children?: ReactNode }) => <div>{children}</div> },
  Easing: { cubic: (t: number) => t, inOut: (fn: (t: number) => number) => fn },
  ReduceMotion: { System: "system" },
  cancelAnimation: () => undefined,
  useAnimatedStyle: () => ({}),
  useReducedMotion: () => reducedMotion.value,
  useSharedValue: <T,>(value: T) => {
    const shared = {
      value,
      set(next: T) {
        shared.value = next;
      },
    };
    return shared;
  },
  withRepeat: <T,>(value: T) => value,
  withSequence: <T,>(value: T) => value,
  withTiming: <T,>(value: T) => value,
}));
vi.mock("react-native-svg", () => ({
  default: ({ children, testID }: { children?: ReactNode; testID?: string }) => (
    <svg data-testid={testID}>{children}</svg>
  ),
  Circle: () => <circle />,
  Defs: ({ children }: { children?: ReactNode }) => <defs>{children}</defs>,
  Ellipse: () => <ellipse />,
  Line: () => <line />,
  Path: ({ d }: { d?: string }) => <path d={d} />,
  RadialGradient: ({ children }: { children?: ReactNode }) => (
    <radialGradient>{children}</radialGradient>
  ),
  Rect: () => <rect />,
  Stop: () => <stop />,
}));
vi.mock("uniwind", () => ({ withUniwind: <T,>(Component: T) => Component }));
vi.mock("react-native-safe-area-context", () => ({
  SafeAreaView: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
}));
vi.mock("react-native", () => ({
  Platform: { OS: "ios" },
  KeyboardAvoidingView: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  View: ({ children, style }: { children?: ReactNode; style?: Record<string, unknown> }) => (
    <div style={style as React.CSSProperties}>{children}</div>
  ),
  ScrollView: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  TextInput: (props: {
    accessibilityLabel?: string;
    value?: string;
    placeholder?: string;
    editable?: boolean;
    onChangeText?: (text: string) => void;
  }) => (
    <input
      aria-label={props.accessibilityLabel}
      disabled={props.editable === false}
      placeholder={props.placeholder}
      value={props.value ?? ""}
      onChange={(event) => props.onChangeText?.(event.target.value)}
    />
  ),
  Pressable: (props: {
    children?: ReactNode;
    accessibilityLabel?: string;
    accessibilityHint?: string;
    accessibilityRole?: string;
    accessibilityState?: {
      busy?: boolean;
      checked?: boolean;
      disabled?: boolean;
      expanded?: boolean;
      selected?: boolean;
    };
    disabled?: boolean;
    style?: Record<string, unknown>;
    onPress?: () => void;
  }) => (
    <button
      aria-busy={props.accessibilityState?.busy ? "true" : undefined}
      aria-checked={props.accessibilityState?.checked ? "true" : undefined}
      aria-description={props.accessibilityHint}
      aria-expanded={props.accessibilityState?.expanded ? "true" : undefined}
      aria-label={props.accessibilityLabel}
      aria-pressed={props.accessibilityState?.selected ? "true" : undefined}
      disabled={props.disabled}
      style={props.style as React.CSSProperties}
      onClick={props.onPress}
    >
      {props.children}
    </button>
  ),
}));

import {
  createMemoryRealtimeConversationStorage,
  openRealtimeConversationRecord,
  type RealtimeVoiceSocket,
} from "@t3tools/client-runtime/voice-conversation";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import {
  EnvironmentId,
  MessageId,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
  type ModelSelection,
  type ServerConfig,
} from "@t3tools/contracts";
import * as Option from "effect/Option";

import { scopedThreadKey } from "../../../lib/scopedEntities";
import { appAtomRegistry } from "../../../state/atom-registry";
import { useEnvironmentServerConfig, useProjects, useThreadShells } from "../../../state/entities";
import { useEnvironmentThread } from "../../../state/threads";
import { composerDraftsAtom, setComposerDraftText } from "../../../state/use-composer-drafts";
import {
  getMobileTalkSnapshot,
  startMobileTalk,
  stopMobileTalk,
  useMobileTalk,
} from "./mobileTalkSession";
import type { SuperbotTalkPorts, SuperbotTalkTarget } from "./superbotTalkConversation";
import { SuperbotFullScreenExperience } from "./SuperbotFullScreenExperience";

const ENV = EnvironmentId.make("env-1");
const PROJ_MAIN = ProjectId.make("proj-main");
const PROJ_INFRA = ProjectId.make("proj-infra");
const SUPERBOT_ID = ThreadId.make("superbot-main");
const THREAD_MOBILE = ThreadId.make("thread-mobile");
const THREAD_VOICE = ThreadId.make("thread-voice");
const THREAD_DESKTOP = ThreadId.make("thread-desktop");
const THREAD_INFRA = ThreadId.make("thread-infra");

const CODEX_MODEL: ModelSelection = {
  instanceId: ProviderInstanceId.make("codex"),
  model: "gpt-6.2-sol",
};
const TARGET: SuperbotTalkTarget = {
  environmentId: ENV,
  threadId: SUPERBOT_ID,
  modelSelection: CODEX_MODEL,
};

function makeProject(id: ProjectId, title: string): EnvironmentProject {
  return {
    environmentId: ENV,
    id,
    title,
    workspaceRoot: `/workspace/${title}`,
    archivedAt: null,
    updatedAt: "2026-12-01T11:59:00.000Z",
  } as unknown as EnvironmentProject;
}

function makeThread(
  id: ThreadId,
  projectId: ProjectId,
  title: string,
  status: "running" | "waiting" | "completed" | "idle",
): EnvironmentThreadShell {
  return {
    environmentId: ENV,
    id,
    projectId,
    title,
    archivedAt: null,
    deletedAt: null,
    updatedAt: "2026-12-01T11:59:30.000Z",
    providerInstanceId: ProviderInstanceId.make("codex"),
    modelSelection: CODEX_MODEL,
    latestRun:
      status === "idle"
        ? null
        : {
            runId: `run-${id}`,
            status,
            requestedAt: "2026-12-01T11:58:00.000Z",
            startedAt: "2026-12-01T11:58:10.000Z",
            completedAt: status === "completed" ? "2026-12-01T11:59:00.000Z" : null,
            assistantMessageId: null,
          },
    runtime:
      status === "running" || status === "waiting"
        ? {
            status,
            activeRunId: `run-${id}`,
            providerInstanceId: ProviderInstanceId.make("codex"),
            providerName: "Codex",
            lastError: null,
          }
        : null,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    lineage: { kind: "root" },
  } as unknown as EnvironmentThreadShell;
}

function createTalkSessionFixture(options?: { readonly named?: boolean }) {
  const sent: Array<{ type: string; [key: string]: unknown }> = [];
  const room = {
    disconnects: 0,
    micMutedCalls: [] as boolean[],
    speakerMutedCalls: [] as boolean[],
    fences: 0,
  };
  const socket: RealtimeVoiceSocket & { receive: (frame: object) => void } = {
    readyState: 1,
    bufferedAmount: 0,
    onopen: null,
    onmessage: null,
    onerror: null,
    onclose: null,
    send: (data) => {
      const frame = JSON.parse(data) as { type: string };
      sent.push(frame);
      if (frame.type === "start") {
        queueMicrotask(() => {
          socket.receive({
            type: "room-ready",
            url: "wss://superbot.livekit.cloud",
            token: "lk-token",
            threadId: SUPERBOT_ID,
            inputTrack: "t3-voice-input",
            outputTrack: "t3-voice-output",
            attemptId: "mt-id-1",
            effectiveTransport: "livekit",
            ...(options?.named
              ? {
                  outputTrack: "roomio_audio",
                  namedAgent: true,
                  namedSpeechMode: "gemini-live",
                  talkSessionId: "talk-session-1",
                }
              : {}),
          });
          socket.receive({ type: "provider-event", event: { type: "session.created" } });
        });
      }
    },
    close: () => undefined,
    receive: (frame) => socket.onmessage?.({ data: JSON.stringify(frame) }),
  };
  let ids = 0;
  const ports: SuperbotTalkPorts = {
    environmentId: ENV,
    ...(options?.named ? { requireNamedAgent: true as const } : {}),
    requestMicrophone: vi.fn(async () => true),
    mediaSocketUrl: vi.fn(async () => "wss://env.example/ws/voice-realtime?wsTicket=1"),
    createSocket: () => {
      queueMicrotask(() => socket.onopen?.());
      return socket;
    },
    connectRoom: async (input) => {
      input.onConnected();
      return {
        disconnect: () => void (room.disconnects += 1),
        fenceOutput: () => void (room.fences += 1),
        setMicMuted: (muted) => {
          room.micMutedCalls.push(muted);
        },
        setSpeakerMuted: (muted) => {
          room.speakerMutedCalls.push(muted);
        },
      };
    },
    record: openRealtimeConversationRecord(createMemoryRealtimeConversationStorage(), "t", () => 1),
    newId: () => `id-${++ids}`,
  };
  return { ports, room, sent, socket };
}

function Harness(props: {
  readonly onCollapse: () => void;
  readonly onStartOrRetryTalk: () => void;
}) {
  const talk = useMobileTalk();
  return (
    <RegistryContext.Provider value={appAtomRegistry}>
      <SuperbotFullScreenExperience
        environmentId={ENV}
        initialProjectId={PROJ_MAIN}
        talk={talk}
        unavailableError={null}
        onCollapse={props.onCollapse}
        onStartOrRetryTalk={props.onStartOrRetryTalk}
      />
    </RegistryContext.Provider>
  );
}

describe("SuperbotFullScreenExperience (approved iPhone-first flow)", () => {
  afterEach(() => {
    stopMobileTalk();
    reducedMotion.value = false;
    selectThreadModelMock.mockClear();
    enqueueThreadOutboxMessageMock.mockClear();
    pickMediaMock.mockClear();
    pickFilesMock.mockClear();
    appAtomRegistry.set(composerDraftsAtom, {});
    vi.useRealTimers();
  });

  it("renders Named Talk live transcript and stays quiet while reconnecting", async () => {
    const talkFixture = createTalkSessionFixture({ named: true });
    vi.mocked(useEnvironmentServerConfig).mockReturnValue({
      settings: {
        superbotThreadId: SUPERBOT_ID,
        voiceRouterThreadId: SUPERBOT_ID,
        liveKitVoice: { geminiVoice: "Kore" },
      },
      providers: [
        {
          instanceId: ProviderInstanceId.make("codex"),
          driver: "codex",
          displayName: "Codex",
          enabled: true,
          status: "ready",
          models: [{ slug: "gpt-6.2-sol", name: "GPT-6.2 Sol", isDefault: true }],
        },
      ],
      environment: { capabilities: { voiceRealtime: true, liveKitVoiceRuntime: true } },
    } as unknown as ServerConfig);
    vi.mocked(useProjects).mockReturnValue([makeProject(PROJ_MAIN, "t3superbot")]);
    vi.mocked(useThreadShells).mockReturnValue([
      makeThread(SUPERBOT_ID, PROJ_MAIN, "Kilne", "idle"),
    ]);
    vi.mocked(useEnvironmentThread).mockImplementation(
      () =>
        ({
          status: "live",
          error: Option.none(),
          data: Option.some({ messages: [], visibleTurnItems: [], runs: [], runtimeRequests: [] }),
        }) as unknown as ReturnType<typeof useEnvironmentThread>,
    );

    await act(async () => {
      startMobileTalk({ target: TARGET, targetTitle: "Kilne", ports: talkFixture.ports });
    });
    await vi.waitFor(() => expect(getMobileTalkSnapshot().state.phase).toBe("listening"));

    await act(async () => {
      talkFixture.socket.receive({
        type: "provider-event",
        event: {
          type: "t3.named-transcript.user",
          item_id: "turn-1",
          transcript: "Is the deploy green?",
          confirmed: true,
        },
      });
      talkFixture.socket.receive({
        type: "provider-event",
        event: {
          type: "t3.named-transcript.assistant",
          item_id: "run-1",
          transcript: "Yes, the deploy is green.",
          confirmed: true,
        },
      });
    });

    const container = document.createElement("div");
    const root = createRoot(container);
    await act(async () => {
      root.render(<Harness onCollapse={vi.fn()} onStartOrRetryTalk={vi.fn()} />);
    });
    expect(container.textContent).toContain("You: Is the deploy green?");
    expect(container.textContent).toContain("Yes, the deploy is green.");

    // A dropped connection is a quiet background reconnect: no error card, no Try again.
    await act(async () => {
      talkFixture.socket.onclose?.({ code: 1006, wasClean: false });
    });
    expect(getMobileTalkSnapshot().state.phase).toBe("reconnecting");
    expect(container.textContent).toContain("Reconnecting");
    expect(container.textContent).not.toContain("Try again");
    expect(container.textContent).not.toContain("Connection issue");
    expect(container.textContent).toContain("Yes, the deploy is green.");

    await act(async () => root.unmount());
  });

  it("delivers Project -> Harness -> Work Thread scope, project-scoped running list, immutable conversation labels, real tile feed with feed-only pause, independent audio controls, persistent composer after End Talk, and zero-footprint appearance overlay", async () => {
    const talkFixture = createTalkSessionFixture();
    const restartSpy = vi.fn(() => {
      startMobileTalk({ target: TARGET, targetTitle: "Kilne", ports: talkFixture.ports });
    });

    const serverConfig = {
      settings: {
        superbotThreadId: SUPERBOT_ID,
        voiceRouterThreadId: SUPERBOT_ID,
        liveKitVoice: { geminiVoice: "Kore" },
      },
      providers: [
        {
          instanceId: ProviderInstanceId.make("codex"),
          driver: "codex",
          displayName: "Codex",
          enabled: true,
          status: "ready",
          models: [{ slug: "gpt-6.2-sol", name: "GPT-6.2 Sol", isDefault: true }],
        },
        {
          instanceId: ProviderInstanceId.make("claude"),
          driver: "claudeAgent",
          displayName: "Claude",
          enabled: true,
          status: "ready",
          models: [{ slug: "claude-sonnet-4-6", name: "Sonnet 4.6", isDefault: true }],
        },
      ],
      environment: { capabilities: { voiceRealtime: true, liveKitVoiceRuntime: true } },
    } as unknown as ServerConfig;

    const superbotShell = makeThread(SUPERBOT_ID, PROJ_MAIN, "Kilne", "idle");
    const mobileShell = makeThread(THREAD_MOBILE, PROJ_MAIN, "Mobile UI review", "running");
    const voiceShell = makeThread(THREAD_VOICE, PROJ_MAIN, "Voice timing", "waiting");
    const desktopShell = makeThread(THREAD_DESKTOP, PROJ_MAIN, "Desktop polish", "completed");
    const infraShell = makeThread(THREAD_INFRA, PROJ_INFRA, "Deploy gate", "running");

    vi.mocked(useEnvironmentServerConfig).mockReturnValue(serverConfig);
    vi.mocked(useProjects).mockReturnValue([
      makeProject(PROJ_MAIN, "t3superbot"),
      makeProject(PROJ_INFRA, "infra"),
    ]);
    vi.mocked(useThreadShells).mockReturnValue([
      superbotShell,
      mobileShell,
      voiceShell,
      desktopShell,
      infraShell,
    ]);

    let mobileTurnItems: Array<Record<string, unknown>> = [
      {
        item: {
          id: "m-msg-1",
          type: "assistant_message",
          text: "Checking safe-area padding on the bottom controls.",
          updatedAt: "2026-12-01T11:59:45.000Z",
        },
      },
      {
        item: {
          id: "m-file-1",
          type: "file_change",
          fileName: "apps/mobile/src/SuperbotFullScreenExperience.tsx",
          additions: 28,
          deletions: 4,
          updatedAt: "2026-12-01T11:59:46.000Z",
        },
      },
    ];

    const superbotMessages = [
      {
        id: MessageId.make("h-1"),
        role: "user",
        text: "Check the iPhone layout.",
        createdAt: "2026-12-01T11:58:00.000Z",
        streaming: false,
      },
      {
        id: MessageId.make("s-1"),
        role: "assistant",
        text: "I asked Mobile UI review to verify the safe-area spacing.",
        createdAt: "2026-12-01T11:58:15.000Z",
        streaming: false,
      },
      {
        id: MessageId.make("t3b-1"),
        role: "assistant",
        text: "Raw execution output should not leak",
        createdAt: "2026-12-01T11:59:00.000Z",
        streaming: false,
        superbotConversation: {
          version: 1,
          kind: "t3bot_reply",
          text: "Bottom controls clear the home indicator cleanly.",
          source: {
            environmentId: ENV,
            threadId: THREAD_MOBILE,
            label: "Mobile UI review",
            capturedAt: "2026-12-01T11:59:00.000Z",
          },
          executionMessageId: MessageId.make("exec-1"),
        },
      },
    ];

    vi.mocked(useEnvironmentThread).mockImplementation((_envId, threadId) => {
      if (threadId === SUPERBOT_ID) {
        return {
          status: "live",
          error: Option.none(),
          data: Option.some({
            messages: superbotMessages,
            visibleTurnItems: [
              {
                item: {
                  id: "raw-cmd-hidden",
                  type: "command_execution",
                  input: "SECRET_RAW_TOOL_EVENT_MUST_NOT_APPEAR_IN_CONVERSATION",
                },
              },
            ],
            runs: [],
            runtimeRequests: [],
          }),
        } as unknown as ReturnType<typeof useEnvironmentThread>;
      }
      if (threadId === THREAD_MOBILE) {
        return {
          status: "live",
          error: Option.none(),
          data: Option.some({
            messages: [],
            visibleTurnItems: mobileTurnItems,
            runs: [],
            runtimeRequests: [],
          }),
        } as unknown as ReturnType<typeof useEnvironmentThread>;
      }
      return {
        status: "live",
        error: Option.none(),
        data: Option.some({
          messages: [],
          visibleTurnItems: [],
          runs: [],
          runtimeRequests: [],
        }),
      } as unknown as ReturnType<typeof useEnvironmentThread>;
    });

    await act(async () => {
      startMobileTalk({ target: TARGET, targetTitle: "Kilne", ports: talkFixture.ports });
    });
    await vi.waitFor(() => expect(getMobileTalkSnapshot().state.phase).toBe("listening"));

    const container = document.createElement("div");
    const root = createRoot(container);
    const onCollapse = vi.fn();

    const rerender = async () => {
      await act(async () => {
        root.render(<Harness onCollapse={onCollapse} onStartOrRetryTalk={restartSpy} />);
      });
    };
    await rerender();

    const findButton = (predicate: (btn: HTMLButtonElement) => boolean) => {
      const btn = [...container.querySelectorAll<HTMLButtonElement>("button")].find(predicate);
      expect(btn).toBeDefined();
      return btn!;
    };

    // 1. Default scope: Project t3superbot -> Harness Codex -> Work Thread Mobile UI review + project-scoped running count
    expect(container.textContent).toContain("Project · t3superbot");
    expect(container.textContent).toContain("2 threads running");
    expect(container.textContent).toContain("Mobile UI review");
    expect(container.textContent).toContain("Listening");

    // 2. Always-visible conversation shows Human, Superbot, and Mobile UI review, and NEVER leaks raw tool events
    expect(container.textContent).toContain("Check the iPhone layout.");
    expect(container.textContent).toContain(
      "I asked Mobile UI review to verify the safe-area spacing.",
    );
    expect(container.textContent).toContain("Bottom controls clear the home indicator cleanly.");
    expect(container.textContent).not.toContain(
      "SECRET_RAW_TOOL_EVENT_MUST_NOT_APPEAR_IN_CONVERSATION",
    );
    expect(container.textContent).not.toContain("Raw execution output should not leak");

    // 3. Project-scoped running count opens Threads in t3superbot status list; switching thread retains earlier thread label & never restarts Talk
    const runningBtn = findButton((btn) =>
      (btn.getAttribute("aria-label") ?? "").includes("2 threads running in t3superbot"),
    );
    await act(async () => runningBtn.click());
    expect(container.textContent).toContain("Threads in t3superbot");
    expect(container.textContent).toContain("Mobile UI review");
    expect(container.textContent).toContain("Voice timing");
    expect(container.textContent).toContain("Desktop polish");
    expect(container.textContent).not.toContain("Deploy gate");

    const voiceThreadOption = findButton(
      (btn) => btn.getAttribute("aria-label") === "Voice timing, Waiting",
    );
    await act(async () => voiceThreadOption.click());
    // Original earlier message from Mobile UI review retains its original label & body!
    expect(container.textContent).toContain("Bottom controls clear the home indicator cleanly.");
    expect(container.textContent).toContain("Mobile UI review");
    // Switching back to Mobile UI review for tile feed check
    const threadDropdown = findButton((btn) =>
      (btn.getAttribute("aria-label") ?? "").startsWith("Work thread:"),
    );
    await act(async () => threadDropdown.click());
    await act(async () =>
      findButton((btn) => btn.getAttribute("aria-label") === "Mobile UI review, Running").click(),
    );

    // 4. Switching Project updates running count to infra's scope (1 thread running), then back to t3superbot — ZERO Talk restarts
    await act(async () =>
      findButton((btn) => btn.getAttribute("aria-label") === "Project: t3superbot").click(),
    );
    await act(async () => findButton((btn) => btn.textContent?.includes("infra") === true).click());
    expect(container.textContent).toContain("Project · infra");
    expect(container.textContent).toContain("1 thread running");
    await act(async () =>
      findButton((btn) => btn.getAttribute("aria-label") === "Project: infra").click(),
    );
    await act(async () =>
      findButton((btn) => btn.textContent?.includes("t3superbot") === true).click(),
    );

    // 5. Switching Harness updates Superbot's thread model live without restarting Talk
    await act(async () =>
      findButton((btn) => btn.getAttribute("aria-label") === "Harness: Codex").click(),
    );
    await act(async () =>
      findButton((btn) => btn.textContent?.includes("Claude · Sonnet 4.6") === true).click(),
    );
    expect(selectThreadModelMock).toHaveBeenCalledWith(
      { environmentId: ENV, threadId: SUPERBOT_ID },
      { instanceId: ProviderInstanceId.make("claude"), model: "claude-sonnet-4-6" },
    );

    // 6. Selected-thread tile feed: collapsed -> expanded -> Pause tile feed only -> new event increments pending -> Resume catches up
    const expandFeedBtn = findButton((btn) =>
      (btn.getAttribute("aria-label") ?? "").startsWith("Thread updates"),
    );
    await act(async () => expandFeedBtn.click());
    expect(container.textContent).toContain("file_change");
    expect(container.textContent).toContain("SuperbotFullScreenExperience.tsx");
    expect(container.textContent).toContain("+28 / -4");

    await act(async () =>
      findButton((btn) => btn.getAttribute("aria-label") === "Pause thread updates feed").click(),
    );
    // Emit a new real command_execution event while tile feed is paused
    mobileTurnItems = [
      ...mobileTurnItems,
      {
        item: {
          id: "m-cmd-2",
          type: "command_execution",
          input: "vp test run src/features/superbot/",
          exitCode: 0,
          output: "All tests passed",
          updatedAt: "2026-12-01T11:59:55.000Z",
        },
      },
    ];
    await rerender();
    expect(container.textContent).toContain("Paused · 1 new");
    expect(container.textContent).not.toContain("vp test run src/features/superbot/");
    // Talk is STILL live while tile feed is paused!
    expect(getMobileTalkSnapshot().state.phase).toBe("listening");
    expect(talkFixture.room.disconnects).toBe(0);

    await act(async () =>
      findButton((btn) => btn.getAttribute("aria-label") === "Resume thread updates feed").click(),
    );
    expect(container.textContent).toContain("vp test run src/features/superbot/");
    expect(container.textContent).toContain("Exited 0");

    // 7. Zero-footprint Appearance overlay switches Orb -> Mascot cleanly without restarting Talk
    expect(container.querySelector('button[aria-label="Kilne orb"]')).toBeTruthy();
    await act(async () =>
      findButton((btn) => btn.getAttribute("aria-label") === "Kilne appearance").click(),
    );
    await act(async () =>
      findButton((btn) => btn.getAttribute("aria-label") === "Use Mascot appearance").click(),
    );
    expect(container.querySelector('button[aria-label="Kilne mascot"]')).toBeTruthy();

    // 8. Separate Speaker Mute & Mic Mute controls
    await act(async () =>
      findButton((btn) => btn.getAttribute("aria-label") === "Mute Kilne speaker").click(),
    );
    expect(talkFixture.room.speakerMutedCalls).toEqual([true]);
    expect(talkFixture.room.micMutedCalls).toEqual([]);
    expect(container.textContent).toContain("Muted");

    await act(async () =>
      findButton((btn) => btn.getAttribute("aria-label") === "Mute microphone").click(),
    );
    expect(talkFixture.room.micMutedCalls).toEqual([true]);
    expect(container.textContent).toContain("Mic off");
    expect(container.textContent).toContain("Mic & speaker muted");

    // Zero Talk restarts across ALL scope, harness, feed, appearance, and mute operations!
    expect(talkFixture.sent.filter((frame) => frame.type === "start")).toHaveLength(1);
    expect(talkFixture.room.disconnects).toBe(0);

    // 9. End Talk stops ONLY Talk audio, leaving persistent Superbot conversation + composer + Start Talk open
    await act(async () =>
      findButton((btn) => btn.getAttribute("aria-label") === "End Talk").click(),
    );
    expect(talkFixture.room.disconnects).toBe(1);
    expect(onCollapse).not.toHaveBeenCalled();
    expect(container.textContent).toContain("Talk off");
    expect(container.textContent).toContain("Check the iPhone layout.");
    expect(container.querySelector('button[aria-label="Start Talk"]')).toBeTruthy();

    // 10. Dedicated Superbot composer (+ attachments & up-arrow send) works even with Talk audio off!
    await act(async () =>
      findButton((btn) => btn.getAttribute("aria-label") === "Add attachment").click(),
    );
    expect(pickMediaMock).toHaveBeenCalledOnce();

    const superbotDraftKey = scopedThreadKey(ENV, SUPERBOT_ID);
    await act(async () => {
      setComposerDraftText(superbotDraftKey, "Follow up on safe-area metrics");
    });
    await act(async () =>
      findButton((btn) => btn.getAttribute("aria-label") === "Send message to Kilne").click(),
    );
    expect(enqueueThreadOutboxMessageMock).toHaveBeenCalledTimes(1);
    expect(enqueueThreadOutboxMessageMock).toHaveBeenCalledWith(
      expect.objectContaining({
        environmentId: ENV,
        threadId: SUPERBOT_ID,
        text: "Follow up on safe-area metrics",
      }),
    );

    // Start Talk restarts Talk audio cleanly inside the same screen
    await act(async () =>
      findButton((btn) => btn.getAttribute("aria-label") === "Start Talk").click(),
    );
    expect(restartSpy).toHaveBeenCalledOnce();

    await act(async () => root.unmount());
  });

  it("evicts an earlier retained watched-thread entry once turn items prove its run was tool-bearing, and renders You / Superbot / named thread labels cleanly", async () => {
    const serverConfig = {
      settings: {
        superbotThreadId: SUPERBOT_ID,
        voiceRouterThreadId: SUPERBOT_ID,
        liveKitVoice: { geminiVoice: "Kore" },
      },
      providers: [
        {
          instanceId: ProviderInstanceId.make("codex"),
          driver: "codex",
          displayName: "Codex",
          enabled: true,
          status: "ready",
          models: [{ slug: "gpt-6.2-sol", name: "GPT-6.2 Sol", isDefault: true }],
        },
      ],
      environment: { capabilities: { voiceRealtime: true, liveKitVoiceRuntime: true } },
    } as unknown as ServerConfig;

    const superbotShell = makeThread(SUPERBOT_ID, PROJ_MAIN, "Custom Router Thread", "idle");
    const mobileShell = makeThread(THREAD_MOBILE, PROJ_MAIN, "Mobile UI review", "running");

    vi.mocked(useEnvironmentServerConfig).mockReturnValue(serverConfig);
    vi.mocked(useProjects).mockReturnValue([makeProject(PROJ_MAIN, "t3superbot")]);
    vi.mocked(useThreadShells).mockReturnValue([superbotShell, mobileShell]);

    let mobileTurnItems: Array<Record<string, unknown>> = [];
    vi.mocked(useEnvironmentThread).mockImplementation((_envId, threadId) => {
      if (threadId === SUPERBOT_ID) {
        return {
          status: "live",
          error: Option.none(),
          data: Option.some({
            messages: [
              {
                id: MessageId.make("u-1"),
                role: "user",
                text: "Check the spacing. Keep `const inset = 12` and /Users/dev/app/src/layout.ts.",
                createdBy: "user",
                creationSource: "web",
                createdAt: "2026-12-01T11:58:00.000Z",
                streaming: false,
              },
              {
                id: MessageId.make("s-plain"),
                role: "assistant",
                text: "I asked Mobile UI review to check the bottom spacing.",
                createdBy: "agent",
                creationSource: "web",
                createdAt: "2026-12-01T11:58:01.000Z",
                streaming: false,
              },
              {
                id: MessageId.make("s-raw"),
                role: "assistant",
                text: [
                  "## Verification Report",
                  "Audited [Screen.tsx](file:///Users/dev/synth/Screen.tsx).",
                  "- **Status:** Completed",
                  "environmentId: env-synth-1",
                  "runId: run:99887766",
                  "```",
                  "vp test run src/features/superbot/",
                  "```",
                ].join("\n"),
                createdBy: "agent",
                creationSource: "web",
                createdAt: "2026-12-01T11:58:02.000Z",
                streaming: false,
              },
            ],
            visibleTurnItems: [],
            runs: [],
            runtimeRequests: [],
          }),
        } as unknown as ReturnType<typeof useEnvironmentThread>;
      }
      if (threadId === THREAD_MOBILE) {
        return {
          status: "live",
          error: Option.none(),
          data: Option.some({
            messages: [
              {
                id: MessageId.make("h-1"),
                role: "user",
                text: "Check spacing on the bottom controls.",
                runId: "run-late-tools",
                createdBy: "agent",
                creationSource: "mcp",
                senderThreadId: SUPERBOT_ID,
                createdAt: "2026-12-01T11:58:05.000Z",
                streaming: false,
              },
              {
                id: MessageId.make("r-late"),
                role: "assistant",
                text: "Finished running the verification checks.",
                runId: "run-late-tools",
                createdBy: "agent",
                creationSource: "web",
                createdAt: "2026-12-01T11:58:10.000Z",
                streaming: false,
              },
            ],
            visibleTurnItems: mobileTurnItems,
            runs: [],
            runtimeRequests: [],
          }),
        } as unknown as ReturnType<typeof useEnvironmentThread>;
      }
      return {
        status: "live",
        error: Option.none(),
        data: Option.none(),
      } as unknown as ReturnType<typeof useEnvironmentThread>;
    });

    const container = document.createElement("div");
    const root = createRoot(container);
    const render = async () => {
      await act(async () => {
        root.render(<Harness onCollapse={vi.fn()} onStartOrRetryTalk={vi.fn()} />);
      });
    };

    // First render before visibleTurnItems load: "You" / "Superbot" / named thread,
    // human text stays verbatim, the raw Markdown report never enters the conversation,
    // and r-late is temporarily retained.
    await render();
    expect(container.textContent).toContain("You");
    expect(container.textContent).toContain("Kilne");
    expect(container.textContent).toContain("Mobile UI review");
    expect(container.textContent).not.toContain("Human");
    expect(container.textContent).toContain(
      "Check the spacing. Keep `const inset = 12` and /Users/dev/app/src/layout.ts.",
    );
    expect(container.textContent).toContain(
      "I asked Mobile UI review to check the bottom spacing.",
    );
    expect(container.textContent).not.toContain("## Verification Report");
    expect(container.textContent).not.toContain("file:///");
    expect(container.textContent).not.toContain("run:99887766");
    expect(container.textContent).not.toContain("environmentId:");
    expect(container.textContent).toContain("Finished running the verification checks.");

    // Second render once visibleTurnItems arrive revealing run-late-tools executed commands:
    // the earlier retained entry is evicted from retainedByScopeRef and disappears from conversation!
    mobileTurnItems = [
      {
        item: {
          id: "cmd-late-1",
          type: "command_execution",
          runId: "run-late-tools",
          input: "vp test run src/features/superbot/",
          exitCode: 0,
          output: "Passed",
          updatedAt: "2026-12-01T11:58:09.000Z",
        },
      },
    ];
    await render();
    expect(container.textContent).not.toContain("Finished running the verification checks.");
    expect(container.textContent).toContain(
      "Check the spacing. Keep `const inset = 12` and /Users/dev/app/src/layout.ts.",
    );
    expect(container.textContent).not.toContain("## Verification Report");
    expect(container.textContent).not.toContain("file:///");
    expect(container.textContent).not.toContain("run:99887766");
    expect(container.textContent).toContain("1 command");

    await act(async () => root.unmount());
  });
});
