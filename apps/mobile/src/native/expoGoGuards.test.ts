import { describe, expect, it, vi } from "vite-plus/test";

// Native modules are selected at import time, so each scenario reloads the
// adapters after choosing the modules present in its iOS binary.
function loadRuntime(build: "expo-go" | "custom" | "stock") {
  vi.resetModules();
  const custom = build === "custom";
  const linked = new Set(
    custom ? ["T3NativeControls", "T3ComposerEditor"] : build === "expo-go" ? ["ExpoGo"] : [],
  );
  vi.doMock("expo", () => ({
    requireOptionalNativeModule: (name: string) => (linked.has(name) ? {} : null),
    requireNativeView: (name: string) => {
      if (!linked.has(name))
        throw new Error("requireNativeView must not be called when native module is absent");
      return "MockNativeView";
    },
  }));
  vi.doMock("react-native", () => ({
    Platform: { OS: "ios", Version: custom ? 26 : 18 },
    TurboModuleRegistry: {
      get: (name: string) => (custom && name === "KeyboardController" ? {} : null),
    },
    View: "View",
    Text: "Text",
    TextInput: "TextInput",
    Keyboard: { dismiss: vi.fn(), addListener: vi.fn(() => ({ remove: vi.fn() })) },
    KeyboardAvoidingView: "KeyboardAvoidingView",
  }));
}

describe("Expo Go native module guards", () => {
  it("detects Expo Go and disables custom native views and v5 screens fork when ExpoGo is linked", async () => {
    loadRuntime("expo-go");
    const optionalNative = await import("./optionalNative");
    expect(optionalNative.isExpoGoRuntime()).toBe(true);
    expect(optionalNative.hasV5ScreensSupport()).toBe(false);
    expect(optionalNative.hasExpoNativeModule("T3NativeControls")).toBe(false);
    expect(optionalNative.hasExpoNativeView("T3NativeControls")).toBe(false);
    expect(optionalNative.hasExpoNativeView("T3ComposerEditor")).toBe(false);
    expect(optionalNative.hasExpoNativeView("T3KeyboardCommands")).toBe(false);
    expect(optionalNative.hasTurboModule("KeyboardController")).toBe(false);
    expect(optionalNative.hasTurboModule("NitroModules")).toBe(false);
    expect(optionalNative.hasTurboModule("EnrichedMarkdownParser")).toBe(false);

    const glassEffect = await import("./glassEffect");
    expect(glassEffect.isGlassEffectAPIAvailable()).toBe(false);
    expect(glassEffect.GlassView).toBe("View");
    expect(glassEffect.GlassContainer).toBe("View");

    const swiftUI = await import("./expoSwiftUI");
    expect(swiftUI.expoSwiftUI).toBeNull();

    const pasteInput = await import("./pasteInput");
    expect(typeof pasteInput.TextInputWrapper).toBe("function");

    const nitroHighlights = await import("../lib/nitroHighlights.native");
    expect(nitroHighlights.loadNativeHighlights()).toBeUndefined();

    vi.doMock("react-native-keyboard-controller", () => ({
      KeyboardProvider: "NativeKeyboardProvider",
      KeyboardAvoidingView: "NativeKeyboardAvoidingView",
      KeyboardStickyView: "NativeKeyboardStickyView",
      KeyboardController: { isVisible: () => true },
      KeyboardEvents: { addListener: vi.fn() },
      useKeyboardState: vi.fn(),
    }));
    const keyboardNative = await import("./keyboardController.native");
    expect(keyboardNative.HAS_KEYBOARD_CONTROLLER).toBe(false);
    expect(keyboardNative.KeyboardController.isVisible()).toBe(false);
  });

  it("preserves custom build support when ExpoGo is absent and custom modules are linked", async () => {
    loadRuntime("custom");
    const optionalNative = await import("./optionalNative");
    expect(optionalNative.isExpoGoRuntime()).toBe(false);
    expect(optionalNative.hasV5ScreensSupport()).toBe(true);
    expect(optionalNative.hasExpoNativeView("T3NativeControls")).toBe(true);
    expect(optionalNative.hasExpoNativeView("T3ComposerEditor")).toBe(true);
    expect(optionalNative.hasTurboModule("KeyboardController")).toBe(true);
    expect(optionalNative.hasTurboModule("MissingTurboModule")).toBe(false);
  });

  it("falls back safely in I18nProvider when GtReactNative TurboModule is absent", async () => {
    loadRuntime("expo-go");
    vi.doMock("../state/preferences", () => ({ mobilePreferencesAtom: {} }));
    const i18n = await import("../i18n/I18nProvider");
    const { getNativeLocales, mSource, msg, useGT } = await import("gt-react-native");
    const { createElement } = await import("react");
    const { renderToStaticMarkup } = await import("react-dom/server");
    function TranslationProbe() {
      const t = useGT();
      expect(t`Threads`).toBe("Threads");
      expect(t`Hello ${{ name: "Jonathan" }}`).toBe("Hello Jonathan");
      return null;
    }
    renderToStaticMarkup(createElement(TranslationProbe));
    expect(getNativeLocales()).toEqual([]);
    expect(mSource(msg("Threads"))).toBe("Threads");
    expect(mSource(msg`Hello ${{ name: "Jonathan" }}`)).toBe("Hello Jonathan");
    expect(typeof i18n.I18nProvider).toBe("function");
  });

  it("falls back safely in agentLiveActivity.ios when ExpoWidgets is absent", async () => {
    loadRuntime("stock");
    const liveActivity = await import("../features/agent-awareness/agentLiveActivity.ios");
    expect(liveActivity.getAgentLiveActivities()).toEqual([]);
    expect(() => liveActivity.dismissEndedAgentLiveActivities()).not.toThrow();
    expect(
      liveActivity.startAgentLiveActivity({
        threadId: "thread-1",
        threadTitle: "Test",
        projectName: "monorepo",
        state: "working",
        statusText: "Working",
        updatedAt: 0,
      } as never),
    ).toBeNull();
  });
});
