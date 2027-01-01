import {
  getPairingTokenFromUrl,
  setPairingTokenOnUrl,
  stripPairingTokenFromUrl,
} from "@t3tools/shared/remote";

type RedirectStorage = Pick<Storage, "getItem" | "removeItem" | "setItem">;

// A Clerk redirect can leave this origin. Keep the one-time pairing grant in this tab.
export function prepareAccountRedirect(href: string, storage: RedirectStorage): string {
  const url = new URL(href);
  const token = getPairingTokenFromUrl(url);
  if (!token) return href;
  const target = stripPairingTokenFromUrl(url);
  target.hash = "kilne-pair=" + crypto.getRandomValues(new Uint32Array(4)).join("-");
  storage.setItem(target.href, token);
  return target.href;
}

export function takeAccountRedirect(href: string, storage: RedirectStorage): string | null {
  const target = new URL(href);
  if (!target.hash.startsWith("#kilne-pair=")) return null;
  const token = storage.getItem(target.href);
  if (!token) return null;
  storage.removeItem(target.href);
  return setPairingTokenOnUrl(target, token).href;
}

export interface ClerkSignInProps {
  forceRedirectUrl?: string;
  signUpForceRedirectUrl?: string;
}

export function resolveClerkSignInProps(href: string, isElectron: boolean): ClerkSignInProps {
  if (isElectron) {
    // Electron routes through the hash, so reset any Clerk virtual pathname without losing the T3 page.
    const redirectUrl = new URL(href);
    redirectUrl.pathname = "/";
    redirectUrl.search = "";

    return {
      forceRedirectUrl: redirectUrl.toString(),
      signUpForceRedirectUrl: redirectUrl.toString(),
    };
  }
  // Set sign-up's redirect too; switching from sign-in otherwise falls back to the modal's opening URL.
  return { forceRedirectUrl: href, signUpForceRedirectUrl: href };
}
