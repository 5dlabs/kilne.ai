import { useClerk } from "@clerk/react";

import { isElectron } from "../../env";
import { prepareAccountRedirect, resolveClerkSignInProps } from "./authRedirect";

export function useT3ConnectAuthPrompt() {
  const clerk = useClerk();
  const openAuthPrompt = () => {
    const href = isElectron
      ? window.location.href
      : prepareAccountRedirect(window.location.href, window.sessionStorage);
    if (href !== window.location.href) window.history.replaceState(window.history.state, "", href);
    clerk.openSignIn(resolveClerkSignInProps(href, isElectron));
  };
  return { openAuthPrompt };
}
