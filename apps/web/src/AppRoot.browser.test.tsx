import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
} from "@tanstack/react-router";
import { useSyncExternalStore } from "react";
import { describe, expect, it, vi } from "vite-plus/test";

import { act, render } from "../test/render";

interface MockAuthState {
  isLoaded: boolean;
  isSignedIn: boolean;
  userId: string | null;
  sessionId: string | null;
}

const authListeners = new Set<() => void>();
const mockState = {
  auth: {
    isLoaded: true,
    isSignedIn: false,
    userId: null,
    sessionId: null,
  } as MockAuthState,
  configured: true,
  cliAuthEnabled: false,
  startServices: vi.fn(),
  disposeServices: vi.fn(),
  beforeLoadCalls: [] as string[],
};

function setMockAuth(next: MockAuthState) {
  mockState.auth = next;
  for (const listener of authListeners) {
    listener();
  }
}

vi.mock("@clerk/react", () => ({
  useAuth: () =>
    useSyncExternalStore(
      (listener) => {
        authListeners.add(listener);
        return () => authListeners.delete(listener);
      },
      () => mockState.auth,
    ),
  useClerk: () => ({ openSignIn: vi.fn() }),
}));

vi.mock("./cloud/publicConfig", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./cloud/publicConfig")>()),
  hasCloudPublicConfig: () => mockState.configured,
}));

vi.mock("./cloud/connectCliAuth", () => ({
  connectCliAuthRoutesEnabled: () => mockState.cliAuthEnabled,
}));

vi.mock("./components/cloud/ConnectCliAuthSurface", () => ({
  ConnectCliAuthorizeSurface: () => <div data-testid="connect-route">CLI authorization</div>,
}));

vi.mock("./appInit", () => ({
  startAuthenticatedAppServices: (router: unknown) => {
    mockState.startServices(router);
    return () => {
      mockState.disposeServices();
    };
  },
}));

vi.mock("./browser/ElectronBrowserHost", () => ({
  ElectronBrowserHost: () => <div data-testid="electron-browser-host">Browser Host</div>,
}));

vi.mock("./components/QuitHoldOverlay", () => ({
  QuitHoldOverlay: () => <div data-testid="quit-hold-overlay">Quit Overlay</div>,
}));

vi.mock("./i18n/I18nProvider", () => ({
  I18nProvider: ({ children }: { readonly children: React.ReactNode }) => <>{children}</>,
}));

import { AppRoot } from "./AppRoot";
import type { AppRouter } from "./router";

function setup(options: {
  readonly auth: MockAuthState;
  readonly configured?: boolean;
  readonly cliAuthEnabled?: boolean;
}) {
  mockState.auth = options.auth;
  mockState.configured = options.configured ?? true;
  mockState.cliAuthEnabled = options.cliAuthEnabled ?? false;
  mockState.startServices.mockReset();
  mockState.disposeServices.mockReset();
  mockState.beforeLoadCalls = [];
}

function createMinimalRouter(initialPath: string): AppRouter {
  const rootRoute = createRootRoute({
    beforeLoad: ({ location }) => {
      mockState.beforeLoadCalls.push(location.pathname);
    },
    component: () => (
      <div data-testid="routed-app">
        <Outlet />
      </div>
    ),
  });
  const indexRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/",
    component: () => <div data-testid="home-route">Home</div>,
  });
  const guestRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/guest",
    component: () => <div data-testid="guest-route">Guest</div>,
  });
  const pairRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/pair",
    component: () => <div>Pair</div>,
  });
  const routeTree = rootRoute.addChildren([indexRoute, guestRoute, pairRoute]);
  return createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: [initialPath] }),
  }) as unknown as AppRouter;
}

describe("AppRoot app-account gate & service lifecycle", () => {
  it.each(["/", "/pair", "/guest"])(
    "on %s defers router beforeLoad and authenticated services while signed out, and disposes them on expiry",
    async (path) => {
      setup({ auth: { isLoaded: true, isSignedIn: false, userId: null, sessionId: null } });
      const router = createMinimalRouter(path);

      // router: false because AppRoot renders its own RouterProvider under test.
      await using screen = await render(<AppRoot router={router} />, { router: false });
      expect(mockState.beforeLoadCalls).toEqual([]);

      await expect.element(screen.getByRole("button", { name: /Sign in to/i })).toBeVisible();
      await expect.element(screen.getByTestId("quit-hold-overlay")).toBeVisible();
      await expect.element(screen.getByTestId("routed-app")).not.toBeInTheDocument();
      await expect.element(screen.getByTestId("electron-browser-host")).not.toBeInTheDocument();
      expect(mockState.beforeLoadCalls).toEqual([]);
      expect(mockState.startServices).not.toHaveBeenCalled();

      // Sign in: services start, router loads, ElectronBrowserHost mounts
      await act(() => {
        setMockAuth({ isLoaded: true, isSignedIn: true, userId: "user_1", sessionId: "sess_1" });
      });

      await expect.element(screen.getByTestId("routed-app")).toBeVisible();
      await expect.element(screen.getByTestId("electron-browser-host")).toBeVisible();
      expect(mockState.beforeLoadCalls).toEqual([path]);
      expect(mockState.startServices).toHaveBeenCalledTimes(1);
      expect(mockState.disposeServices).not.toHaveBeenCalled();

      // Session expiry: authenticated services dispose, router & ElectronBrowserHost unmount, QuitHoldOverlay remains
      await act(() => {
        setMockAuth({ isLoaded: true, isSignedIn: false, userId: null, sessionId: null });
      });

      await expect.element(screen.getByText(/session ended/i)).toBeVisible();
      await expect.element(screen.getByTestId("routed-app")).not.toBeInTheDocument();
      await expect.element(screen.getByTestId("electron-browser-host")).not.toBeInTheDocument();
      await expect.element(screen.getByTestId("quit-hold-overlay")).toBeVisible();
      expect(mockState.disposeServices).toHaveBeenCalledTimes(1);

      // Re-sign-in restarts authenticated services cleanly
      await act(() => {
        setMockAuth({ isLoaded: true, isSignedIn: true, userId: "user_1", sessionId: "sess_2" });
      });

      await expect.element(screen.getByTestId("routed-app")).toBeVisible();
      expect(mockState.startServices).toHaveBeenCalledTimes(2);
    },
  );

  it("blocks local startup without account configuration, even with cached session data", async () => {
    setup({
      auth: { isLoaded: true, isSignedIn: true, userId: "user", sessionId: "session" },
      configured: false,
    });
    const router = createMinimalRouter("/");
    // router: false because AppRoot owns the router.
    await using screen = await render(<AppRoot router={router} />, { router: false });
    await expect.element(screen.getByText(/sign-in is unavailable/i)).toBeVisible();
    expect(mockState.beforeLoadCalls).toEqual([]);
    expect(mockState.startServices).not.toHaveBeenCalled();
  });

  it("gates /connect when CLI auth routes are disabled", async () => {
    setup({
      auth: { isLoaded: true, isSignedIn: false, userId: null, sessionId: null },
      cliAuthEnabled: false,
    });
    const disabledRouter = createMinimalRouter("/connect");

    // router: false because AppRoot renders its own RouterProvider under test.
    await using disabledScreen = await render(<AppRoot router={disabledRouter} />, {
      router: false,
    });
    await expect.element(disabledScreen.getByRole("button", { name: /Sign in to/i })).toBeVisible();
    await expect.element(disabledScreen.getByTestId("connect-route")).not.toBeInTheDocument();
    expect(mockState.beforeLoadCalls).toEqual([]);
  });

  it("keeps the CLI handoff outside workspace routing even on history navigation", async () => {
    // Enabled /connect mounts pre-gate without starting workspace services, then re-gates upon leaving /connect
    setup({
      auth: { isLoaded: true, isSignedIn: false, userId: null, sessionId: null },
      cliAuthEnabled: true,
    });
    const enabledRouter = createMinimalRouter("/connect");

    // router: false because AppRoot renders its own RouterProvider under test.
    await using enabledScreen = await render(<AppRoot router={enabledRouter} />, { router: false });
    await expect.element(enabledScreen.getByTestId("connect-route")).toBeVisible();
    expect(mockState.startServices).not.toHaveBeenCalled();

    // Navigate away from /connect to / while still signed out: AppRoot reactively engages AppAccountSignInGate
    await act(() => {
      enabledRouter.history.push("/");
    });
    expect(mockState.beforeLoadCalls).toEqual([]);
    await expect.element(enabledScreen.getByRole("button", { name: /Sign in to/i })).toBeVisible();
    await expect.element(enabledScreen.getByTestId("home-route")).not.toBeInTheDocument();
  });
});
