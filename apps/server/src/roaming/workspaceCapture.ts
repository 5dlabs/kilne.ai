// @effect-diagnostics nodeBuiltinImport:off
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import {
  holdsPrivateKey,
  isPortablePath,
  localOnlyReason,
  type LocalOnlyReason,
} from "./roamingScope.ts";

const CAPTURE_ATTEMPTS = 3;
// Filesystem timestamps are coarse, so a write just before the scan can leave them unchanged.
const RACY_WINDOW_NS = 2_000_000_000n;
const READ_CONCURRENCY = 8;

export class WorkspaceCaptureError extends Schema.TaggedError<WorkspaceCaptureError>()(
  "WorkspaceCaptureError",
  {
    reason: Schema.Literals([
      "still-changing",
      "unreadable",
      "too-large",
      "incomplete",
      "invalid-root",
    ]),
    paths: Schema.Array(Schema.String),
    cause: Schema.optionalKey(Schema.Defect()),
  },
) {
  override get message(): string {
    if (this.reason === "invalid-root") return "Select a directory inside a Git checkout.";
    if (this.reason === "too-large")
      return "The workspace exceeds the preview size limit. Select a smaller folder.";
    if (this.reason === "incomplete")
      return "Git returned an incomplete file list. Select a smaller folder.";
    return this.reason === "still-changing"
      ? `The workspace kept changing during the snapshot: ${this.paths.join(", ")}`
      : `Could not read ${this.paths.join(", ")} for the snapshot.`;
  }
}

export interface CapturedFile {
  readonly path: string;
  readonly kind: "file" | "link";
  /** File contents, or the link target. */
  readonly bytes: Uint8Array;
  readonly sha256: string;
  readonly executable: boolean;
}

export interface WorkspaceCapture {
  readonly files: ReadonlyArray<CapturedFile>;
  readonly omitted: ReadonlyArray<{ readonly path: string; readonly reason: OmittedReason }>;
}
/** `unsupported-name`: a restore on another machine could not write it. */
export type OmittedReason = LocalOnlyReason | "unsupported-type" | "unsupported-name";

const omittedByName = (path: string): OmittedReason | null =>
  localOnlyReason(path) ?? (isPortablePath(path) ? null : "unsupported-name");

export const sha256 = (bytes: Uint8Array): string =>
  NodeCrypto.createHash("sha256").update(bytes).digest("hex");

interface Seen {
  readonly size: bigint;
  readonly signature: string;
  readonly changedAtNs: bigint;
  readonly kind: "file" | "link" | "other";
  readonly executable: boolean;
}

/** The first folder on the path that is a link or a file. Going through it could leave the project. */
export const blockedParent = async (
  cwd: string,
  path: string,
  known = new Map<string, Promise<"folder" | "blocked" | "absent">>(),
): Promise<string | null> => {
  const segments = path.split("/").slice(0, -1);
  for (let depth = 1; depth <= segments.length; depth++) {
    const parent = segments.slice(0, depth).join("/");
    let kind = known.get(parent);
    if (kind === undefined) {
      kind = NodeFSP.lstat(NodePath.join(cwd, parent)).then(
        (stat) => (stat.isDirectory() ? "folder" : "blocked"),
        (error: NodeJS.ErrnoException) => {
          if (error.code === "ENOENT") return "absent";
          throw error;
        },
      );
      known.set(parent, kind);
    }
    const found = await kind;
    if (found === "absent") return null;
    if (found === "blocked") return parent;
  }
  return null;
};

type Folders = NonNullable<Parameters<typeof blockedParent>[2]>;

const look = async (cwd: string, path: string, folders: Folders): Promise<Seen | null> => {
  // Git keeps listing files of a folder that was swapped for a link. They are not in the project.
  if ((await blockedParent(cwd, path, folders)) !== null) return null;
  const stat = await NodeFSP.lstat(NodePath.join(cwd, path), { bigint: true }).catch(
    (error: NodeJS.ErrnoException) => {
      // A listed path that is gone is an uncommitted deletion, which its absence records.
      if (error.code === "ENOENT" || error.code === "ENOTDIR") return null;
      throw error;
    },
  );
  if (stat === null) return null;
  return {
    size: stat.size,
    signature: `${stat.ino}:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}:${stat.mode}`,
    changedAtNs: stat.mtimeNs > stat.ctimeNs ? stat.mtimeNs : stat.ctimeNs,
    kind: stat.isFile() ? "file" : stat.isSymbolicLink() ? "link" : "other",
    executable: stat.isFile() && (stat.mode & 0o100n) !== 0n,
  };
};

const readEntry = async (cwd: string, path: string, kind: "file" | "link") => {
  const absolute = NodePath.join(cwd, path);
  if (kind === "link")
    return new Uint8Array(await NodeFSP.readlink(absolute, { encoding: "buffer" }));
  const flags = NodeFS.constants.O_RDONLY | (NodeFS.constants.O_NOFOLLOW ?? 0);
  return new Uint8Array(await NodeFSP.readFile(absolute, { flag: flags }));
};

/**
 * Captures the workspace as it was at one instant. Every path is scanned, read, then scanned again:
 * if nothing moved between the scans, all bytes coexisted throughout. Otherwise the capture fails
 * instead of mixing two versions of the source.
 */
export const captureWorkspace = Effect.fn("Roaming.captureWorkspace")(function* <E, R>(input: {
  readonly cwd: string;
  readonly maxBytes?: number;
  /** Tracked and untracked paths that the project's ignore rules keep. */
  readonly listPaths: Effect.Effect<ReadonlyArray<string>, E, R>;
}) {
  const attempt = <A>(path: string, run: () => Promise<A>) =>
    Effect.tryPromise({
      try: run,
      catch: (cause) => new WorkspaceCaptureError({ reason: "unreadable", paths: [path], cause }),
    });
  const scan = Effect.gen(function* () {
    const paths = [...new Set(yield* input.listPaths)].sort();
    const folders: Folders = new Map();
    const seen = yield* Effect.forEach(
      paths,
      (path) =>
        omittedByName(path) === null
          ? attempt(path, () => look(input.cwd, path, folders)).pipe(
              Effect.map((found) => [path, found] as const),
            )
          : Effect.succeed([path, null] as const),
      { concurrency: READ_CONCURRENCY },
    );
    return new Map(seen);
  });

  const cache = new Map<string, { readonly signature: string; readonly bytes: Uint8Array }>();
  let changed: ReadonlyArray<string> = [];
  for (let round = 0; round < CAPTURE_ATTEMPTS; round++) {
    const startedNs = BigInt(yield* Clock.currentTimeMillis) * 1_000_000n;
    const before = yield* scan;
    const readable = [...before].flatMap(([path, seen]) =>
      seen === null || seen.kind === "other" ? [] : [{ path, seen, kind: seen.kind }],
    );
    if (
      input.maxBytes !== undefined &&
      readable.reduce((sum, { seen }) => sum + seen.size, 0n) > BigInt(input.maxBytes)
    ) {
      return yield* new WorkspaceCaptureError({ reason: "too-large", paths: [] });
    }
    const vanished = new Set<string>();
    yield* Effect.forEach(
      readable,
      ({ path, seen, kind }) =>
        cache.get(path)?.signature === seen.signature
          ? Effect.void
          : attempt(path, () => readEntry(input.cwd, path, kind)).pipe(
              Effect.map((bytes) => void cache.set(path, { signature: seen.signature, bytes })),
              // Deleted or swapped for a link since the scan; the second scan decides.
              Effect.catchTags({
                WorkspaceCaptureError: (error) => {
                  const code = (error.cause as NodeJS.ErrnoException | undefined)?.code;
                  return code === "ENOENT" || code === "ELOOP" || code === "EINVAL"
                    ? Effect.sync(() => void vanished.add(path))
                    : Effect.fail(error);
                },
              }),
            ),
      { concurrency: READ_CONCURRENCY },
    );
    const after = yield* scan;
    const moved = [...new Set([...before.keys(), ...after.keys()])].filter(
      (path) => vanished.has(path) || before.get(path)?.signature !== after.get(path)?.signature,
    );
    const racy = readable.filter(
      ({ path, seen }) => !moved.includes(path) && seen.changedAtNs >= startedNs - RACY_WINDOW_NS,
    );
    const rewritten = yield* Effect.forEach(
      racy,
      ({ path, kind }) =>
        attempt(path, () => readEntry(input.cwd, path, kind)).pipe(
          Effect.map((bytes) => {
            const same = Buffer.compare(bytes, cache.get(path)!.bytes) === 0;
            if (!same) cache.delete(path);
            return same ? [] : [path];
          }),
        ),
      { concurrency: READ_CONCURRENCY },
    );
    changed = [...moved, ...rewritten.flat()];
    if (changed.length > 0) continue;

    const files: CapturedFile[] = [];
    const omitted: Array<{ readonly path: string; readonly reason: OmittedReason }> = [];
    for (const [path, seen] of before) {
      const reason = omittedByName(path);
      if (reason !== null) omitted.push({ path, reason });
      else if (seen?.kind === "other") omitted.push({ path, reason: "unsupported-type" });
      else if (seen !== null) {
        const bytes = cache.get(path)!.bytes;
        if (seen.kind === "file" && holdsPrivateKey(bytes)) {
          omitted.push({ path, reason: "credentials" });
        } else {
          files.push({
            path,
            kind: seen.kind === "link" ? "link" : "file",
            bytes,
            sha256: sha256(bytes),
            executable: seen.executable,
          });
        }
      }
    }
    return { files, omitted } satisfies WorkspaceCapture;
  }
  return yield* new WorkspaceCaptureError({ reason: "still-changing", paths: changed });
});
