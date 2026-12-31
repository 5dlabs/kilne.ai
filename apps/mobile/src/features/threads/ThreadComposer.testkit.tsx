import type { ReactNode } from "react";
import { Component } from "react";
import { useGT } from "gt-react-native";

import { vi } from "vite-plus/test";

const { Children, keyboardDismiss, navigate, voiceStart, voiceCancel, voiceStop } = vi.hoisted(
  () => {
    (globalThis as { __DEV__?: boolean; IS_REACT_ACT_ENVIRONMENT?: boolean }).__DEV__ = false;
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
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
  requireNativeView: () => Children,
  requireOptionalNativeModule: () => null,
}));
vi.mock("expo-constants", () => ({ default: { expoConfig: {} } }));
vi.mock("../voice-input/voiceDestination", () => ({ hasEnvironmentVoiceCapture: false }));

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
  Text: ({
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
  ActivityIndicator: () => <span data-testid="activity-indicator" />,
  Image: () => <img alt="" />,

  Platform: { OS: "ios", select: (obj: Record<string, unknown>) => obj.ios ?? obj.default },
  I18nManager: { isRTL: false },
  Keyboard: { dismiss: keyboardDismiss },
  KeyboardAvoidingView: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  Modal: class Modal extends Component<{
    children?: ReactNode;
    visible: boolean;
    onDismiss?: () => void;
  }> {
    override componentDidUpdate(previous: Readonly<{ visible: boolean }>) {
      if (previous.visible && !this.props.visible) this.props.onDismiss?.();
    }
    override render() {
      return this.props.visible ? <div role="dialog">{this.props.children}</div> : null;
    }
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
    accessibilityState?: {
      busy?: boolean;
      disabled?: boolean;
      selected?: boolean;
      expanded?: boolean;
    };
    disabled?: boolean;
    onPress?: () => void;
  }) => (
    <button
      aria-busy={props.accessibilityState?.busy ? "true" : undefined}
      aria-description={props.accessibilityHint}
      aria-expanded={props.accessibilityState?.expanded}
      aria-label={props.accessibilityLabel}
      aria-pressed={props.accessibilityState?.selected ? "true" : undefined}
      disabled={props.disabled}
      onClick={props.onPress}
    >
      {props.children}
    </button>
  ),
  StyleSheet: {
    flatten: (value: unknown) =>
      Array.isArray(value) ? Object.assign({}, ...value.flat(Infinity).filter(Boolean)) : value,
    create: <T,>(styles: T) => styles,
    hairlineWidth: 1,
  },
}));
vi.mock("react-native-reanimated", () => {
  const animBuilder = () => {
    const api = { delay: () => api, duration: () => api, reduceMotion: () => api };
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
    useAnimatedReaction: <T,>(read: () => T, apply: (value: T) => void) => apply(read()),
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

vi.mock("../layout/AdaptiveWorkspaceLayout", () => ({
  useAdaptiveWorkspaceLayout: () => ({ usesSplitView: false, isCompact: true }),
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

vi.mock("../../components/ui/VideoPreviewModal", () => ({ VideoPreviewModal: () => null }));

vi.mock("../../components/ui/Dialog", () => ({ alert: vi.fn() }));
vi.mock("../../components/ui/AppSymbol", () => ({
  SymbolView: ({ name }: { name: string }) => <span data-icon={name} />,
}));

vi.mock("../../components/ComposerEditor", () => ({
  ComposerEditor: function ComposerEditor() {
    const gt = useGT();
    return (
      <textarea
        aria-label={gt({ context: "noun, the draft being dictated into" })`Draft`}
        readOnly
      />
    );
  },
}));
vi.mock("../../components/ComposerAttachmentStrip", () => ({
  ComposerAttachmentStrip: () => null,
  ComposerAttachmentThumbnail: () => null,
}));
vi.mock("./ComposerAttachmentButton", () => ({ ComposerAttachmentButton: () => null }));

vi.mock("../../components/ComposerModelControl", () => ({ ComposerModelControl: () => null }));

vi.mock("./ComposerQueuedEdit", () => ({ ComposerQueuedEditAttachments: () => null }));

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
export const composerInputs = { keyboardDismiss, voiceStart };
