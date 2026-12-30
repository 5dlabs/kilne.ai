/** Why a path stays on this machine. Reported to the user, never dropped silently. */
export type LocalOnlyReason = "vcs-metadata" | "dependencies" | "build-cache" | "credentials";

const LOCAL_ONLY_NAMES = new Map<string, LocalOnlyReason>([
  ...[".git", "git~1", ".hg", ".svn", ".jj"].map((name) => [name, "vcs-metadata"] as const),
  ...["node_modules", ".venv", "venv", "bower_components", ".pnpm-store"].map(
    (name) => [name, "dependencies"] as const,
  ),
  ...["__pycache__", ".gradle", ".next", ".nuxt", ".turbo", ".vite", ".parcel-cache", ".t3"].map(
    (name) => [name, "build-cache"] as const,
  ),
  ...[
    ".ssh",
    ".aws",
    ".azure",
    ".gnupg",
    ".kube",
    ".docker",
    ".dockercfg",
    ".npmrc",
    ".pypirc",
    ".netrc",
    "_netrc",
    ".pgpass",
    ".envrc",
    ".dev.vars",
    ".vault-token",
    ".git-credentials",
    ".htpasswd",
    ".credentials.json",
    "credentials.json",
    "application_default_credentials.json",
    "id_rsa",
    "id_dsa",
    "id_ecdsa",
    "id_ecdsa_sk",
    "id_ed25519",
    "id_ed25519_sk",
  ].map((name) => [name, "credentials"] as const),
]);
const CREDENTIAL_SUFFIX =
  /\.(?:env|pem|key|ppk|p12|pfx|jks|keystore|kdbx|tfvars|tfstate|tfstate\.backup)$/u;
const ENV_FILE = /^\.env(?:[._-].*)?$/u;
const ENV_TEMPLATE = /^\.env\.(?:example|sample|template)$/u;
// Characters some filesystems ignore when opening a name, so ".g\u200cit" can reach ".git".
const IGNORED_CHARACTERS = /[\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/gu;

/** The names a filesystem may really open. Windows drops trailing dots, and `:` starts a stream. */
const openedNames = (segment: string) =>
  [segment, segment.split(":", 1)[0]!].map((name) =>
    name
      .replace(IGNORED_CHARACTERS, "")
      .replace(/[. ]+$/u, "")
      .toLowerCase(),
  );

/**
 * Snapshots bundle files into packs, where neither the FlashDrive client nor the service can see
 * their names, so nothing checks again after this. Every folder on the path is held to the same
 * rules. `dist`, `build`, `target` and similar are source in some projects: the project's own
 * ignore rules decide those, and run before this.
 */
export function localOnlyReason(relativePath: string): LocalOnlyReason | null {
  for (const name of relativePath.split(/[/\\]/u).flatMap(openedNames)) {
    const reason = LOCAL_ONLY_NAMES.get(name);
    if (reason !== undefined) return reason;
    if (ENV_TEMPLATE.test(name)) continue;
    if (ENV_FILE.test(name) || CREDENTIAL_SUFFIX.test(name)) return "credentials";
  }
  return null;
}

/** Whether every machine can hold this path inside a project. U+FFFD marks an undecodable name. */
export const isPortablePath = (path: string) =>
  !/[\0\\\ufffd]/u.test(path) &&
  !/^[a-z]:/iu.test(path) &&
  path.split("/").every((segment) => segment !== "" && segment !== "." && segment !== "..");

const PRIVATE_KEY = /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----/u;
const KEY_MARKERS = ["PRIVATE KEY", "PuTTY-User-Key-File-", "AGE-SECRET-KEY-1"];

/** Finds a private key anywhere in a file, whatever its name. Text may be UTF-8 or UTF-16. */
export function holdsPrivateKey(contents: Uint8Array): boolean {
  const bytes = Buffer.from(contents.buffer, contents.byteOffset, contents.byteLength);
  const wide = (marker: string) => Buffer.from(marker, "utf16le");
  const found = KEY_MARKERS.filter(
    (marker) =>
      bytes.includes(marker) ||
      bytes.includes(wide(marker)) ||
      bytes.includes(wide(marker).swap16()),
  );
  // Prose can say "private key"; only the full header marks one.
  return found.some(
    (marker) =>
      marker !== KEY_MARKERS[0] || PRIVATE_KEY.test(bytes.toString("latin1").replaceAll("\0", "")),
  );
}
