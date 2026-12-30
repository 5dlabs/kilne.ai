import { localOnlyReason as clientReason } from "@t3tools/flashdrive";
import { describe, expect, it } from "@effect/vitest";

import { holdsPrivateKey, localOnlyReason } from "./roamingScope.ts";

describe("roamingScope", () => {
  it.each([
    [".env", "credentials"],
    ["apps/web/.env", "credentials"],
    [".ENV", "credentials"],
    ["pkg/.Env.Production", "credentials"],
    [".env.example.local", "credentials"],
    [".env/settings", "credentials"],
    ["deploy/prod.env", "credentials"],
    [".envrc", "credentials"],
    [".env.", "credentials"],
    [".env ", "credentials"],
    [".env::$DATA", "credentials"],
    [".e\u200bnv", "credentials"],
    ["conf\\.env", "credentials"],
    ["server.pem.", "credentials"],
    ["notes:server.pem", "credentials"],
    ["certs.key/data", "credentials"],
    ["Id_Ed25519", "credentials"],
    ["home/.SSH/config", "credentials"],
    [".dev.vars", "credentials"],
    // A worktree or submodule has a `.git` file instead of a folder.
    [".git", "vcs-metadata"],
    ["vendor/lib/.git", "vcs-metadata"],
    [".GIT/config", "vcs-metadata"],
    [".git./config", "vcs-metadata"],
    ["GIT~1/config", "vcs-metadata"],
    [".g\u200cit/config", "vcs-metadata"],
    ["web/node_modules /x.js", "dependencies"],
    ["src/app.ts", null],
    [".env.example", null],
    ["environment.ts", null],
    [".environment", null],
    [".gitignore", null],
    ["src/keyboard.ts", null],
    ["id_rsa.pub", null],
    ["target/main.rs", null],
  ] as const)("classifies %j as %s", (path, reason) => {
    expect(localOnlyReason(path)).toBe(reason);
  });

  // Packs hide names from the client's own check, so this one must refuse all that it would.
  it.each(
    [".git", ".env", ".env.staging", ".aws", ".dev.vars", ".git-credentials", ".gnupg"].concat(
      [".kube", ".netrc", ".npmrc", ".pypirc", ".ssh", "_netrc", "credentials.json", "id_dsa"],
      [
        "id_ecdsa",
        "id_ed25519",
        "id_rsa",
        "a.jks",
        "a.key",
        "a.keystore",
        "a.p12",
        "a.pem",
        "a.pfx",
      ],
    ),
  )("is as strict as the FlashDrive client about %s", (name) => {
    expect(clientReason(name)).toBeDefined();
    expect(localOnlyReason(name)).not.toBeNull();
  });

  const pem = "-----BEGIN PRIVATE KEY-----\nsynthetic\n";
  it.each([
    ["PEM", Buffer.from(pem), true],
    ["encrypted PEM", Buffer.from("-----BEGIN ENCRYPTED PRIVATE KEY-----"), true],
    ["PGP", Buffer.from("-----BEGIN PGP PRIVATE KEY BLOCK-----"), true],
    ["PEM far into a file", Buffer.from("x".repeat(100_000) + pem), true],
    ["PEM inside JSON", Buffer.from(JSON.stringify({ private_key: pem })), true],
    ["UTF-16 PEM", Buffer.from(pem, "utf16le"), true],
    ["big-endian UTF-16 PEM", Buffer.from(pem, "utf16le").swap16(), true],
    ["PuTTY", Buffer.from("PuTTY-User-Key-File-3: ssh-ed25519"), true],
    ["age", Buffer.from("AGE-SECRET-KEY-1SYNTHETIC"), true],
    ["a public key", Buffer.from("-----BEGIN PUBLIC KEY-----"), false],
    ["prose", Buffer.from("Never share a PRIVATE KEY."), false],
  ] as const)("tells whether %s holds a private key", (_name, bytes, expected) => {
    expect(holdsPrivateKey(bytes)).toBe(expected);
  });
});
