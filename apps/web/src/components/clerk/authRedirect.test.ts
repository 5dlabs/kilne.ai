import { describe, expect, it } from "vite-plus/test";

import {
  prepareAccountRedirect,
  resolveClerkSignInProps,
  takeAccountRedirect,
} from "./authRedirect";

describe("resolveClerkSignInProps", () => {
  it("removes a Clerk virtual pathname and callback params while preserving the desktop route", () => {
    expect(
      resolveClerkSignInProps(
        "t3code://app/CLERK-ROUTER/VIRTUAL/sign-up?__clerk_status=complete#/settings/connections",
        true,
      ),
    ).toEqual({
      forceRedirectUrl: "t3code://app/#/settings/connections",
      signUpForceRedirectUrl: "t3code://app/#/settings/connections",
    });
  });
});

it("keeps pairing credentials out of Clerk redirects and restores the original target only once", () => {
  const pending = new Map<string, string>();
  const storage = {
    setItem: (key: string, value: string) => {
      pending.set(key, value);
    },
    getItem: (key: string) => pending.get(key) ?? null,
    removeItem: (key: string) => {
      pending.delete(key);
    },
  };
  const href = "https://app.kilne.ai/pair?host=local#token=one-time";
  const redirect = prepareAccountRedirect(href, storage);
  expect(redirect).not.toContain("one-time");
  expect(takeAccountRedirect(redirect.replace("local", "remote"), storage)).toBeNull();
  expect(takeAccountRedirect(redirect, storage)).toBe(href);
  expect(takeAccountRedirect(redirect, storage)).toBeNull();
});
