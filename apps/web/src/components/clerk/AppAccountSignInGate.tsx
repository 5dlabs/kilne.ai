import { useAuth } from "@clerk/react";
import { activeAppSession } from "@t3tools/client-runtime/relay";
import { Fragment, useState, type ReactNode } from "react";

import { hasCloudPublicConfig } from "../../cloud/publicConfig";
import { Button } from "../ui/button";
import { StandalonePage, StandalonePageHeader } from "../ui/standalone-page";
import { useT3ConnectAuthPrompt } from "./useT3ConnectAuthPrompt";

export function AppAccountSignInGate({ children }: { readonly children: ReactNode }) {
  if (!hasCloudPublicConfig()) {
    return (
      <StandalonePage>
        <StandalonePageHeader
          title="Kilne sign-in is unavailable"
          description="Account sign-in isn’t configured for this build or address."
        />
      </StandalonePage>
    );
  }
  return <ConfiguredGate>{children}</ConfiguredGate>;
}

function ConfiguredGate({ children }: { readonly children: ReactNode }) {
  const auth = useAuth();
  const session = activeAppSession(auth);
  const { openAuthPrompt } = useT3ConnectAuthPrompt();
  const [wasSignedIn, setWasSignedIn] = useState(false);
  if (session && !wasSignedIn) setWasSignedIn(true);
  if (session) return <Fragment key={session}>{children}</Fragment>;
  if (!auth.isLoaded) return <StandalonePage>Checking your Kilne account…</StandalonePage>;
  return (
    <StandalonePage>
      <StandalonePageHeader
        title={wasSignedIn ? "Your Kilne session ended" : "Sign in to Kilne"}
        description="Sign in with your Kilne account to open local and remote workspaces."
      />
      <div className="mt-6">
        <Button type="button" onClick={openAuthPrompt}>
          {wasSignedIn ? "Sign in again" : "Sign in to Kilne"}
        </Button>
      </div>
    </StandalonePage>
  );
}
