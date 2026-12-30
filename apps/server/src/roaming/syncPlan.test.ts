import { describe, expect, it } from "@effect/vitest";

import { planSync } from "./syncPlan.ts";

const only = (version: string | null) =>
  new Map<string, string>(version === null ? [] : [["src/app.ts", version]]);

describe("planSync", () => {
  it.each([
    ["an untouched file", "1", "1", "1", "settled"],
    ["the same edit on both sides", "1", "2", "2", "settled"],
    ["an uncommitted local edit", "1", "2", "1", "push"],
    ["a new untracked file", null, "1", null, "push"],
    ["an edit from another device", "1", "1", "2", "pull"],
    ["a local deletion", "1", null, "1", "delete-remote"],
    ["a remote deletion", "1", "1", null, "delete-local"],
    ["different edits on both sides", "1", "2", "3", "conflict"],
    ["a first sync that finds different files", null, "1", "2", "conflict"],
    ["a local edit against a remote deletion", "1", "2", null, "push"],
    ["a local deletion against a remote edit", "1", null, "2", "pull"],
  ])("handles %s", (_name, base, local, remote, action) => {
    const plan = planSync({ base: only(base), local: only(local), remote: only(remote) });
    expect(plan.actions.get("src/app.ts")).toBe(action);
  });

  it("holds deletions when a side looks wiped, and still pushes edits", () => {
    const base = new Map(Array.from({ length: 30 }, (_, n) => [`src/${n}.ts`, "1"]));
    const plan = planSync({ base, local: new Map([["src/0.ts", "2"]]), remote: base });
    expect(plan.heldDeletions).toHaveLength(29);
    expect([...plan.actions]).toEqual([["src/0.ts", "push"]]);
  });
});
