import type { ReactNode } from "react";
import { act, useLayoutEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("@react-navigation/native", () => ({
  useNavigation: () => ({ dispatch: navigate }),
  StackActions: { push: (name: string, params: unknown) => ({ name, params }) },
}));
const navigate = vi.hoisted(() => vi.fn());
vi.mock("../../keyboard/useSoftKeyboardShowing", () => ({ useSoftKeyboardShowing: () => false }));
vi.mock("../SuperbotTaskPickerSection", () => ({
  SuperbotTaskPickerSection: ({
    watchableThreads,
    onSelectWatchedKey,
  }: {
    watchableThreads: ReadonlyArray<{ environmentId: EnvironmentId; id: ThreadId; title: string }>;
    onSelectWatchedKey: (key: string) => void;
  }) =>
    watchableThreads.map((thread) => (
      <button
        key={thread.id}
        onClick={() => onSelectWatchedKey(scopedThreadKey(thread.environmentId, thread.id))}
      >
        Watch {thread.title}
      </button>
    )),
}));
vi.mock("../../../components/ui/ListChoiceRow", () => ({ ListChoiceRow: () => null }));
vi.mock("../../../state/threads", () => ({
  useEnvironmentThread: vi.fn(() => ({
    status: "live",
    error: Option.none(),
    data: Option.none(),
  })),
}));
vi.mock("../../../state/server", () => ({ serverEnvironment: {} }));
vi.mock("../../../lib/clock", () => ({ useNowMinuteMs: () => 1 }));
vi.mock("../../../lib/uuid", () => ({ uuidv4: () => "uuid-1" }));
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
      ["env-mini", { connection: { phase: "connected", error: null, traceId: null } }],
    ]),
  }),
}));
vi.mock("../../../state/thread-model-selection", () => ({
  selectThreadModel: vi.fn(),
}));
vi.mock("../../../state/use-composer-attachment-actions", () => ({
  useComposerAttachmentActions: () => ({
    onPickDraftMedia: vi.fn(async () => undefined),
    onPickDraftFiles: vi.fn(async () => undefined),
  }),
}));
vi.mock("../../../components/ComposerAttachmentStrip", () => ({
  ComposerAttachmentStrip: () => null,
}));
vi.mock("../../threads/ComposerAttachmentButton", () => ({
  ComposerAttachmentButton: (props: { disabled?: boolean; onPickMedia?: () => void }) => (
    <button aria-label="Add attachment" disabled={props.disabled} onClick={props.onPickMedia}>
      +
    </button>
  ),
}));
vi.mock("react-native-reanimated", () => ({
  default: { View: ({ children }: { children?: ReactNode }) => <div>{children}</div> },
  Easing: { cubic: (t: number) => t, inOut: (fn: (t: number) => number) => fn },
  ReduceMotion: { System: "system" },
  cancelAnimation: () => undefined,
  useAnimatedStyle: () => ({}),
  useReducedMotion: () => false,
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
  Platform: { OS: "ios" },
  KeyboardAvoidingView: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  Modal: ({
    children,
    visible,
    onDismiss,
  }: {
    children: ReactNode;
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
  View: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  ScrollView: ({ children }: { children: ReactNode }) => <div>{children}</div>,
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
    children: ReactNode;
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
      onClick={props.onPress}
    >
      {props.children}
    </button>
  ),
}));
vi.mock("react-native-safe-area-context", () => ({
  SafeAreaView: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock("../../../components/ui/Button", () => ({
  Button: ({
    label,
    accessibilityLabel,
    onPress,
  }: {
    label: string;
    accessibilityLabel?: string;
    onPress: () => void;
  }) => (
    <button aria-label={accessibilityLabel} onClick={onPress}>
      {label}
    </button>
  ),
}));
vi.mock("./voiceModeVendor", () => ({
  hasVoiceModeVendor: vi.fn(() => false),
  VoiceModeComposerVendor: ({
    attachmentControl,
    canSend,
    onSend,
    text,
  }: VoiceModeComposerProps) => (
    <div>
      {attachmentControl}
      <button disabled={!canSend} onClick={onSend}>
        Send {text}
      </button>
    </div>
  ),
  VoiceModeVendor: ({ phase, caption, onInterrupt, appearance }: VoiceModeVendorProps) => (
    <button onClick={onInterrupt}>
      Fixture {appearance} · {phase} · {caption}
    </button>
  ),
}));
vi.mock("../../../components/ui/AppActivityIndicator", () => ({
  AppActivityIndicator: () => <span data-testid="activity-indicator" />,
}));
vi.mock("../../../components/ui/AppSymbol", () => ({
  SymbolView: ({ name }: { name: string }) => <span data-icon={name} />,
}));
vi.mock("../../../components/ui/Dialog", () => ({ alert: vi.fn() }));
vi.mock("../../../components/ui/useAndroidControlSizing", () => ({
  useAndroidControlSizing: () => ({ scale: 1 }),
}));
vi.mock("../../../state/entities", () => ({
  useServerConfigs: vi.fn(),
  useThreadShells: vi.fn(),
  useThreadShell: () => null,
  useEnvironmentServerConfig: vi.fn(),
  useProjects: () => [],
}));
vi.mock("../../../state/session", () => ({
  useEnvironmentScope: vi.fn(),
  usePreparedConnection: vi.fn(),
}));
vi.mock("../../../state/thread-outbox", () => ({
  enqueueThreadOutboxMessage: vi.fn(),
}));
const talkVerification = vi.hoisted(() => ({ verified: false }));
vi.mock("../SuperbotRouteScreen", () => ({
  get LIVE_TALK_VERIFIED() {
    return talkVerification.verified;
  },
}));
vi.mock("./liveKitTalkRoom", () => ({ liveKitTalkAvailable: () => true }));
vi.mock("./superbotTalkPorts", () => ({ createSuperbotTalkPorts: vi.fn() }));
vi.mock("../../../components/ui/AppText", () => ({
  AppText: ({
    children,
    accessibilityLiveRegion,
    accessibilityRole,
  }: {
    children: ReactNode;
    accessibilityLiveRegion?: string;
    accessibilityRole?: string;
  }) => (
    <p role={accessibilityRole ?? (accessibilityLiveRegion ? "status" : undefined)}>{children}</p>
  ),
}));
vi.mock("../../../components/ui/ListSection", () => ({
  ListSection: ({ children, footer }: { children: ReactNode; footer?: string }) => (
    <section>
      {children}
      <footer>{footer}</footer>
    </section>
  ),
}));
vi.mock("../../../components/ui/IconButton", () => ({
  IconButton: (props: {
    icon: string;
    accessibilityLabel: string;
    disabled?: boolean;
    onPress?: () => void;
  }) => (
    <button
      aria-label={props.accessibilityLabel}
      data-icon={props.icon}
      disabled={props.disabled}
      onClick={props.onPress}
    />
  ),
}));

import {
  createMemoryRealtimeConversationStorage,
  openRealtimeConversationRecord,
  type RealtimeLiveKitRoomInput,
  type RealtimeVoiceSocket,
} from "@t3tools/client-runtime/voice-conversation";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  EnvironmentId,
  MessageId,
  type ModelSelection,
  ProviderInstanceId,
  type ServerConfig,
  ThreadId,
} from "@t3tools/contracts";
import { createSuperbotThreeSpeakerFixture } from "@t3tools/shared/superbotConversationFixtures";
import type { SuperbotProjectionSourceMessage } from "@t3tools/shared/superbotConversationProjection";
import * as Option from "effect/Option";
import * as DateTime from "effect/DateTime";

import { appAtomRegistry } from "../../../state/atom-registry";
import {
  useEnvironmentServerConfig,
  useServerConfigs,
  useThreadShells,
} from "../../../state/entities";
import { scopedThreadKey } from "../../../lib/scopedEntities";
import { useEnvironmentThread } from "../../../state/threads";
import { newTaskDraftKey } from "../../../state/new-task-draft-key";
import { useEnvironmentScope, usePreparedConnection } from "../../../state/session";
import { enqueueThreadOutboxMessage } from "../../../state/thread-outbox";
import { composerDraftsAtom, getComposerDraftSnapshot } from "../../../state/use-composer-drafts";
import { alert } from "../../../components/ui/Dialog";
import type { CombinedVoiceComposer } from "./ComposerTalkVoiceMode";
import { ComposerTalkBanner, ComposerTalkButton } from "./ComposerTalkButton";
import {
  getMobileTalkSnapshot,
  registerMobileTalkBeforeStart,
  startMobileTalk,
  stopMobileTalk,
} from "./mobileTalkSession";
import { SuperbotTalkControl } from "./SuperbotTalkControl";
import type { SuperbotTalkPorts, SuperbotTalkTarget } from "./superbotTalkConversation";
import { createSuperbotTalkPorts } from "./superbotTalkPorts";
import {
  hasVoiceModeVendor,
  type VoiceModeComposerProps,
  type VoiceModeVendorProps,
} from "./voiceModeVendor";

const ENV = EnvironmentId.make("env-mini");
const THREAD = ThreadId.make("thread-a");
const TARGET: SuperbotTalkTarget = {
  environmentId: ENV,
  threadId: THREAD,
  modelSelection: {
    instanceId: ProviderInstanceId.make("codex"),
    model: "gpt-6.2-sol",
  } as ModelSelection,
};

/**
 * Synthetic providers for the entry point: a `/ws/voice-realtime` socket that grants a hosted
 * LiveKit room and a provider session, and a LiveKit room that joins at once.
 */
function syntheticPorts() {
  const room = { input: null as RealtimeLiveKitRoomInput | null, disconnects: 0 };
  const sent: Array<{ readonly type: string }> = [];
  const socket: RealtimeVoiceSocket & { receive: (frame: object) => void } = {
    readyState: 1,
    bufferedAmount: 0,
    onopen: null,
    onmessage: null,
    onerror: null,
    onclose: null,
    send: (data) => {
      const command = JSON.parse(data) as { type: string };
      sent.push(command);
      if (command.type !== "start") return;
      queueMicrotask(() => {
        socket.receive({
          type: "room-ready",
          url: "wss://superbot-fixture.livekit.cloud",
          token: "room-scoped.fixture.jwt",
          threadId: THREAD,
          inputTrack: "t3-voice-input",
          outputTrack: "t3-voice-output",
          attemptId: "mt-id-1",
          effectiveTransport: "livekit",
        });
        socket.receive({ type: "provider-event", event: { type: "session.created" } });
      });
    },
    close: () => undefined,
    receive: (frame) => socket.onmessage?.({ data: JSON.stringify(frame) }),
  };
  let ids = 0;
  const ports: SuperbotTalkPorts = {
    environmentId: ENV,
    requestMicrophone: vi.fn(async () => true),
    mediaSocketUrl: async () => "wss://env.example/ws/voice-realtime?wsTicket=one-use",
    createSocket: () => {
      queueMicrotask(() => socket.onopen?.());
      return socket;
    },
    connectRoom: async (input) => {
      room.input = input;
      input.onConnected();
      return { disconnect: () => void (room.disconnects += 1), fenceOutput: () => undefined };
    },
    record: openRealtimeConversationRecord(createMemoryRealtimeConversationStorage(), "t", () => 1),
    newId: () => `id-${++ids}`,
  };
  return { ports, room, socket, sent };
}

/** A spoken turn whose reply the chat answered and the room is now playing. */
function replyPlaying(socket: { receive: (frame: object) => void }) {
  const event = (body: object) => socket.receive({ type: "provider-event", event: body });
  event({ type: "input_audio_buffer.committed", item_id: "u-1" });
  event({
    type: "conversation.item.input_audio_transcription.completed",
    item_id: "u-1",
    transcript: "Status?",
  });
  socket.receive({
    type: "receipt",
    operationId: "mo-id-2",
    runId: "run:1",
    status: "running",
    threadId: THREAD,
  });
  socket.receive({
    type: "result",
    operationId: "mo-id-2",
    sourceRunId: "run:1",
    resultId: "voice-result:run:1",
    threadId: THREAD,
    threadTitle: "Chat A",
    status: "completed",
    text: "Green.",
  });
  event({
    type: "response.created",
    response: { id: "r-1", metadata: { t3: "say", t3ResultId: "voice-result:run:1" } },
  });
  event({ type: "t3.audio.accepted", response_id: "r-1", item_id: "a-1" });
  event({
    type: "response.audio_transcript.delta",
    response_id: "r-1",
    item_id: "a-1",
    delta: "Green.",
  });
}

async function mount(element: ReactNode) {
  const container = document.createElement("div");
  const root = createRoot(container);
  await act(async () => root.render(element));
  return {
    container,
    button: () => container.querySelector("button")!,
    status: () => container.querySelector("[role=status]")?.textContent,
    unmount: () => act(() => root.unmount()),
  };
}

describe("SuperbotTalkControl", () => {
  it("walks the entry point through connecting, listening, speaking and stop", async () => {
    const synthetic = syntheticPorts();
    const view = await mount(
      <SuperbotTalkControl
        target={TARGET}
        targetTitle="Chat A"
        block={null}
        createPorts={() => synthetic.ports}
      />,
    );
    expect(view.button().getAttribute("aria-label")).toBe("Talk to Chat A. Stopped");

    await act(async () => view.button().click());
    await vi.waitFor(() => expect(view.status()).toBe("Listening"));
    expect(view.button().getAttribute("aria-label")).toBe("Stop talking to Chat A. Listening");

    await act(async () => replyPlaying(synthetic.socket));
    expect(view.status()).toBe("Speaking");
    expect(synthetic.sent.find((command) => command.type === "submit")).toMatchObject({
      threadId: THREAD,
      modelSelection: TARGET.modelSelection,
    });

    await act(async () => view.button().click());
    expect(view.status()).toBe("Stopped");
    expect(synthetic.sent.map((command) => command.type)).toEqual(
      expect.arrayContaining(["interrupt", "stop"]),
    );
    expect(synthetic.room.disconnects).toBe(1);
    view.unmount();
  });

  it("releases the room when the chat's control unmounts mid-session", async () => {
    const synthetic = syntheticPorts();
    const view = await mount(
      <SuperbotTalkControl
        target={TARGET}
        targetTitle="Chat A"
        block={null}
        createPorts={() => synthetic.ports}
      />,
    );
    await act(async () => view.button().click());
    await vi.waitFor(() => expect(view.status()).toBe("Listening"));
    view.unmount();
    expect(synthetic.room.disconnects).toBe(1);
    expect(synthetic.sent.at(-1)).toEqual({ type: "stop" });
  });

  it("shares composer Talk state and waits for dictation release before opening the socket", async () => {
    const composing = syntheticPorts();
    const dictationReleased = Promise.withResolvers<void>();
    const cancelDictation = vi.fn(() => dictationReleased.promise);
    const unregister = registerMobileTalkBeforeStart(cancelDictation);
    const view = await mount(
      <SuperbotTalkControl target={TARGET} targetTitle="Chat A" block={null} createPorts={null} />,
    );
    try {
      await act(async () => {
        startMobileTalk({ target: TARGET, targetTitle: "Chat A", ports: composing.ports });
      });
      expect(cancelDictation).toHaveBeenCalledOnce();
      expect(composing.sent).toEqual([]);
      expect(view.status()).toBe("Connecting…");

      await act(async () => {
        dictationReleased.resolve();
      });
      expect(view.status()).toBe("Listening");
      expect(composing.sent[0]).toMatchObject({ type: "start", threadId: THREAD });

      await act(async () => view.button().click());
      expect(view.status()).toBe("Stopped");
      expect(composing.room.disconnects).toBe(1);
    } finally {
      unregister();
      view.unmount();
    }
  });

  it("keeps Talk disabled, never building ports, when it is blocked", async () => {
    const createPorts = vi.fn(() => syntheticPorts().ports);
    const view = await mount(
      <SuperbotTalkControl
        target={TARGET}
        targetTitle="Chat A"
        block="Talk stays off until it's verified on a real iPhone build and voice route."
        createPorts={createPorts}
      />,
    );
    expect(view.button().disabled).toBe(true);
    await act(async () => view.button().click());
    expect(createPorts).not.toHaveBeenCalled();
    expect(view.container.querySelector("footer")?.textContent).toContain(
      "verified on a real iPhone",
    );
    view.unmount();
  });
});

function composerFixture({
  canOperate = true,
  canRead = true,
  hasDedicatedThread = true,
  verified = true,
  isDraft = true,
  composer,
  onBeforeOpen,
  portsOverride,
}: {
  canOperate?: boolean;
  canRead?: boolean;
  hasDedicatedThread?: boolean;
  verified?: boolean;
  isDraft?: boolean;
  composer?: CombinedVoiceComposer;
  onBeforeOpen?: () => void | Promise<void>;
  portsOverride?: Partial<SuperbotTalkPorts>;
} = {}) {
  // The React test project compiles __DEV__ to false.
  talkVerification.verified = verified;
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const config = {
    environment: { capabilities: { voiceRealtime: true, liveKitVoiceRuntime: true } },
    providers: [{ instanceId: TARGET.modelSelection.instanceId, enabled: true, status: "ready" }],
    settings: { superbotThreadId: THREAD, liveKitVoice: { geminiVoice: "" } },
  } as unknown as ServerConfig;
  const dedicated = {
    id: THREAD,
    environmentId: ENV,
    title: "Chat A",
    updatedAt: "2026-11-29T18:00:00.000Z",
    archivedAt: null,
    deletedAt: null,
    lineage: { kind: "root" },
    modelSelection: TARGET.modelSelection,
  } as unknown as ReturnType<typeof useThreadShells>[number];
  const regular = { ...dedicated, id: ThreadId.make("regular-task"), title: "Regular task" };
  const draftThreadId = ThreadId.make("draft-task");
  const prepared = {} as Option.Option.Value<ReturnType<typeof usePreparedConnection>>;
  const synthetic = syntheticPorts();
  const effectivePorts: SuperbotTalkPorts = portsOverride
    ? { ...synthetic.ports, ...portsOverride }
    : synthetic.ports;
  vi.mocked(useEnvironmentScope).mockImplementation(
    (environmentId, scope) =>
      environmentId === ENV &&
      ((scope === AuthOrchestrationReadScope && canRead) ||
        (scope === AuthOrchestrationOperateScope && canOperate)),
  );
  vi.mocked(usePreparedConnection).mockReturnValue(Option.some(prepared));
  vi.mocked(useServerConfigs).mockReturnValue(new Map([[ENV, config]]));
  vi.mocked(useEnvironmentServerConfig).mockReturnValue(config);
  vi.mocked(useThreadShells).mockReturnValue(hasDedicatedThread ? [regular, dedicated] : [regular]);
  vi.mocked(createSuperbotTalkPorts).mockReset().mockReturnValue(effectivePorts);
  vi.mocked(enqueueThreadOutboxMessage).mockClear();
  vi.mocked(alert).mockClear();
  return {
    ...synthetic,
    effectivePorts,
    prepared,
    regular,
    element: (
      <>
        <ComposerTalkButton
          environmentId={ENV}
          serverConfig={config}
          connected
          isDraft={isDraft}
          onBeforeOpen={onBeforeOpen}
        />
        <ComposerTalkBanner
          environmentId={ENV}
          isDraft={isDraft}
          {...(composer
            ? { composer, threadId: THREAD }
            : isDraft
              ? { threadId: draftThreadId }
              : {})}
        />
      </>
    ),
    cleanup: () => {
      act(stopMobileTalk);
      talkVerification.verified = false;
      vi.mocked(hasVoiceModeVendor).mockReturnValue(false);
      vi.unstubAllGlobals();
    },
  };
}

describe("ComposerTalkButton on a new task draft (iOS one-tap Open entry)", () => {
  it.each([
    { text: "", stopFromBanner: false },
    { text: "Keep this unsent", stopFromBanner: true },
  ])(
    "replaces waveform with 01 Open glyph, immediately opens full-size orb view, preserves draft '$text', and stops cleanly",
    async ({ text, stopFromBanner }) => {
      const onBeforeOpen = vi.fn();
      const fixture = composerFixture({ onBeforeOpen });
      vi.mocked(hasVoiceModeVendor).mockReturnValue(true);
      using _fixture = { [Symbol.dispose]: fixture.cleanup };
      const draftKey = newTaskDraftKey("composer-talk-test");
      const previousDrafts = appAtomRegistry.get(composerDraftsAtom);
      using _drafts = {
        [Symbol.dispose]: () => appAtomRegistry.set(composerDraftsAtom, previousDrafts),
      };
      const draft = { ...getComposerDraftSnapshot(draftKey), text };
      appAtomRegistry.set(composerDraftsAtom, { ...previousDrafts, [draftKey]: draft });
      const view = await mount(fixture.element);
      using _view = { [Symbol.dispose]: view.unmount };

      const openGlyph = view.button().querySelector('[data-testid="superbot-open-glyph"]');
      expect(openGlyph).toBeTruthy();
      expect(openGlyph?.querySelectorAll("path")).toHaveLength(2);
      expect(view.button().querySelector("[data-icon=waveform]")).toBeNull();
      expect(view.button().getAttribute("aria-label")).toBe("Open Kilne");
      expect(view.button().disabled).toBe(false);

      await act(async () => view.button().click());
      expect(onBeforeOpen).toHaveBeenCalledOnce();
      expect(getMobileTalkSnapshot().target).toEqual(TARGET);
      expect(createSuperbotTalkPorts).toHaveBeenCalledExactlyOnceWith(
        ENV,
        THREAD,
        fixture.prepared,
      );
      const dialog = view.container.querySelector('[role="dialog"]');
      expect(dialog).toBeTruthy();
      expect(dialog?.textContent).toContain("Listening");
      expect(dialog?.querySelector('button[aria-label="Kilne orb"]')).toBeTruthy();
      expect(view.container.textContent).not.toContain("Expand voice mode");
      expect(
        [...view.container.querySelectorAll("button")].some(
          (node) => node.textContent === "Open Kilne",
        ),
      ).toBe(false);
      expect(alert).not.toHaveBeenCalled();

      expect(fixture.sent.filter((frame) => frame.type === "start")).toEqual([
        expect.objectContaining({ threadId: THREAD }),
      ]);
      await act(async () => replyPlaying(fixture.socket));
      expect(dialog?.textContent).toContain("Speaking");
      expect(dialog?.textContent).toContain("Green.");
      expect(fixture.sent.filter((frame) => frame.type === "submit")).toEqual([
        expect.objectContaining({ threadId: THREAD, modelSelection: TARGET.modelSelection }),
      ]);
      expect(getComposerDraftSnapshot(draftKey)).toStrictEqual(draft);

      if (stopFromBanner) {
        const collapseBtn = [...dialog!.querySelectorAll("button")].find(
          (node) => node.getAttribute("aria-label") === "Back to Kilne",
        );
        expect(collapseBtn).toBeDefined();
        await act(async () => collapseBtn?.click());
        expect(view.container.querySelector('[role="dialog"]')).toBeNull();
        expect(fixture.room.disconnects).toBe(0);
        expect(view.container.textContent).not.toContain("Expand voice mode");
        expect(
          [...view.container.querySelectorAll("button")].some(
            (node) => node.textContent === "Open Kilne",
          ),
        ).toBe(false);
        const bannerStop = [...view.container.querySelectorAll("button")].find(
          (node) => node.getAttribute("aria-label") === "Stop talking to Chat A. Speaking",
        );
        expect(bannerStop).toBeDefined();
        await act(async () => bannerStop?.click());
        expect(view.container.querySelector('[role="dialog"]')).toBeNull();
      } else {
        const endTalkBtn = [...dialog!.querySelectorAll("button")].find(
          (node) => node.getAttribute("aria-label") === "End Talk",
        );
        expect(endTalkBtn).toBeDefined();
        await act(async () => endTalkBtn?.click());
        // End Talk stops audio only while keeping the persistent Superbot full-screen view open.
        expect(view.container.querySelector('[role="dialog"]')).toBeTruthy();
        expect(view.container.querySelector('[role="dialog"]')?.textContent).toContain("Talk off");
        const backBtn = [...view.container.querySelectorAll("button")].find(
          (node) => node.getAttribute("aria-label") === "Back to Kilne",
        );
        await act(async () => backBtn?.click());
        expect(view.container.querySelector('[role="dialog"]')).toBeNull();
      }

      expect(fixture.sent.filter((frame) => frame.type === "stop")).toEqual([{ type: "stop" }]);
      expect(fixture.room.disconnects).toBe(1);
      expect(view.button().querySelector('[data-testid="superbot-open-glyph"]')).toBeTruthy();
      expect(getComposerDraftSnapshot(draftKey)).toStrictEqual(draft);
      expect(enqueueThreadOutboxMessage).not.toHaveBeenCalled();
    },
  );

  it("shows Connecting progress immediately, prevents duplicate sessions on repeated taps, and joins active sessions on reopen", async () => {
    const micGate = Promise.withResolvers<boolean>();
    const requestMicrophone = vi.fn(() => micGate.promise);
    const fixture = composerFixture({ portsOverride: { requestMicrophone } });
    vi.mocked(hasVoiceModeVendor).mockReturnValue(true);
    using _fixture = { [Symbol.dispose]: fixture.cleanup };
    const view = await mount(fixture.element);
    using _view = { [Symbol.dispose]: view.unmount };

    await act(async () => {
      view.button().click();
      view.button().click();
      view.button().click();
    });

    const dialog = view.container.querySelector('[role="dialog"]');
    expect(dialog).toBeTruthy();
    expect(dialog?.textContent).toContain("Connecting…");
    expect(dialog?.querySelector('[data-testid="activity-indicator"]')).toBeTruthy();
    expect(dialog?.querySelector('button[aria-label="Kilne orb"]')).toBeTruthy();
    expect(createSuperbotTalkPorts).toHaveBeenCalledTimes(1);
    expect(requestMicrophone).toHaveBeenCalledTimes(1);

    await act(async () => {
      micGate.resolve(true);
      await Promise.resolve();
    });
    await vi.waitFor(() =>
      expect(view.container.querySelector('[role="dialog"]')?.textContent).toContain("Listening"),
    );
    expect(fixture.sent.filter((frame) => frame.type === "start")).toHaveLength(1);

    const collapseBtn = [...view.container.querySelectorAll("button")].find(
      (node) => node.getAttribute("aria-label") === "Back to Kilne",
    );
    await act(async () => collapseBtn?.click());
    expect(view.container.querySelector('[role="dialog"]')).toBeNull();
    expect(fixture.room.disconnects).toBe(0);
    expect(view.button().getAttribute("aria-label")).toBe("Open Kilne. Listening");
    expect(view.button().getAttribute("aria-pressed")).toBe("true");

    await act(async () => view.button().click());
    expect(view.container.querySelector('[role="dialog"]')?.textContent).toContain("Listening");
    expect(createSuperbotTalkPorts).toHaveBeenCalledTimes(1);
    expect(requestMicrophone).toHaveBeenCalledTimes(1);
    expect(fixture.sent.filter((frame) => frame.type === "start")).toHaveLength(1);
    expect(fixture.room.disconnects).toBe(0);
  });

  it("joins a Talk session that was already active before opening the draft without restarting it", async () => {
    const fixture = composerFixture();
    vi.mocked(hasVoiceModeVendor).mockReturnValue(true);
    using _fixture = { [Symbol.dispose]: fixture.cleanup };
    await act(async () => {
      startMobileTalk({ target: TARGET, targetTitle: "Chat A", ports: fixture.ports });
    });
    await vi.waitFor(() => expect(getMobileTalkSnapshot().state.phase).toBe("listening"));

    const view = await mount(fixture.element);
    using _view = { [Symbol.dispose]: view.unmount };

    expect(view.container.querySelector('[role="dialog"]')).toBeNull();
    expect(view.button().getAttribute("aria-label")).toBe("Open Kilne. Listening");

    await act(async () => view.button().click());
    expect(view.container.querySelector('[role="dialog"]')?.textContent).toContain("Listening");
    expect(createSuperbotTalkPorts).not.toHaveBeenCalled();
    expect(fixture.sent.filter((frame) => frame.type === "start")).toHaveLength(1);
    expect(fixture.room.disconnects).toBe(0);
  });

  it("keeps explicit mic permission denial and paired-device approval errors inside the orb view and supports retry", async () => {
    let attempt = 0;
    const approvalError = Object.assign(
      new Error("Approve this device on your Mac using code ABCD-EFGH."),
      { _tag: "NamedTalkOwnerApprovalRequiredError", name: "NamedTalkOwnerApprovalRequiredError" },
    );
    const fixture = composerFixture();
    vi.mocked(hasVoiceModeVendor).mockReturnValue(true);
    using _fixture = { [Symbol.dispose]: fixture.cleanup };
    vi.mocked(createSuperbotTalkPorts).mockImplementation(() => {
      attempt += 1;
      if (attempt === 1) {
        return { ...fixture.ports, requestMicrophone: vi.fn(async () => false) };
      }
      if (attempt === 2) {
        return {
          ...fixture.ports,
          mediaSocketUrl: vi.fn(async () => {
            throw approvalError;
          }),
        };
      }
      return fixture.ports;
    });

    const view = await mount(fixture.element);
    using _view = { [Symbol.dispose]: view.unmount };

    await act(async () => view.button().click());
    await vi.waitFor(() =>
      expect(view.container.querySelector('[role="dialog"] [role="alert"]')?.textContent).toContain(
        "Microphone access is off for Kilne.",
      ),
    );
    expect(alert).not.toHaveBeenCalled();

    const retryBtn1 = [
      ...view.container.querySelectorAll<HTMLButtonElement>('[role="dialog"] button'),
    ].find((node) => node.textContent === "Try again");
    expect(retryBtn1).toBeDefined();
    await act(async () => retryBtn1?.click());
    await vi.waitFor(() =>
      expect(view.container.querySelector('[role="dialog"] [role="alert"]')?.textContent).toContain(
        "ABCD-EFGH",
      ),
    );
    expect(alert).not.toHaveBeenCalled();

    const retryBtn2 = [
      ...view.container.querySelectorAll<HTMLButtonElement>('[role="dialog"] button'),
    ].find((node) => node.textContent === "Try again");
    expect(retryBtn2).toBeDefined();
    await act(async () => retryBtn2?.click());
    await vi.waitFor(() =>
      expect(view.container.querySelector('[role="dialog"]')?.textContent).toContain("Listening"),
    );
    expect(view.container.querySelector('[role="dialog"] [role="alert"]')).toBeNull();
  });

  it("opens full-size view cleanly even when private voice-mode vendor is disabled (public build)", async () => {
    const fixture = composerFixture();
    vi.mocked(hasVoiceModeVendor).mockReturnValue(false);
    using _fixture = { [Symbol.dispose]: fixture.cleanup };
    const view = await mount(fixture.element);
    using _view = { [Symbol.dispose]: view.unmount };

    await act(async () => view.button().click());
    const dialog = view.container.querySelector('[role="dialog"]');
    expect(dialog).toBeTruthy();
    expect(dialog?.textContent).toContain("Listening");
    expect(dialog?.querySelector('button[aria-label="Kilne orb"]')).toBeTruthy();
    expect(alert).not.toHaveBeenCalled();
  });

  it.each([
    { isDraft: true, canOperate: false },
    { isDraft: true, canRead: false },
  ])(
    "shows missing access inside the full-size view without Dialog.alert on iOS draft (%j)",
    async (options) => {
      const fixture = composerFixture(options);
      using _fixture = { [Symbol.dispose]: fixture.cleanup };
      const view = await mount(fixture.element);
      using _view = { [Symbol.dispose]: view.unmount };

      expect(view.button().getAttribute("aria-label")).toBe("Open Kilne. Unavailable");
      await act(async () => view.button().click());
      expect(alert).not.toHaveBeenCalled();
      expect(view.container.querySelector('[role="dialog"] [role="alert"]')?.textContent).toContain(
        "This device can't start voice turns on that environment.",
      );
      expect(createSuperbotTalkPorts).not.toHaveBeenCalled();
      expect(getMobileTalkSnapshot().state.phase).toBe("stopped");
    },
  );

  it.each([
    { isDraft: false, canOperate: false },
    { isDraft: false, canRead: false },
  ])(
    "preserves existing Dialog.alert for missing access on non-draft threads (%j)",
    async (options) => {
      const fixture = composerFixture(options);
      using _fixture = { [Symbol.dispose]: fixture.cleanup };
      const view = await mount(fixture.element);
      using _view = { [Symbol.dispose]: view.unmount };

      expect(view.button().getAttribute("aria-label")).toBe("Why Talk is unavailable");
      await act(async () => view.button().click());
      expect(alert).toHaveBeenCalledWith(
        "Talk unavailable",
        "This device can't start voice turns on that environment.",
      );
      expect(createSuperbotTalkPorts).not.toHaveBeenCalled();
      expect(getMobileTalkSnapshot().state.phase).toBe("stopped");
    },
  );

  it.each([
    { reason: "missing dedicated Kilne thread", hasDedicatedThread: false },
    { reason: "unverified production build", verified: false },
  ])("hides Talk for $reason", async ({ reason: _reason, ...options }) => {
    const fixture = composerFixture(options);
    using _fixture = { [Symbol.dispose]: fixture.cleanup };
    const view = await mount(fixture.element);
    using _view = { [Symbol.dispose]: view.unmount };

    expect(view.container.querySelector("button")).toBeNull();
    expect(createSuperbotTalkPorts).not.toHaveBeenCalled();
    expect(getMobileTalkSnapshot().state.phase).toBe("stopped");
  });
});

it("expands the active composer session, presents its caption, and interrupts without stopping", async () => {
  const synthetic = composerFixture({ isDraft: false });
  vi.mocked(hasVoiceModeVendor).mockReturnValue(true);
  using _cleanup = {
    [Symbol.dispose]: () => {
      synthetic.cleanup();
      vi.mocked(hasVoiceModeVendor).mockReturnValue(false);
    },
  };
  const view = await mount(synthetic.element);
  using _mounted = { [Symbol.dispose]: view.unmount };
  const press = (label: string, within: ParentNode = view.container) =>
    act(async () => {
      const button = [...within.querySelectorAll("button")].find(
        (node) => node.getAttribute("aria-label") === label || node.textContent?.includes(label),
      );
      expect(button).toBeDefined();
      button?.click();
    });

  await act(async () => view.button().click());
  expect(getMobileTalkSnapshot().target).toEqual(TARGET);
  expect(createSuperbotTalkPorts).toHaveBeenCalledExactlyOnceWith(ENV, THREAD, synthetic.prepared);
  await press("Expand voice mode");
  expect(view.container.querySelector('[role="dialog"]')?.textContent).toContain(
    "Fixture orb · listening",
  );
  await act(async () => replyPlaying(synthetic.socket));
  expect(view.container.querySelector('[role="dialog"]')?.textContent).toContain(
    "Fixture orb · speaking · Green.",
  );
  await press("Use Mascot");
  expect(view.container.querySelector('[role="dialog"]')?.textContent).toContain(
    "Fixture mascot · speaking · Green.",
  );
  await press("Fixture mascot");
  expect(synthetic.sent.filter((command) => command.type === "interrupt")).toHaveLength(1);
  expect(synthetic.sent.filter((command) => command.type === "stop")).toHaveLength(0);
  expect(view.container.querySelector('[role="dialog"]')?.textContent).not.toContain("Green.");

  await press("Collapse voice mode");
  expect(view.container.querySelector('[role="dialog"]')).toBeNull();
  expect(synthetic.room.disconnects).toBe(0);
  await press("Expand voice mode");
  expect(view.container.querySelector('[role="dialog"]')?.textContent).toContain("Fixture mascot");
  expect(synthetic.ports.requestMicrophone).toHaveBeenCalledOnce();
  expect(synthetic.sent.filter((command) => command.type === "start")).toHaveLength(1);
  await press("Stop", view.container.querySelector('[role="dialog"]')!);
  expect(synthetic.room.disconnects).toBe(1);
  expect(view.container.querySelector('[role="dialog"]')).toBeNull();
});

it("keeps task cards and the task model route scoped away from the combined composer", async () => {
  const openAttachments = vi.fn();
  const sendSuperbot = vi.fn();
  const synthetic = composerFixture({
    isDraft: false,
    composer: {
      text: "a Kilne draft",
      onChangeText: vi.fn(),
      onChangeSelection: vi.fn(),
      attachmentControl: <button onClick={openAttachments}>Add attachment</button>,
      attachments: null,
      hasAttachments: true,
      editable: true,
      canSend: true,
      onSend: sendSuperbot,
      modelLabel: "Example T3 model",
      onModelPress: vi.fn(),
      onExpand: async () => {},
      sendBlockedReason: null,
    },
  });
  navigate.mockClear();
  vi.mocked(hasVoiceModeVendor).mockReturnValue(true);
  const otherTask = { ...synthetic.regular, id: ThreadId.make("other-task"), title: "Other task" };
  vi.mocked(useThreadShells).mockReturnValue([...useThreadShells(), otherTask]);
  const { superbotThread } = createSuperbotThreeSpeakerFixture();
  const explicitReply: SuperbotProjectionSourceMessage = {
    id: MessageId.make("late-openclaw"),
    role: "assistant",
    text: "Raw execution report from OpenClaw",
    streaming: false,
    superbotConversation: {
      version: 1,
      kind: "t3bot_reply",
      text: "Task A is ready for review.",
      source: {
        environmentId: ENV,
        threadId: synthetic.regular.id,
        label: "OpenClaw · Task A",
        capturedAt: "2026-11-29T18:30:00.000Z",
      },
      executionMessageId: MessageId.make("original-openclaw-reply"),
    },
  };
  let conversationMessages: ReadonlyArray<SuperbotProjectionSourceMessage> = [
    ...superbotThread.messages,
    {
      id: "openclaw-handoff",
      role: "assistant",
      text: "Raw handoff machinery",
      streaming: false,
      superbotConversation: {
        version: 1,
        kind: "superbot_to_t3bot",
        text: "Please check Task A.",
        source: {
          environmentId: ENV,
          threadId: THREAD,
          label: "Kilne",
          capturedAt: "2026-11-29T18:20:00.000Z",
        },
        target: explicitReply.superbotConversation!.source,
      },
    },
  ];
  let reconnecting = false;
  vi.mocked(useEnvironmentThread).mockImplementation(
    (_environmentId, threadId) =>
      ({
        status: threadId === THREAD && reconnecting ? "synchronizing" : "live",
        error: Option.none(),
        data: Option.some({
          messages:
            threadId === THREAD
              ? conversationMessages
              : [
                  {
                    id: `message-${threadId}`,
                    role: "assistant",
                    text: "Task-only update",
                    createdAt: DateTime.makeUnsafe("2026-11-27T17:08:00.000Z"),
                    streaming: false,
                  },
                ],
          visibleTurnItems: threadId === THREAD ? superbotThread.visibleTurnItems : [],
        }),
      }) as unknown as ReturnType<typeof useEnvironmentThread>,
  );
  using _cleanup = {
    [Symbol.dispose]: () => {
      synthetic.cleanup();
      vi.mocked(hasVoiceModeVendor).mockReturnValue(false);
    },
  };
  const view = await mount(synthetic.element);
  using _mounted = { [Symbol.dispose]: view.unmount };
  const press = async (label: string) => {
    const button = [...view.container.querySelectorAll("button")].find(
      (node) => node.textContent === label,
    );
    expect(button).toBeDefined();
    await act(async () => button?.click());
  };

  await act(async () => view.button().click());
  await press("Expand voice mode");
  expect(view.container.textContent).toContain(
    "Check /Users/edge/app/src/deploy.ts and `const retries = 3`",
  );
  expect(view.container.textContent).not.toContain("Thinking about calling t3_thread_send");
  expect(view.container.textContent).toContain("Kilne → OpenClaw · Task A");
  expect(view.container.textContent).not.toContain("Raw handoff machinery");
  expect(view.container.textContent).not.toContain("Task-only update");
  await press("Select a Kilne thread");
  await press("Watch Regular task");
  const toggleUpdates = async (ariaPrefix: string) => {
    const button = [...view.container.querySelectorAll("button")].find((node) =>
      node.getAttribute("aria-label")?.startsWith(ariaPrefix),
    );
    expect(button).toBeDefined();
    await act(async () => button?.click());
  };
  await toggleUpdates("Thread updates");
  expect(view.container.textContent).toContain("Task-only update");
  await toggleUpdates("Collapse thread updates");
  expect(view.container.textContent).not.toContain("Task-only update");
  await press("Regular task");
  await press("Watch Other task");
  conversationMessages = [...conversationMessages, explicitReply];
  await toggleUpdates("Thread updates");
  expect(view.container.textContent).toContain("OpenClaw · Task A");
  expect(view.container.textContent).not.toContain("T3Bot · OpenClaw · Task A");
  expect(view.container.textContent).not.toContain("Raw execution report from OpenClaw");
  reconnecting = true;
  await toggleUpdates("Collapse thread updates");
  expect(view.container.textContent).toContain("OpenClaw · Task A");
  reconnecting = false;
  conversationMessages = [
    ...conversationMessages,
    { ...explicitReply, id: "replayed-after-reconnect" },
  ];
  await toggleUpdates("Thread updates");
  expect(view.container.textContent?.match(/Task A is ready for review\./g)).toHaveLength(1);
  await press("Other task");
  await press("Watch Regular task");
  await press("Add attachment");
  await press("Send a Kilne draft");
  expect(openAttachments).toHaveBeenCalledOnce();
  expect(sendSuperbot).toHaveBeenCalledOnce();
  expect(navigate).not.toHaveBeenCalled();
  await press("Task model");
  expect(navigate).toHaveBeenCalledExactlyOnceWith({
    name: "ThreadSettingsSheet",
    params: {
      environmentId: ENV,
      threadId: synthetic.regular.id,
      draftKey: scopedThreadKey(ENV, synthetic.regular.id),
    },
  });
  expect(getMobileTalkSnapshot().target).toEqual(TARGET);
  expect(synthetic.sent.filter((frame) => frame.type === "start")).toHaveLength(1);
});
