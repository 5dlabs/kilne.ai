import { expect, it } from "vite-plus/test";
import { activeAppSession } from "./appAccountGate.ts";

const active = { isLoaded: true, isSignedIn: true, userId: "user", sessionId: "session" };

it("requires a resolved account and active session even if Clerk retains identifiers", () => {
  expect(activeAppSession(active)).toBe("session");
  for (const change of [
    { isLoaded: false },
    { isSignedIn: false },
    { userId: " " },
    { sessionId: null },
    { sessionId: undefined },
  ]) {
    expect(activeAppSession({ ...active, ...change })).toBeNull();
  }
});
