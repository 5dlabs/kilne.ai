import type { ReactNode } from "react";
import { act, createRef, useLayoutEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vite-plus/test";

const { Children, keyboardDismiss, navigate, voiceStart, voiceCancel, voiceStop } = vi.hoisted(
  () => {
    (globalThis as { __DEV__?: boolean }).__DEV__ = false;
    return {
      Children: ({ children }: { children?: ReactNode }) => <>{children}</>,
      keyboardDismiss: vi.fn(),
      navigate: vi.fn(),
      voiceStart: vi.fn(),
      voiceCancel: vi.fn(),
      voiceStop: vi.fn(),
    };
  },
);

vi.mock("expo", () => ({
  requireNativeModule: () => ({}),
  requireOptionalNativeModule: () => null,
}));
vi.mock("expo-crypto", () => ({
  randomUUID: () => "uuid-1",
  getRandomBytes: (size: number) => new Uint8Array(size),
  digest: vi.fn(async () => new ArrayBuffer(32)),
  CryptoDigestAlgorithm: { SHA256: "SHA-256" },
}));
vi.mock("expo-constants", () => ({ default: { expoConfig: {} } }));
vi.mock("../voice-input/voiceDestination", () => ({ hasEnvironmentVoiceCapture: false }));
vi.mock("../../state/composer-attachment-uploads", async () => {
  const { Atom } = await import("effect/reactivity");
  return {
    composerAttachmentUploadBlockReason: () => null,
    composerAttachmentsStillUploading: () => false,
    composerAttachmentUploadsAtom: Atom.make({}),
  };
});
vi.mock("expo-secure-store", () => ({
  getItemAsync: vi.fn(async () => null),
  setItemAsync: vi.fn(async () => {}),
  deleteItemAsync: vi.fn(async () => {}),
}));
vi.mock("expo-file-system", () => ({
  File: class {
    exists = false;
    text = async () => "";
    write = async () => undefined;
    delete = () => undefined;
  },
  Directory: class {
    exists = true;
    create = () => undefined;
  },
  Paths: { cache: "", document: "" },
}));
vi.mock("expo-clipboard", () => ({
  getStringAsync: vi.fn(async () => ""),
  setStringAsync: vi.fn(async () => {}),
}));
vi.mock("expo-haptics", () => ({
  impactAsync: vi.fn(async () => {}),
  selectionAsync: vi.fn(async () => {}),
  ImpactFeedbackStyle: { Light: "light", Medium: "medium" },
}));
vi.mock("react-native-svg", () => ({
  default: ({
    children,
    viewBox,
    testID,
  }: {
    children?: ReactNode;
    viewBox?: string;
    testID?: string;
  }) => (
    <svg data-testid={testID} viewBox={viewBox}>
      {children}
    </svg>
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
vi.mock("uniwind", () => ({
  withUniwind: <T,>(Component: T) => Component,
}));
vi.mock("react-native", () => ({
  Platform: { OS: "ios", select: (obj: Record<string, unknown>) => obj.ios ?? obj.default },
  I18nManager: { isRTL: false },
  Keyboard: { dismiss: keyboardDismiss },
  KeyboardAvoidingView: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  Modal: ({
    children,
    visible,
    onDismiss,
  }: {
    children?: ReactNode;
    visible: boolean;
    onDismiss?: () => void;
  }) => {
    const wasVisible = useRef(false);
    useLayoutEffect(() => {
      if (wasVisible.current && !visible) onDismiss?.();
      wasVisible.current = visible;
    }, [visible, onDismiss]);
    return visible ? <div role="dialog">{children}</div> : null;
  },
  View: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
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
    accessibilityState?: { busy?: boolean; disabled?: boolean; selected?: boolean };
    disabled?: boolean;
    onPress?: () => void;
  }) => (
    <button
      aria-busy={props.accessibilityState?.busy ? "true" : undefined}
      aria-description={props.accessibilityHint}
      aria-label={props.accessibilityLabel}
      aria-pressed={props.accessibilityState?.selected ? "true" : undefined}
      disabled={props.disabled}
      onClick={props.onPress}
    >
      {props.children}
    </button>
  ),
  StyleSheet: {
    create: <T,>(styles: T) => styles,
    hairlineWidth: 1,
  },
}));
vi.mock("react-native-reanimated", () => {
  const animBuilder = () => {
    const api = {
      delay: () => api,
      duration: () => api,
      reduceMotion: () => api,
    };
    return api;
  };
  return {
    default: {
      View: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
      createAnimatedComponent: <T,>(Component: T) => Component,
    },
    Easing: {
      cubic: (t: number) => t,
      linear: (t: number) => t,
      ease: (t: number) => t,
      out: (fn: (t: number) => number) => fn,
      inOut: (fn: (t: number) => number) => fn,
      bezier: () => (t: number) => t,
    },
    FadeIn: animBuilder(),
    FadeOut: animBuilder(),
    ReduceMotion: { System: "system" },
    cancelAnimation: () => undefined,
    interpolate: (value: number) => value,
    useAnimatedStyle: () => ({}),
    useAnimatedReaction: <T,>(read: () => T, apply: (value: T) => void) =>
      useLayoutEffect(() => {
        apply(read());
      }, [read, apply]),
    useDerivedValue: (fn: () => unknown) => ({ value: fn(), get: fn }),
    useReducedMotion: () => false,
    useSharedValue: <T,>(value: T) => {
      const shared = {
        value,
        get() {
          return shared.value;
        },
        set(next: T) {
          shared.value = next;
        },
      };
      return shared;
    },
    withRepeat: <T,>(value: T) => value,
    withSequence: <T,>(value: T) => value,
    withTiming: <T,>(value: T) => value,
  };
});
vi.mock("react-native-worklets", () => ({
  scheduleOnRN: <T extends readonly unknown[]>(fn: (...args: T) => unknown, ...args: T) =>
    fn(...args),
}));
vi.mock("react-native-safe-area-context", () => ({
  SafeAreaView: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
}));
vi.mock("@react-navigation/native", () => ({
  createNavigationContainerRef: () => ({ isReady: () => false }),
  useNavigation: () => ({
    dispatch: navigate,
    navigate,
    addListener: () => () => undefined,
  }),
  useFocusEffect: () => undefined,
  StackActions: { push: (name: string, params: unknown) => ({ name, params }) },
}));
vi.mock("../layout/workspace/useSystemWorkspaceTabBar", () => ({
  useSidebarWorkspaceTabs: () => "tabs",
}));
vi.mock("../layout/AdaptiveWorkspaceLayout", () => ({
  useAdaptiveWorkspaceLayout: () => ({ usesSplitView: false, isCompact: true }),
}));
vi.mock("../../native/native-layout-metrics", () => ({
  useDeviceType: () => "phone",
}));
vi.mock("../settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({
    fontScale: 1,
    themeVariables: { "--color-composer-panel": "#1b1b1e" },
  }),
  useAndroidFloatingTabs: () => false,
}));
vi.mock("../settings/appearance/useScaledTextRole", () => ({
  useScaledTextRole: () => ({ fontSize: 16, lineHeight: 22 }),
  useComposerTextRole: () => ({ fontSize: 16, lineHeight: 22 }),
}));
vi.mock("../../lib/useUniwindTheme", () => ({
  useUniwindTheme: () => ({
    "--color-foreground": "#f3efe6",
    "--color-background": "#111113",
    "--color-border": "#333338",
  }),
}));
vi.mock("../superbot/SuperbotRouteScreen", () => ({ LIVE_TALK_VERIFIED: true }));
vi.mock("@react-navigation/elements", async () => ({
  HeaderHeightContext: (await import("react")).createContext(0),
}));
vi.mock("react-native-screens", () => ({
  ScreenStackHeaderConfig: Children,
  FullWindowOverlay: Children,
  FormSheet: Children,
  Screen: Children,
}));
vi.mock("../../components/ui/FilePreviewModal", () => ({ FilePreviewModal: () => null }));
vi.mock("../../components/ui/VideoPreviewModal", () => ({ VideoPreviewModal: () => null }));
vi.mock("../../components/ui/GlassSurface", () => ({ GlassSurface: Children }));
vi.mock("../../components/ui/Menu", () => ({ Menu: Children }));
vi.mock("../../components/ui/Button", () => ({
  Button: ({
    label,
    accessibilityLabel,
    onPress,
  }: {
    label: string;
    accessibilityLabel?: string;
    onPress?: () => void;
  }) => (
    <button aria-label={accessibilityLabel} onClick={onPress}>
      {label}
    </button>
  ),
}));
vi.mock("../../components/ui/Dialog", () => ({ alert: vi.fn() }));
vi.mock("../../components/ui/AppText", () => ({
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
vi.mock("../../components/ui/AppSymbol", () => ({
  SymbolView: ({ name }: { name: string }) => <span data-icon={name} />,
}));
vi.mock("../../components/ui/AppActivityIndicator", () => ({
  AppActivityIndicator: () => <span data-testid="activity-indicator" />,
}));
vi.mock("../../components/ui/useAndroidControlSizing", () => ({
  useAndroidControlSizing: () => ({ scale: 1 }),
}));
vi.mock("../../components/ComposerEditor", () => ({
  ComposerEditor: () => <textarea aria-label="Composer draft" readOnly />,
}));
vi.mock("../../components/ComposerAttachmentStrip", () => ({
  ComposerAttachmentStrip: () => null,
  ComposerAttachmentThumbnail: () => null,
}));
vi.mock("./ComposerAttachmentButton", () => ({ ComposerAttachmentButton: () => null }));
vi.mock("../../components/ComposerToolbar", () => ({
  ComposerActionButton: ({
    accessibilityLabel,
    onPress,
  }: {
    accessibilityLabel?: string;
    onPress?: () => void;
  }) => <button aria-label={accessibilityLabel} onClick={onPress} />,
  ComposerToolbarRow: Children,
}));
vi.mock("../../components/ComposerModelControl", () => ({ ComposerModelControl: () => null }));
vi.mock("./ComposerCommandPopover", () => ({ ComposerCommandPopover: () => null }));
vi.mock("./ComposerPopoverAnchor", () => ({ ComposerPopoverAnchor: Children }));
vi.mock("./ComposerQueuedEdit", () => ({ ComposerQueuedEditAttachments: () => null }));
vi.mock("./use-composer-command-menu", () => ({
  useComposerCommandMenu: () => ({
    open: false,
    items: [],
    activeIndex: 0,
    query: "",
    onSelect: vi.fn(),
    onDismiss: vi.fn(),
  }),
}));
vi.mock("./use-thread-settings-sheet-presentation", () => ({
  useThreadSettingsSheetPresentation: () => ({
    openSettings: vi.fn(),
    isOpen: false,
    dispose: vi.fn(),
    onStackTransitionsFinished: vi.fn(),
    onEditorFocusChange: vi.fn(),
  }),
}));
vi.mock("../agent-awareness/remoteRegistration", () => ({
  armAgentAwarenessLiveActivityForLocalWork: vi.fn(),
}));
vi.mock("react-native-keyboard-controller", () => ({
  KeyboardController: { isVisible: () => false },
  KeyboardEvents: { addListener: vi.fn() },
  KeyboardAvoidingView: Children,
  KeyboardStickyView: Children,
  useKeyboardState: () => false,
}));
vi.mock("../superbot/SuperbotTaskPickerSection", () => ({ SuperbotTaskPickerSection: () => null }));
vi.mock("../../components/ui/ListChoiceRow", () => ({ ListChoiceRow: () => null }));
vi.mock("../../state/threads", () => ({
  useEnvironmentThread: vi.fn(() => ({
    status: "live",
    error: Option.none(),
    data: Option.none(),
  })),
}));
vi.mock("../../state/server", async () => {
  const Atom = await import("effect/reactivity/Atom");
  const config = Atom.make(null);
  return {
    serverEnvironment: {
      configValueAtom: () => config,
      storePastedSecret: { permissionAtom: Atom.family(() => Atom.make(false)) },
      refreshProviders: { label: "refreshProviders" },
    },
  };
});
vi.mock("../../lib/clock", () => ({ useNowMinuteMs: () => 1 }));
vi.mock("../../state/entities", () => ({
  useProject: () => null,
  useVisibleThreadShells: () => [],
  useServerConfigs: vi.fn(),
  useThreadShells: vi.fn(),
  useThreadShell: () => null,
  useEnvironmentServerConfig: vi.fn(),
  useProjects: vi.fn(() => []),
}));
vi.mock("../../state/environments", () => ({
  useMentionableEnvironments: () => [],
  useEnvironments: () => ({
    presentationById: new Map([
      ["env-mini", { connection: { phase: "connected", error: null, traceId: null } }],
    ]),
  }),
}));
vi.mock("../../state/use-composer-attachment-actions", () => ({
  useComposerAttachmentActions: () => ({
    onPickDraftMedia: vi.fn(async () => undefined),
    onPickDraftFiles: vi.fn(async () => undefined),
  }),
}));
vi.mock("../../state/thread-model-selection", () => ({
  selectThreadModel: vi.fn(),
}));
vi.mock("../../state/peerLinks", () => ({ useLinkedEnvironments: () => [] }));
vi.mock("../../state/session", () => ({
  useEnvironmentScope: vi.fn(),
  useEnvironmentScopeDenied: () => false,
  usePreparedConnection: vi.fn(),
}));
vi.mock("../voice-input/useVoiceInputController", () => ({
  useVoiceInputController: () => ({
    state: { phase: "idle", error: null, errorAction: null },
    isAvailable: true,
    isBusy: false,
    blocksSubmission: false,
    sendPending: false,
    audioLevels: [],
    elapsedSeconds: 0,
    start: voiceStart,
    stop: voiceStop,
    cancel: voiceCancel,
    queueSend: vi.fn(),
  }),
}));
vi.mock("../voice-input/VoiceInputProvider", async () => ({
  rawAudioChoiceAtom: (await import("effect/reactivity/Atom")).make(false),
}));
vi.mock("../superbot/talk/liveKitTalkRoom", () => ({ liveKitTalkAvailable: () => true }));
vi.mock("../superbot/talk/superbotTalkPorts", () => ({ createSuperbotTalkPorts: vi.fn() }));
vi.mock("../superbot/talk/voiceModeVendor", () => ({
  hasVoiceModeVendor: () => true,
  VoiceModeComposerVendor: () => null,
  VoiceModeVendor: ({
    phase,
    caption,
    appearance,
    onInterrupt,
  }: {
    phase: string;
    caption: string | null;
    appearance: string;
    onInterrupt: () => void;
  }) => (
    <button onClick={onInterrupt}>
      AppEntry {appearance} · {phase} · {caption}
    </button>
  ),
}));

import {
  createMemoryRealtimeConversationStorage,
  openRealtimeConversationRecord,
  type RealtimeVoiceSocket,
} from "@t3tools/client-runtime/voice-conversation";
import { AuthOrchestrationOperateScope, AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import {
  EnvironmentId,
  MessageId,
  ProjectId,
  RunId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import { type ModelSelection } from "@t3tools/contracts/modelSelection";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { type ServerConfig } from "@t3tools/contracts/server";
import * as Option from "effect/Option";

import { RegistryContext } from "@effect/atom-react";
import * as Dialog from "../../components/ui/Dialog";
import type { ComposerEditorHandle } from "../../components/ComposerEditor";
import { appAtomRegistry } from "../../state/atom-registry";
import {
  useEnvironmentServerConfig,
  useProjects,
  useServerConfigs,
  useThreadShells,
} from "../../state/entities";
import { useEnvironmentThread } from "../../state/threads";
import { newTaskDraftKey } from "../../state/new-task-draft-key";
import { useEnvironmentScope, usePreparedConnection } from "../../state/session";
import { composerDraftsAtom, getComposerDraftSnapshot } from "../../state/use-composer-drafts";
import { getMobileTalkSnapshot, stopMobileTalk } from "../superbot/talk/mobileTalkSession";
import { createSuperbotTalkPorts } from "../superbot/talk/superbotTalkPorts";
import type { SuperbotTalkPorts } from "../superbot/talk/superbotTalkConversation";
import { ThreadComposer } from "./ThreadComposer";

const ENV = EnvironmentId.make("env-mini");
const PROJECT = ProjectId.make("proj-1");
const SUPERBOT_THREAD = ThreadId.make("superbot-thread");
const DRAFT_THREAD = ThreadId.make("draft-thread");
const MODEL_SELECTION = {
  instanceId: ProviderInstanceId.make("codex"),
  model: "gpt-6.2-sol",
} as ModelSelection;

function createMockTalkPorts(
  micGate?: Promise<boolean>,
  expectedThreadId: ThreadId = SUPERBOT_THREAD,
) {
  const sent: Array<{ readonly type: string }> = [];
  const room = { disconnects: 0 };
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
      if (frame.type !== "start") return;
      queueMicrotask(() => {
        socket.receive({
          type: "room-ready",
          url: "wss://superbot-fixture.livekit.cloud",
          token: "room-scoped.fixture.jwt",
          threadId: expectedThreadId,
          inputTrack: "t3-voice-input",
          outputTrack: "t3-voice-output",
          attemptId: "mt-id-1",
          effectiveTransport: "livekit",
          namedAgent: true,
          namedSpeechMode: "gemini-live",
        });
        socket.receive({ type: "provider-event", event: { type: "session.created" } });
      });
    },
    close: () => undefined,
    receive: (frame) => socket.onmessage?.({ data: JSON.stringify(frame) }),
  };
  let id = 0;
  const requestMicrophone = vi.fn(async () => (micGate ? await micGate : true));
  const ports: SuperbotTalkPorts = {
    environmentId: ENV,
    requireNamedAgent: true,
    requestMicrophone,
    mediaSocketUrl: async () => "wss://mini.example/ws/voice-realtime?wsTicket=one-use",
    createSocket: () => {
      queueMicrotask(() => socket.onopen?.());
      return socket;
    },
    connectRoom: async (input) => {
      input.onConnected();
      return { disconnect: () => void (room.disconnects += 1), fenceOutput: () => undefined };
    },
    record: openRealtimeConversationRecord(createMemoryRealtimeConversationStorage(), "t", () => 1),
    newId: () => `id-${++id}`,
  };
  return { ports, sent, room, requestMicrophone };
}

describe("ThreadComposer actual iOS New Thread/New Chat app entry", () => {
  it("preserves normal dictation mic while replacing Talk waveform with 01 Open and opening the full-size orb view in one tap", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    keyboardDismiss.mockClear();
    voiceStart.mockClear();
    vi.mocked(Dialog.alert).mockClear();

    const serverConfig = {
      environment: { capabilities: { voiceRealtime: true, liveKitVoiceRuntime: true } },
      providers: [
        {
          instanceId: MODEL_SELECTION.instanceId,
          driver: "codex",
          enabled: true,
          status: "ready",
          models: [{ slug: MODEL_SELECTION.model, name: "GPT 6.2", isDefault: true }],
        },
      ],
      settings: {
        superbotThreadId: SUPERBOT_THREAD,
        liveKitVoice: { geminiVoice: "" },
        projectSettingsOverrides: {},
        providerInstances: {},
        providers: {},
      },
    } as unknown as ServerConfig;

    const superbotShell = {
      id: SUPERBOT_THREAD,
      environmentId: ENV,
      projectId: PROJECT,
      title: "Kilne",
      updatedAt: "2026-11-30T18:00:00.000Z",
      archivedAt: null,
      deletedAt: null,
      lineage: { kind: "root" },
      modelSelection: MODEL_SELECTION,
    };
    const draftShell = {
      ...superbotShell,
      id: DRAFT_THREAD,
      title: "New thread",
    };

    const draftKey = newTaskDraftKey("thread-composer-one-tap-test");
    const previousDrafts = appAtomRegistry.get(composerDraftsAtom);
    const seededDraft = { ...getComposerDraftSnapshot(draftKey), text: "Keep this draft" };
    appAtomRegistry.set(composerDraftsAtom, { ...previousDrafts, [draftKey]: seededDraft });

    const micGate = Promise.withResolvers<boolean>();
    const talkFixture = createMockTalkPorts(micGate.promise);
    const prepared = {} as Option.Option.Value<ReturnType<typeof usePreparedConnection>>;
    vi.mocked(useEnvironmentScope).mockImplementation(
      (environmentId, scope) =>
        environmentId === ENV &&
        (scope === AuthOrchestrationReadScope || scope === AuthOrchestrationOperateScope),
    );
    vi.mocked(usePreparedConnection).mockReturnValue(Option.some(prepared));
    vi.mocked(useServerConfigs).mockReturnValue(new Map([[ENV, serverConfig]]));
    vi.mocked(useEnvironmentServerConfig).mockReturnValue(serverConfig);
    vi.mocked(useThreadShells).mockReturnValue([
      superbotShell as unknown as ReturnType<typeof useThreadShells>[number],
    ]);
    vi.mocked(createSuperbotTalkPorts).mockReset().mockReturnValue(talkFixture.ports);

    const flushPendingInput = vi.fn(async () => {});
    const editorRef = createRef<ComposerEditorHandle>();
    editorRef.current = {
      focus: vi.fn(),
      blur: vi.fn(),
      flushPendingInput,
    } as unknown as ComposerEditorHandle;

    const container = document.createElement("div");
    const root = createRoot(container);
    using _cleanup = {
      [Symbol.dispose]: () => {
        act(() => {
          root.unmount();
          stopMobileTalk();
          appAtomRegistry.set(composerDraftsAtom, previousDrafts);
        });
        vi.unstubAllGlobals();
      },
    };

    await act(async () => {
      root.render(
        <RegistryContext.Provider value={appAtomRegistry}>
          <ThreadComposer
            isDraft
            draftKey={draftKey}
            canOperateThread
            reportedModelSelection={MODEL_SELECTION}
            editorRef={editorRef}
            placeholder="Ask anything"
            contentMaxWidth={420}
            connectionState="connected"
            environmentLabel="Mac mini"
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
            onResumeQueue={null}
            onSendMessage={vi.fn(async () => null)}
            onShowUsageLimits={vi.fn()}
            canSwitchProvider
            queuedEdit={null}
          />
        </RegistryContext.Provider>,
      );
    });

    // 1. Dictation microphone is preserved untouched right next to Open Superbot
    const dictationBtn = [...container.querySelectorAll("button")].find(
      (btn) => btn.getAttribute("aria-label") === "Start dictation",
    );
    expect(dictationBtn).toBeDefined();
    expect(dictationBtn?.querySelector('[data-icon="mic"]')).toBeTruthy();

    await act(async () => dictationBtn?.click());
    expect(voiceStart).toHaveBeenCalledOnce();

    // 2. Talk waveform is replaced by 01 Open vector glyph
    expect(container.querySelector('[data-icon="waveform"]')).toBeNull();
    const openBtn = [...container.querySelectorAll("button")].find(
      (btn) => btn.getAttribute("aria-label") === "Open Kilne",
    );
    expect(openBtn).toBeDefined();
    const openGlyph = openBtn?.querySelector('[data-testid="superbot-open-glyph"]');
    expect(openGlyph).toBeTruthy();
    expect(openGlyph?.querySelectorAll("path")).toHaveLength(2);

    // 3. Repeated taps start only one session, flush input, dismiss keyboard, and open full-size orb modal immediately
    await act(async () => {
      openBtn?.click();
      openBtn?.click();
    });

    expect(flushPendingInput).toHaveBeenCalled();
    expect(keyboardDismiss).toHaveBeenCalled();
    expect(createSuperbotTalkPorts).toHaveBeenCalledTimes(1);
    expect(talkFixture.requestMicrophone).toHaveBeenCalledTimes(1);
    expect(Dialog.alert).not.toHaveBeenCalled();

    const dialog = container.querySelector('[role="dialog"]');
    expect(dialog).toBeTruthy();
    expect(dialog?.textContent).toContain("Connecting…");
    expect(dialog?.querySelector('[data-testid="activity-indicator"]')).toBeTruthy();
    expect(dialog?.querySelector('button[aria-label="Kilne orb"]')).toBeTruthy();
    expect(container.textContent).not.toContain("Expand voice mode");

    // 4. Mic grant completes -> Listening in the same full-size orb view
    await act(async () => {
      micGate.resolve(true);
      await Promise.resolve();
    });
    await vi.waitFor(() =>
      expect(container.querySelector('[role="dialog"]')?.textContent).toContain("Listening"),
    );
    expect(talkFixture.sent.filter((frame) => frame.type === "start")).toHaveLength(1);

    // 5. Back to T3 keeps Talk active; Open rejoins without duplicate sessions; End Talk disconnects audio only
    const collapseBtn = [...container.querySelectorAll("button")].find(
      (btn) => btn.getAttribute("aria-label") === "Back to Kilne",
    );
    await act(async () => collapseBtn?.click());
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    expect(talkFixture.room.disconnects).toBe(0);
    expect(getMobileTalkSnapshot().state.phase).toBe("listening");

    const rejoinBtn = [...container.querySelectorAll("button")].find(
      (btn) => btn.getAttribute("aria-label") === "Open Kilne. Listening",
    );
    expect(rejoinBtn).toBeDefined();
    await act(async () => rejoinBtn?.click());
    expect(container.querySelector('[role="dialog"]')?.textContent).toContain("Listening");
    expect(createSuperbotTalkPorts).toHaveBeenCalledTimes(1);
    expect(talkFixture.sent.filter((frame) => frame.type === "start")).toHaveLength(1);

    const endTalkBtn = [
      ...container.querySelectorAll<HTMLButtonElement>('[role="dialog"] button'),
    ].find((btn) => btn.getAttribute("aria-label") === "End Talk");
    expect(endTalkBtn).toBeDefined();
    await act(async () => endTalkBtn?.click());
    expect(talkFixture.room.disconnects).toBe(1);
    // Persistent Superbot screen stays open after End Talk with Talk off + composer + Start Talk.
    expect(container.querySelector('[role="dialog"]')).toBeTruthy();
    expect(container.querySelector('[role="dialog"]')?.textContent).toContain("Talk off");
    expect(container.querySelector('[role="dialog"] button[aria-label="Start Talk"]')).toBeTruthy();
    expect(
      container.querySelector('[role="dialog"] input[aria-label="Message Kilne"]'),
    ).toBeTruthy();
  });

  it("renders only clean You / Superbot / named work-thread speech through the actual iOS entry point when synthetic raw Markdown, file:/// links, and audit reports exist", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const SYNTH_WORKER_THREAD = ThreadId.make("thread-synth-worker");
    const talkFixture = createMockTalkPorts();
    vi.mocked(createSuperbotTalkPorts).mockReturnValue(talkFixture.ports);

    const serverConfig = {
      settings: {
        superbotThreadId: SUPERBOT_THREAD,
        voiceRouterThreadId: SUPERBOT_THREAD,
        liveKitVoice: { geminiVoice: "" },
        projectSettingsOverrides: {},
        providerInstances: {},
        providers: {},
      },
      providers: [
        {
          instanceId: MODEL_SELECTION.instanceId,
          driver: "codex",
          enabled: true,
          status: "ready",
          models: [{ slug: MODEL_SELECTION.model, name: "GPT 6.2", isDefault: true }],
        },
      ],
      environment: {
        capabilities: {
          voiceRealtime: true,
          liveKitVoiceRuntime: true,
        },
      },
    } as unknown as ServerConfig;

    const superbotShell = {
      environmentId: ENV,
      id: SUPERBOT_THREAD,
      projectId: PROJECT,
      title: "Internal Router Thread Name",
      archivedAt: null,
      deletedAt: null,
      updatedAt: "2026-12-01T12:00:00.000Z",
      providerInstanceId: ProviderInstanceId.make("codex"),
      modelSelection: MODEL_SELECTION,
      latestRun: null,
      runtime: null,
      hasPendingApprovals: false,
      hasPendingUserInput: false,
      lineage: { kind: "root" },
    };
    const workerShell = {
      environmentId: ENV,
      id: SYNTH_WORKER_THREAD,
      projectId: PROJECT,
      title: "Synthetic layout worker",
      archivedAt: null,
      deletedAt: null,
      updatedAt: "2026-12-01T12:01:00.000Z",
      providerInstanceId: ProviderInstanceId.make("codex"),
      modelSelection: MODEL_SELECTION,
      latestRun: {
        runId: RunId.make("run-worker-1"),
        status: "running",
        requestedAt: "2026-12-01T12:00:10.000Z",
        startedAt: "2026-12-01T12:00:12.000Z",
        completedAt: null,
        assistantMessageId: null,
      },
      runtime: {
        status: "running",
        activeRunId: RunId.make("run-worker-1"),
        providerInstanceId: ProviderInstanceId.make("codex"),
        providerName: "Codex",
        lastError: null,
      },
      hasPendingApprovals: false,
      hasPendingUserInput: false,
      lineage: { kind: "root" },
    };

    vi.mocked(useProjects).mockReturnValue([
      {
        environmentId: ENV,
        id: PROJECT,
        title: "synth-app",
        workspaceRoot: "/workspace/synth-app",
        archivedAt: null,
        updatedAt: "2026-12-01T12:00:00.000Z",
      },
    ] as unknown as ReturnType<typeof useProjects>);
    vi.mocked(useServerConfigs).mockReturnValue(new Map([[ENV, serverConfig]]));
    vi.mocked(useEnvironmentServerConfig).mockReturnValue(serverConfig);
    vi.mocked(useThreadShells).mockReturnValue([
      superbotShell,
      workerShell,
    ] as unknown as ReturnType<typeof useThreadShells>);
    vi.mocked(useEnvironmentScope).mockImplementation(
      (_envId, scope) =>
        scope === AuthOrchestrationReadScope || scope === AuthOrchestrationOperateScope,
    );
    vi.mocked(usePreparedConnection).mockReturnValue({
      client: {},
      connection: { phase: "connected", error: null, traceId: null },
    } as unknown as ReturnType<typeof usePreparedConnection>);

    vi.mocked(useEnvironmentThread).mockImplementation((_envId, threadId) => {
      if (threadId === SUPERBOT_THREAD) {
        return {
          status: "live",
          error: Option.none(),
          data: Option.some({
            messages: [
              {
                id: MessageId.make("synth-u-1"),
                role: "user",
                text: "Check /Users/dev/synth/app.ts and `const retries = 3`.",
                streaming: false,
                createdBy: "user",
                creationSource: "web",
                createdAt: "2026-12-01T12:00:01.000Z",
              },
              {
                id: MessageId.make("synth-sb-1"),
                role: "assistant",
                text: "Retry count is `3` and I asked Synthetic layout worker to check spacing.",
                streaming: false,
                createdBy: "agent",
                creationSource: "web",
                createdAt: "2026-12-01T12:00:02.000Z",
              },
              {
                id: MessageId.make("synth-raw-report"),
                role: "assistant",
                text: [
                  "## Synthetic Audit Report",
                  "Verified [Widget.tsx](file:///Users/dev/synth/Widget.tsx).",
                  "- **Audit:** environmentId: env-mini, runId: run:99887766",
                ].join("\n"),
                streaming: false,
                createdBy: "agent",
                creationSource: "web",
                createdAt: "2026-12-01T12:00:03.000Z",
              },
              {
                id: MessageId.make("synth-watchdog-mcp"),
                role: "user",
                text: "Watchdog ping for thread:synth-1",
                streaming: false,
                createdBy: "agent",
                creationSource: "mcp",
                createdAt: "2026-12-01T12:00:04.000Z",
              },
              {
                id: MessageId.make("synth-explicit-worker"),
                role: "assistant",
                text: "Raw execution dump never shown",
                streaming: false,
                createdBy: "agent",
                creationSource: "web",
                createdAt: "2026-12-01T12:00:05.000Z",
                superbotConversation: {
                  version: 1,
                  kind: "t3bot_reply",
                  text: "Bottom spacing clears the home indicator cleanly.",
                  source: {
                    environmentId: ENV,
                    threadId: SYNTH_WORKER_THREAD,
                    label: "Synthetic layout worker",
                    capturedAt: "2026-12-01T12:00:05.000Z",
                  },
                  executionMessageId: MessageId.make("exec-w-1"),
                },
              },
            ],
            visibleTurnItems: [],
            runs: [],
            runtimeRequests: [],
          }),
        } as unknown as ReturnType<typeof useEnvironmentThread>;
      }
      if (threadId === SYNTH_WORKER_THREAD) {
        return {
          status: "live",
          error: Option.none(),
          data: Option.some({
            messages: [
              {
                id: MessageId.make("worker-mcp-noise"),
                role: "user",
                text: "Unrelated MCP workflow ping.",
                streaming: false,
                runId: RunId.make("run-unrelated-mcp"),
                createdBy: "agent",
                creationSource: "mcp",
                createdAt: "2026-12-01T12:00:06.000Z",
              },
              {
                id: MessageId.make("worker-mcp-reply"),
                role: "assistant",
                text: "Unrelated MCP reply that must not leak.",
                streaming: false,
                runId: RunId.make("run-unrelated-mcp"),
                createdBy: "agent",
                creationSource: "web",
                createdAt: "2026-12-01T12:00:07.000Z",
              },
            ],
            visibleTurnItems: [
              {
                item: {
                  id: "w-file-1",
                  type: "file_change",
                  fileName: "apps/mobile/src/SyntheticWidget.tsx",
                  additions: 10,
                  deletions: 2,
                  updatedAt: "2026-12-01T12:00:08.000Z",
                },
              },
              {
                item: {
                  id: "w-cmd-1",
                  type: "command_execution",
                  input: "vp test run src/features/superbot/",
                  exitCode: 0,
                  output: "All synthetic checks passed",
                  updatedAt: "2026-12-01T12:00:09.000Z",
                },
              },
              {
                item: {
                  id: "w-raw-assistant",
                  type: "assistant_message",
                  text: "## Worker Dump\n[SyntheticWidget.tsx](file:///Users/dev/synth/SyntheticWidget.tsx)",
                  updatedAt: "2026-12-01T12:00:10.000Z",
                },
              },
            ],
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

    const draftShell = {
      environmentId: ENV,
      id: DRAFT_THREAD,
      projectId: PROJECT,
      title: "",
      isDraft: true,
      archivedAt: null,
      deletedAt: null,
      updatedAt: "2026-12-01T12:00:00.000Z",
      providerInstanceId: ProviderInstanceId.make("codex"),
      modelSelection: MODEL_SELECTION,
      latestRun: null,
      runtime: null,
      hasPendingApprovals: false,
      hasPendingUserInput: false,
      lineage: { kind: "root" },
    };

    const editorRef = {
      current: {
        flushPendingInput: vi.fn(),
        focus: vi.fn(),
        blur: vi.fn(),
      } as unknown as ComposerEditorHandle,
    };

    const container = document.createElement("div");
    const root = createRoot(container);
    using _cleanup = {
      [Symbol.dispose]: () => {
        stopMobileTalk();
        act(() => root.unmount());
      },
    };

    await act(async () => {
      root.render(
        <RegistryContext.Provider value={appAtomRegistry}>
          <ThreadComposer
            isDraft
            draftKey={newTaskDraftKey("thread-composer-synth-transcript-test")}
            canOperateThread
            reportedModelSelection={MODEL_SELECTION}
            editorRef={editorRef}
            placeholder="Ask anything"
            contentMaxWidth={420}
            connectionState="connected"
            environmentLabel="Mac mini"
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
            projectCwd="/workspace/synth-app"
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
            onResumeQueue={null}
            onSendMessage={vi.fn(async () => null)}
            onShowUsageLimits={vi.fn()}
            canSwitchProvider
            queuedEdit={null}
          />
        </RegistryContext.Provider>,
      );
    });

    // Tap the actual iOS New Thread/New Chat Open Superbot button
    const openBtn = [...container.querySelectorAll("button")].find(
      (btn) => btn.getAttribute("aria-label") === "Open Kilne",
    );
    expect(openBtn).toBeDefined();
    await act(async () => openBtn?.click());

    const dialog = container.querySelector('[role="dialog"]');
    expect(dialog).toBeTruthy();

    // 1. Clean three-speaker labels & text appear verbatim (You, Superbot, Synthetic layout worker)
    expect(dialog?.textContent).toContain("You");
    expect(dialog?.textContent).toContain("Check /Users/dev/synth/app.ts and `const retries = 3`.");
    expect(dialog?.textContent).toContain("Kilne");
    expect(dialog?.textContent).toContain(
      "Retry count is `3` and I asked Synthetic layout worker to check spacing.",
    );
    expect(dialog?.textContent).toContain("Synthetic layout worker");
    expect(dialog?.textContent).toContain("Bottom spacing clears the home indicator cleanly.");

    // 2. Zero raw Markdown reports, private file:/// links, server audit IDs, or unattributed MCP leaks
    expect(dialog?.textContent).not.toContain("## Synthetic Audit Report");
    expect(dialog?.textContent).not.toContain("## Worker Dump");
    expect(dialog?.textContent).not.toContain("file:///");
    expect(dialog?.textContent).not.toContain("run:99887766");
    expect(dialog?.textContent).not.toContain("Watchdog ping");
    expect(dialog?.textContent).not.toContain("Unrelated MCP");
    expect(dialog?.textContent).not.toContain("Raw execution dump never shown");

    // 3. Collapsed Thread updates summary describes work compactly; raw execution stays inside expanded detail
    expect(dialog?.textContent).toContain("1 file updated · 1 command");
    expect(dialog?.textContent).not.toContain("vp test run src/features/superbot/");

    const expandFeedBtn = [...dialog!.querySelectorAll("button")].find((btn) =>
      (btn.getAttribute("aria-label") ?? "").startsWith("Thread updates"),
    );
    expect(expandFeedBtn).toBeDefined();
    await act(async () => expandFeedBtn?.click());
    expect(dialog?.textContent).toContain("vp test run src/features/superbot/");
    expect(dialog?.textContent).toContain("Exited 0");
    expect(dialog?.textContent).toContain("SyntheticWidget.tsx");
  });

  it("renders Open Superbot on a new draft thread and binds Talk to superbotThreadIdsByProject[projectId] when legacy global IDs are unset", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const PROJECT_BETA = ProjectId.make("project-beta");
    const SUPERBOT_ALPHA = ThreadId.make("thread-superbot-alpha");
    const SUPERBOT_BETA = ThreadId.make("thread-superbot-beta");
    const talkFixtureAlpha = createMockTalkPorts(undefined, SUPERBOT_ALPHA);
    const talkFixtureBeta = createMockTalkPorts(undefined, SUPERBOT_BETA);
    vi.mocked(createSuperbotTalkPorts)
      .mockReset()
      .mockImplementation((_envId, threadId) =>
        threadId === SUPERBOT_BETA ? talkFixtureBeta.ports : talkFixtureAlpha.ports,
      );

    const serverConfig = {
      settings: {
        superbotThreadId: null,
        voiceRouterThreadId: null,
        superbotThreadIdsByProject: {
          [PROJECT]: SUPERBOT_ALPHA,
          [PROJECT_BETA]: SUPERBOT_BETA,
        },
        liveKitVoice: { geminiVoice: "" },
        projectSettingsOverrides: {},
        providerInstances: {},
        providers: {},
      },
      providers: [
        {
          instanceId: MODEL_SELECTION.instanceId,
          driver: "codex",
          enabled: true,
          status: "ready",
          models: [{ slug: MODEL_SELECTION.model, name: "GPT 6.2", isDefault: true }],
        },
      ],
      environment: {
        capabilities: {
          voiceRealtime: true,
          liveKitVoiceRuntime: true,
        },
      },
    } as unknown as ServerConfig;

    const superbotAlphaShell = {
      environmentId: ENV,
      id: SUPERBOT_ALPHA,
      projectId: PROJECT,
      title: "Superbot · Alpha",
      archivedAt: null,
      deletedAt: null,
      updatedAt: "2026-12-01T12:00:00.000Z",
      providerInstanceId: ProviderInstanceId.make("codex"),
      modelSelection: MODEL_SELECTION,
      latestRun: null,
      runtime: null,
      hasPendingApprovals: false,
      hasPendingUserInput: false,
      lineage: { kind: "root" },
    };
    const superbotBetaShell = {
      ...superbotAlphaShell,
      id: SUPERBOT_BETA,
      projectId: PROJECT_BETA,
      title: "Superbot · Beta",
    };

    const prepared = {} as Option.Option.Value<ReturnType<typeof usePreparedConnection>>;
    vi.mocked(useProjects).mockReturnValue([
      {
        environmentId: ENV,
        id: PROJECT,
        title: "Alpha App",
        workspaceRoot: "/workspace/alpha",
        archivedAt: null,
        updatedAt: "2026-12-01T12:00:00.000Z",
      },
      {
        environmentId: ENV,
        id: PROJECT_BETA,
        title: "Beta App",
        workspaceRoot: "/workspace/beta",
        archivedAt: null,
        updatedAt: "2026-12-01T12:00:00.000Z",
      },
    ] as unknown as ReturnType<typeof useProjects>);
    vi.mocked(useServerConfigs).mockReturnValue(new Map([[ENV, serverConfig]]));
    vi.mocked(useEnvironmentServerConfig).mockReturnValue(serverConfig);
    vi.mocked(useThreadShells).mockReturnValue([
      superbotAlphaShell,
      superbotBetaShell,
    ] as unknown as ReturnType<typeof useThreadShells>);
    vi.mocked(useEnvironmentScope).mockImplementation(
      (environmentId, scope) =>
        environmentId === ENV &&
        (scope === AuthOrchestrationReadScope || scope === AuthOrchestrationOperateScope),
    );
    vi.mocked(usePreparedConnection).mockReturnValue(Option.some(prepared));

    vi.mocked(useEnvironmentThread).mockImplementation((_envId, threadId) => {
      if (threadId === SUPERBOT_ALPHA) {
        return {
          status: "live",
          error: Option.none(),
          data: Option.some({
            messages: [
              {
                id: MessageId.make("alpha-msg-1"),
                role: "assistant",
                text: "Alpha Superbot ready.",
                createdBy: "agent",
                creationSource: "web",
                createdAt: "2026-12-01T12:00:00.000Z",
                streaming: false,
              },
            ],
            visibleTurnItems: [],
            runs: [],
            runtimeRequests: [],
          }),
        } as unknown as ReturnType<typeof useEnvironmentThread>;
      }
      if (threadId === SUPERBOT_BETA) {
        return {
          status: "live",
          error: Option.none(),
          data: Option.some({
            messages: [
              {
                id: MessageId.make("beta-msg-1"),
                role: "assistant",
                text: "Beta Superbot ready.",
                createdBy: "agent",
                creationSource: "web",
                createdAt: "2026-12-01T12:00:01.000Z",
                streaming: false,
              },
            ],
            visibleTurnItems: [],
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

    const draftShell = {
      environmentId: ENV,
      id: DRAFT_THREAD,
      projectId: PROJECT,
      title: "",
      isDraft: true,
      archivedAt: null,
      deletedAt: null,
      updatedAt: "2026-12-01T12:00:00.000Z",
      providerInstanceId: ProviderInstanceId.make("codex"),
      modelSelection: MODEL_SELECTION,
      latestRun: null,
      runtime: null,
      hasPendingApprovals: false,
      hasPendingUserInput: false,
      lineage: { kind: "root" },
    };

    const editorRef = {
      current: {
        flushPendingInput: vi.fn(),
        focus: vi.fn(),
        blur: vi.fn(),
      } as unknown as ComposerEditorHandle,
    };

    const container = document.createElement("div");
    const root = createRoot(container);
    using _cleanup = {
      [Symbol.dispose]: () => {
        stopMobileTalk();
        act(() => root.unmount());
      },
    };

    await act(async () => {
      root.render(
        <RegistryContext.Provider value={appAtomRegistry}>
          <ThreadComposer
            isDraft
            draftKey={newTaskDraftKey("thread-composer-per-project-draft-test")}
            canOperateThread
            reportedModelSelection={MODEL_SELECTION}
            editorRef={editorRef}
            placeholder="Ask anything"
            contentMaxWidth={420}
            connectionState="connected"
            environmentLabel="Mac mini"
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
            projectCwd="/workspace/alpha"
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
            onResumeQueue={null}
            onSendMessage={vi.fn(async () => null)}
            onShowUsageLimits={vi.fn()}
            canSwitchProvider
            queuedEdit={null}
          />
        </RegistryContext.Provider>,
      );
    });

    // Draft button renders (was previously returning null when only superbotThreadIdsByProject was set)
    const openBtn = [...container.querySelectorAll("button")].find(
      (btn) => btn.getAttribute("aria-label") === "Open Kilne",
    );
    expect(openBtn).toBeDefined();
    await act(async () => openBtn?.click());

    await vi.waitFor(() => expect(getMobileTalkSnapshot().state.phase).toBe("listening"));
    expect(getMobileTalkSnapshot().target?.threadId).toBe(SUPERBOT_ALPHA);
    expect(createSuperbotTalkPorts).toHaveBeenCalledWith(ENV, SUPERBOT_ALPHA, expect.anything());
    const dialog = container.querySelector('[role="dialog"]');
    expect(dialog?.textContent).toContain("Alpha Superbot ready.");

    // Switch project inside the full-screen modal to Beta App -> ends Alpha Talk audio and switches to Beta Superbot
    const projectBtn = [...dialog!.querySelectorAll("button")].find((btn) =>
      (btn.getAttribute("aria-label") ?? "").startsWith("Project:"),
    );
    expect(projectBtn).toBeDefined();
    await act(async () => projectBtn?.click());
    const betaOption = [...dialog!.querySelectorAll("button")].find((el) =>
      el.textContent?.includes("Beta App"),
    );
    expect(betaOption).toBeDefined();
    await act(async () => betaOption?.click());

    expect(talkFixtureAlpha.room.disconnects).toBe(1);
    expect(dialog?.textContent).toContain("Beta Superbot ready.");
    expect(dialog?.textContent).not.toContain("Alpha Superbot ready.");

    // Tapping Start Talk starts a new Talk session bound to Beta's dedicated Superbot thread
    const startTalkBtn = dialog?.querySelector<HTMLButtonElement>(
      'button[aria-label="Start Talk"]',
    );
    expect(startTalkBtn).toBeTruthy();
    await act(async () => startTalkBtn?.click());

    await vi.waitFor(() => expect(getMobileTalkSnapshot().state.phase).toBe("listening"));
    expect(getMobileTalkSnapshot().target?.threadId).toBe(SUPERBOT_BETA);
    expect(createSuperbotTalkPorts).toHaveBeenCalledWith(ENV, SUPERBOT_BETA, expect.anything());
  });

  it("resolves per-project superbotThreadIdsByProject on an existing thread when legacy global IDs are unset", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const EXISTING_THREAD = ThreadId.make("thread-existing-work");
    const SUPERBOT_ALPHA = ThreadId.make("thread-superbot-alpha");
    const talkFixture = createMockTalkPorts(undefined, SUPERBOT_ALPHA);
    vi.mocked(createSuperbotTalkPorts).mockReset().mockReturnValue(talkFixture.ports);

    const serverConfig = {
      settings: {
        superbotThreadId: null,
        voiceRouterThreadId: null,
        superbotThreadIdsByProject: {
          [PROJECT]: SUPERBOT_ALPHA,
        },
        liveKitVoice: { geminiVoice: "" },
        projectSettingsOverrides: {},
        providerInstances: {},
        providers: {},
      },
      providers: [
        {
          instanceId: MODEL_SELECTION.instanceId,
          driver: "codex",
          enabled: true,
          status: "ready",
          models: [{ slug: MODEL_SELECTION.model, name: "GPT 6.2", isDefault: true }],
        },
      ],
      environment: {
        capabilities: {
          voiceRealtime: true,
          liveKitVoiceRuntime: true,
        },
      },
    } as unknown as ServerConfig;

    const superbotShell = {
      environmentId: ENV,
      id: SUPERBOT_ALPHA,
      projectId: PROJECT,
      title: "Superbot · Alpha",
      archivedAt: null,
      deletedAt: null,
      updatedAt: "2026-12-01T12:00:00.000Z",
      providerInstanceId: ProviderInstanceId.make("codex"),
      modelSelection: MODEL_SELECTION,
      latestRun: null,
      runtime: null,
      hasPendingApprovals: false,
      hasPendingUserInput: false,
      lineage: { kind: "root" },
    };
    const existingShell = {
      ...superbotShell,
      id: EXISTING_THREAD,
      title: "Fix mobile composer",
    };

    const prepared = {} as Option.Option.Value<ReturnType<typeof usePreparedConnection>>;
    vi.mocked(useProjects).mockReturnValue([
      {
        environmentId: ENV,
        id: PROJECT,
        title: "Alpha App",
        workspaceRoot: "/workspace/alpha",
        archivedAt: null,
        updatedAt: "2026-12-01T12:00:00.000Z",
      },
    ] as unknown as ReturnType<typeof useProjects>);
    vi.mocked(useServerConfigs).mockReturnValue(new Map([[ENV, serverConfig]]));
    vi.mocked(useEnvironmentServerConfig).mockReturnValue(serverConfig);
    vi.mocked(useThreadShells).mockReturnValue([
      superbotShell,
      existingShell,
    ] as unknown as ReturnType<typeof useThreadShells>);
    vi.mocked(useEnvironmentScope).mockImplementation(
      (environmentId, scope) =>
        environmentId === ENV &&
        (scope === AuthOrchestrationReadScope || scope === AuthOrchestrationOperateScope),
    );
    vi.mocked(usePreparedConnection).mockReturnValue(Option.some(prepared));

    const editorRef = {
      current: {
        flushPendingInput: vi.fn(),
        focus: vi.fn(),
        blur: vi.fn(),
      } as unknown as ComposerEditorHandle,
    };

    const container = document.createElement("div");
    const root = createRoot(container);
    using _cleanup = {
      [Symbol.dispose]: () => {
        stopMobileTalk();
        act(() => root.unmount());
      },
    };

    await act(async () => {
      root.render(
        <RegistryContext.Provider value={appAtomRegistry}>
          <ThreadComposer
            isDraft={false}
            draftKey={newTaskDraftKey("thread-composer-per-project-existing-test")}
            canOperateThread
            reportedModelSelection={MODEL_SELECTION}
            editorRef={editorRef}
            placeholder="Reply"
            contentMaxWidth={420}
            connectionState="connected"
            environmentLabel="Mac mini"
            selectedThread={
              existingShell as unknown as Parameters<typeof ThreadComposer>[0]["selectedThread"]
            }
            hasCompactableConversation={false}
            offersSideChat={false}
            serverConfig={serverConfig}
            queueCount={0}
            activeThreadBusy={false}
            redirectsApproval={false}
            canStopThread={false}
            environmentId={ENV}
            projectCwd="/workspace/alpha"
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
            onResumeQueue={null}
            onSendMessage={vi.fn(async () => null)}
            onShowUsageLimits={vi.fn()}
            canSwitchProvider
            queuedEdit={null}
          />
        </RegistryContext.Provider>,
      );
    });

    const talkBtn = [...container.querySelectorAll("button")].find(
      (btn) => btn.getAttribute("aria-label") === "Talk to Superbot · Alpha. Stopped",
    );
    expect(talkBtn).toBeDefined();
    expect(
      [...container.querySelectorAll("button")].find(
        (btn) => btn.getAttribute("aria-label") === "Why Talk is unavailable",
      ),
    ).toBeUndefined();

    await act(async () => talkBtn?.click());
    await vi.waitFor(() => expect(getMobileTalkSnapshot().state.phase).toBe("listening"));
    expect(getMobileTalkSnapshot().target?.threadId).toBe(SUPERBOT_ALPHA);
    expect(createSuperbotTalkPorts).toHaveBeenCalledWith(ENV, SUPERBOT_ALPHA, expect.anything());
    expect(Dialog.alert).not.toHaveBeenCalled();
  });
});
