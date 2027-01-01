import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

interface MockAuthState {
  isLoaded: boolean;
  isSignedIn: boolean;
  userId: string | null;
  sessionId: string | null;
}

const mockHarness = vi.hoisted(() => ({
  auth: {
    isLoaded: true,
    isSignedIn: false,
    userId: null,
    sessionId: null,
  } as MockAuthState,
  useAuthCalls: [] as Array<unknown>,
  authViewProps: [] as Array<Record<string, unknown>>,
}));

vi.mock("@clerk/expo", () => ({
  useAuth: (options?: unknown) => {
    mockHarness.useAuthCalls.push(options);
    return mockHarness.auth;
  },
}));

vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 44, bottom: 34, left: 0, right: 0 }),
}));

vi.mock("react-native", () => ({
  ActivityIndicator: () => <span data-testid="activity-indicator" />,
  View: ({
    children,
    style,
  }: {
    readonly children?: ReactNode;
    readonly style?: { readonly paddingTop?: number; readonly paddingBottom?: number };
  }) => (
    <div
      data-padding-top={style?.paddingTop ?? ""}
      data-padding-bottom={style?.paddingBottom ?? ""}
    >
      {children}
    </div>
  ),
}));

vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { readonly children?: ReactNode }) => <span>{children}</span>,
}));

vi.mock("../../native/optionalNative", () => ({
  isExpoGoRuntime: () => false,
}));

vi.mock("./publicConfig", () => ({
  hasCloudPublicConfig: () => true,
}));

import { MobileAccountSignInGate } from "./MobileAccountSignInGate";

function FakeAuthView(props: Record<string, unknown>) {
  mockHarness.authViewProps.push(props);
  return <div data-testid="native-clerk-auth-view">Native AuthView</div>;
}

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

function mountGate(node: ReactNode): {
  readonly container: HTMLDivElement;
  readonly rerender: (next: ReactNode) => void;
  readonly unmount: () => void;
} {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement("div");
  document.body.append(container);
  const root: Root = createRoot(container);
  act(() => {
    root.render(node);
  });
  return {
    container,
    rerender(next) {
      act(() => {
        root.render(next);
      });
    },
    unmount() {
      act(() => {
        root.unmount();
      });
      container.remove();
    },
  };
}

afterEach(() => {
  mockHarness.useAuthCalls.length = 0;
  mockHarness.authViewProps.length = 0;
  document.body.innerHTML = "";
});

describe("MobileAccountSignInGate (Mobile & Meta Quest VR)", () => {
  it("fails closed with safe-area insets when app-account auth is unconfigured", () => {
    mockHarness.auth = {
      isLoaded: true,
      isSignedIn: true,
      userId: "user_1",
      sessionId: "sess_1",
    };
    const mounted = mountGate(
      <MobileAccountSignInGate configured={false} authViewComponent={FakeAuthView as never}>
        <div>Workspace Content</div>
      </MobileAccountSignInGate>,
    );
    try {
      expect(mounted.container.textContent).toContain("Kilne sign-in is unavailable");
      expect(mounted.container.textContent).not.toContain("Workspace Content");
      const rootView = mounted.container.firstElementChild;
      expect(rootView?.getAttribute("data-padding-top")).toBe("44");
      expect(rootView?.getAttribute("data-padding-bottom")).toBe("34");
    } finally {
      mounted.unmount();
    }
  });

  it("transitions loading -> signed-out -> allow -> session-ended -> allow with safe-area insets and non-dismissible AuthView", () => {
    mockHarness.auth = { isLoaded: false, isSignedIn: false, userId: null, sessionId: null };
    const mounted = mountGate(
      <MobileAccountSignInGate configured authViewComponent={FakeAuthView as never}>
        <div>Workspace Content</div>
      </MobileAccountSignInGate>,
    );
    try {
      // Loading (fail closed, safe-area insets applied, default fail-closed useAuth())
      expect(mounted.container.textContent).toContain("Checking your Kilne account");
      expect(mounted.container.textContent).not.toContain("Workspace Content");
      expect(mounted.container.firstElementChild?.getAttribute("data-padding-top")).toBe("44");
      expect(mounted.container.firstElementChild?.getAttribute("data-padding-bottom")).toBe("34");
      expect(mockHarness.useAuthCalls[0]).toBeUndefined();

      // Signed out
      mockHarness.auth = { isLoaded: true, isSignedIn: false, userId: null, sessionId: null };
      mounted.rerender(
        <MobileAccountSignInGate configured authViewComponent={FakeAuthView as never}>
          <div>Workspace Content</div>
        </MobileAccountSignInGate>,
      );
      expect(mounted.container.textContent).toContain("Sign in to Kilne");
      expect(mounted.container.textContent).toContain(
        "separate from Codex or Claude provider sign-ins",
      );
      expect(mounted.container.textContent).toContain("Native AuthView");
      expect(mounted.container.textContent).not.toContain("Workspace Content");
      expect(mockHarness.authViewProps.at(-1)).toMatchObject({ isDismissible: false });
      expect(mounted.container.firstElementChild?.getAttribute("data-padding-top")).toBe("44");
      expect(mounted.container.firstElementChild?.getAttribute("data-padding-bottom")).toBe("34");

      // Active sign-in
      mockHarness.auth = {
        isLoaded: true,
        isSignedIn: true,
        userId: "user_1",
        sessionId: "sess_1",
      };
      mounted.rerender(
        <MobileAccountSignInGate configured authViewComponent={FakeAuthView as never}>
          <div>Workspace Content</div>
        </MobileAccountSignInGate>,
      );
      expect(mounted.container.textContent).toContain("Workspace Content");
      expect(mounted.container.textContent).not.toContain("Native AuthView");

      // Mid-session expiry re-gates with session-ended copy
      mockHarness.auth = { isLoaded: true, isSignedIn: false, userId: null, sessionId: null };
      mounted.rerender(
        <MobileAccountSignInGate configured authViewComponent={FakeAuthView as never}>
          <div>Workspace Content</div>
        </MobileAccountSignInGate>,
      );
      expect(mounted.container.textContent).toContain("Your Kilne session ended");
      expect(mounted.container.textContent).toContain("Native AuthView");
      expect(mounted.container.textContent).not.toContain("Workspace Content");

      // Re-sign-in restores workspace
      mockHarness.auth = {
        isLoaded: true,
        isSignedIn: true,
        userId: "user_1",
        sessionId: "sess_2",
      };
      mounted.rerender(
        <MobileAccountSignInGate configured authViewComponent={FakeAuthView as never}>
          <div>Workspace Content</div>
        </MobileAccountSignInGate>,
      );
      expect(mounted.container.textContent).toContain("Workspace Content");
    } finally {
      mounted.unmount();
    }
  });

  it("fails closed with safe-area insets and no bypass when native AuthView is unavailable", () => {
    mockHarness.auth = { isLoaded: true, isSignedIn: false, userId: null, sessionId: null };
    const mounted = mountGate(
      <MobileAccountSignInGate configured authViewComponent={null}>
        <div>Workspace Content</div>
      </MobileAccountSignInGate>,
    );
    try {
      expect(mounted.container.textContent).toContain("Kilne app-account sign-in is required");
      expect(mounted.container.textContent).toContain("Quest build");
      expect(mounted.container.textContent).not.toContain("Workspace Content");
      expect(mounted.container.firstElementChild?.getAttribute("data-padding-top")).toBe("44");
      expect(mounted.container.firstElementChild?.getAttribute("data-padding-bottom")).toBe("34");
    } finally {
      mounted.unmount();
    }
  });
});
