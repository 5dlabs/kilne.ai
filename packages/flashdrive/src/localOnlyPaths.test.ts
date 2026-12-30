import { describe, expect, it } from "@effect/vitest";

import { localOnlyReason } from "./localOnlyPaths.ts";

describe("localOnlyReason", () => {
  it.each([
    [".git/config", "git"],
    ["vendored/lib/.git", "git"],
    [".GIT/hooks/post-checkout", "git"],
    [".g\u200cit/config", "git"],
    [".git./config", "git"],
    ["sub\\.git\\HEAD", "git"],
    [".env", "env-file"],
    ["apps/web/.env.production", "env-file"],
    [".ssh/known_hosts", "credentials"],
    ["deploy/id_ed25519", "credentials"],
    ["certs/server.pem", "credentials"],
    [".npmrc", "credentials"],
    ["packages/a/node_modules/b/index.js", "dependencies"],
    [".venv/bin/python", "dependencies"],
    ["pkg/__pycache__/a.pyc", "cache"],
    ["tsconfig.tsbuildinfo", "cache"],
    ["docs/.DS_Store", "system"],
  ])("keeps %s local", (path, reason) => {
    expect(localOnlyReason(path)).toBe(reason);
  });

  it.each([
    "src/index.ts",
    ".gitignore",
    ".gitattributes",
    ".github/workflows/ci.yml",
    ".env.example",
    "src/environment.ts",
    "src/git/config.ts",
    "AGENTS.md",
    "docs/keys.md",
  ])("shares %s", (path) => {
    expect(localOnlyReason(path)).toBeUndefined();
  });
});
