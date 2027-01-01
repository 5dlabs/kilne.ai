import { RouterProvider } from "@tanstack/react-router";
import { useEffect, useSyncExternalStore } from "react";

import { startAuthenticatedAppServices } from "./appInit";
import { ElectronBrowserHost } from "./browser/ElectronBrowserHost";
import { connectCliAuthRoutesEnabled } from "./cloud/connectCliAuth";
import { AppAccountSignInGate } from "./components/clerk/AppAccountSignInGate";
import { ConnectCliAuthorizeSurface } from "./components/cloud/ConnectCliAuthSurface";
import { QuitHoldOverlay } from "./components/QuitHoldOverlay";
import { isElectron } from "./env";
import { I18nProvider } from "./i18n/I18nProvider";
import { AppAtomRegistryProvider } from "./rpc/atomRegistry";
import type { AppRouter } from "./router";

function Workspace({ router }: { readonly router: AppRouter }) {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scope external listeners to the active account session
  useEffect(() => startAuthenticatedAppServices(router), [router]);
  return (
    <>
      <RouterProvider router={router} />
      <ElectronBrowserHost />
    </>
  );
}

export function AppRoot({ router }: { readonly router: AppRouter }) {
  // The CLI handoff opens Clerk itself. Never expose the workspace router to an anonymous handoff.
  const isHandoff = useSyncExternalStore(
    router.history.subscribe,
    () =>
      !isElectron &&
      /^\/connect\/?$/u.test(router.history.location.pathname) &&
      connectCliAuthRoutesEnabled(),
  );
  return (
    <I18nProvider>
      <AppAtomRegistryProvider>
        {isHandoff ? (
          <ConnectCliAuthorizeSurface />
        ) : (
          <AppAccountSignInGate>
            <Workspace router={router} />
          </AppAccountSignInGate>
        )}
        <QuitHoldOverlay />
      </AppAtomRegistryProvider>
    </I18nProvider>
  );
}
