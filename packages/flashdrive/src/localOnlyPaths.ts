import * as Schema from "effect/Schema";

/** Why a path stays on this machine. */
export const LocalOnlyReason = Schema.Literals([
  "git",
  "env-file",
  "credentials",
  "dependencies",
  "cache",
  "system",
]);
export type LocalOnlyReason = typeof LocalOnlyReason.Type;

const DEPENDENCY_DIRECTORIES = new Set([
  "node_modules",
  "bower_components",
  ".pnpm-store",
  ".venv",
  "venv",
]);

const CACHE_NAMES = new Set([
  ".cache",
  ".gradle",
  ".mypy_cache",
  ".next",
  ".nuxt",
  ".parcel-cache",
  ".pytest_cache",
  ".ruff_cache",
  ".svelte-kit",
  ".turbo",
  ".vite",
  "__pycache__",
  "target",
]);

const CREDENTIAL_NAMES = new Set([
  ".aws",
  ".dev.vars",
  ".git-credentials",
  ".gnupg",
  ".kube",
  ".netrc",
  ".npmrc",
  ".pypirc",
  ".ssh",
  "_netrc",
  "credentials.json",
  "id_dsa",
  "id_ecdsa",
  "id_ed25519",
  "id_rsa",
]);

const SYSTEM_NAMES = new Set([".ds_store", "desktop.ini", "thumbs.db"]);

const CREDENTIAL_FILE = /\.(?:jks|key|keystore|p12|pem|pfx)$/;
const ENV_FILE = /^\.env(?:\..+)?$/;
const SHAREABLE_ENV_FILE = /^\.env\.(?:example|sample|template)$/;

// HFS+ ignores these code points, so ".g\u200cit" opens ".git" there.
const IGNORED_CODE_POINTS = /[\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g;

const segmentReason = (segment: string): LocalOnlyReason | undefined => {
  // Windows drops trailing dots and spaces, so ".git." opens ".git" there.
  const name = segment
    .replace(IGNORED_CODE_POINTS, "")
    .replace(/[. ]+$/, "")
    .toLowerCase();
  if (name === ".git" || name === "git~1") return "git";
  if (ENV_FILE.test(name) && !SHAREABLE_ENV_FILE.test(name)) return "env-file";
  if (CREDENTIAL_NAMES.has(name) || CREDENTIAL_FILE.test(name)) return "credentials";
  if (DEPENDENCY_DIRECTORIES.has(name)) return "dependencies";
  if (CACHE_NAMES.has(name) || name.endsWith(".tsbuildinfo")) return "cache";
  if (SYSTEM_NAMES.has(name)) return "system";
  return undefined;
};

/**
 * Names a reason to keep a path local, or `undefined` when it may be shared. This is a backstop for
 * well-known names, not a selection policy: it reads neither `.gitignore` nor file contents.
 */
export const localOnlyReason = (path: string): LocalOnlyReason | undefined => {
  for (const segment of path.split(/[/\\]/)) {
    const reason = segmentReason(segment);
    if (reason !== undefined) return reason;
  }
  return undefined;
};
