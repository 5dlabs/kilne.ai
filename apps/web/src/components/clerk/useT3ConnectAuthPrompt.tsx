import { useClerk } from "@clerk/react";

import { isElectron } from "../../env";
import { prepareAccountRedirect, resolveClerkSignInProps } from "./authRedirect";
import { retryClerkLoad } from "./clerkLoadFailure";

export function useT3ConnectAuthPrompt() {
  const clerk = useClerk();
  const openAuthPrompt = () => {
    if (clerk.status === "error") {
      retryClerkLoad();
      return;
    }
    const href = isElectron
      ? window.location.href
      : prepareAccountRedirect(window.location.href, window.sessionStorage);
    if (href !== window.location.href) window.history.replaceState(window.history.state, "", href);
    clerk.openSignIn(resolveClerkSignInProps(href, isElectron));
  };
  return { openAuthPrompt };
}
