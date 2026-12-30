// @effect-diagnostics nodeBuiltinImport:off
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import {
  type DriveObject,
  type DriveRef,
  RoamingDrive,
  RoamingDriveError,
} from "./RoamingDrive.ts";
import { isPortablePath, localOnlyReason } from "./roamingScope.ts";
import {
  blockedParent,
  captureWorkspace,
  sha256,
  type WorkspaceCapture,
} from "./workspaceCapture.ts";

const MAX_PACK_BYTES = 32 * 1024 * 1024;
const PROMOTION_ATTEMPTS = 4;
const STAT_CONCURRENCY = 8;
const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
// Unreferenced uploads younger than this may belong to a snapshot another device is still sending.
const ORPHAN_GRACE_MS = DAY_MS;

export class RestorePointError extends Schema.TaggedError<RestorePointError>()(
  "RestorePointError",
  {
    reason: Schema.Literals([
      "corrupt",
      "none-available",
      "index-missing",
      "contended",
      "destination-in-use",
      "unsafe-path",
      "unprotected",
      "workspace-changed",
      "write-failed",
    ]),
    detail: Schema.String,
    paths: Schema.Array(Schema.String),
    cause: Schema.optionalKey(Schema.Defect()),
  },
) {
  override get message(): string {
    return this.paths.length === 0 ? this.detail : `${this.detail} ${this.paths.join(", ")}`;
  }
}

const Pack = Schema.Struct({
  id: Schema.String,
  key: Schema.String,
  revision: Schema.String,
  size: Schema.Number,
  sha256: Schema.String,
});
const Entry = Schema.Struct({
  path: Schema.String,
  kind: Schema.Literals(["file", "link"]),
  sha256: Schema.String,
  size: Schema.Number,
  executable: Schema.Boolean,
  pack: Schema.Number,
  offset: Schema.Number,
});
const Manifest = Schema.Struct({
  schema: Schema.Literal("kiln-restore-point.v1"),
  id: Schema.String,
  capturedAt: Schema.Number,
  device: Schema.String,
  packs: Schema.Array(Pack),
  entries: Schema.Array(Entry),
  omitted: Schema.Array(Schema.Struct({ path: Schema.String, reason: Schema.String })),
});
type Manifest = typeof Manifest.Type;

const GoodPoint = Schema.Struct({
  id: Schema.String,
  manifestId: Schema.String,
  manifestSha256: Schema.String,
  capturedAt: Schema.Number,
  device: Schema.String,
  /** The newest good point this device had seen. Two points with one parent diverged. */
  parent: Schema.NullOr(Schema.String),
  pinned: Schema.Boolean,
});
export type GoodPoint = typeof GoodPoint.Type;

/** The only record of which points are good. An uploaded manifest that is not listed here is not. */
const Index = Schema.Struct({
  schema: Schema.Literal("kiln-restore-index.v1"),
  good: Schema.Array(GoodPoint),
  collecting: Schema.Array(Schema.String),
  cleanup: Schema.optionalKey(
    Schema.Struct({
      generation: Schema.String,
      targets: Schema.Array(
        Schema.Struct({ key: Schema.String, id: Schema.String, revision: Schema.String }),
      ),
    }),
  ),
});
type Index = typeof Index.Type;

const ManifestJson = Schema.fromJsonString(Manifest);
const IndexJson = Schema.fromJsonString(Index);
const decodeManifest = Schema.decodeUnknownEffect(ManifestJson);
const encodeManifest = Schema.encodeEffect(ManifestJson);
const decodeIndex = Schema.decodeUnknownEffect(IndexJson);
const encodeIndex = Schema.encodeEffect(IndexJson);

const indexKey = (prefix: string) => `${prefix}/index.json`;
const pointKey = (prefix: string, id: string) => `${prefix}/points/${id}.json`;
const packKey = (prefix: string, id: string, part: number) => `${prefix}/packs/${id}-${part}`;
const text = (bytes: Uint8Array) => Buffer.from(bytes).toString("utf8");
const corrupt = (detail: string, paths: ReadonlyArray<string> = []) =>
  new RestorePointError({ reason: "corrupt", detail, paths });

/** The object's current bytes. A write between the two requests starts over. */
const readLatest = Effect.fn("Roaming.readLatest")(function* (ref: DriveRef) {
  const drive = yield* RoamingDrive;
  return yield* drive.stat(ref).pipe(
    Effect.flatMap((object) => drive.read(object).pipe(Effect.map((bytes) => ({ object, bytes })))),
    Effect.retry({ times: 3, while: (error) => error.reason === "stale" }),
  );
});

/** The object a failed create ran into, or may have made after all. */
const locate = Effect.fn("Roaming.locate")(function* (key: string, failed: RoamingDriveError) {
  if (failed.reason !== "already-exists" && failed.reason !== "outcome-unknown") {
    return yield* failed;
  }
  if (failed.id !== undefined) return { id: failed.id, key };
  const drive = yield* RoamingDrive;
  const found = yield* drive.find(key);
  if (found !== null) return found;
  // A taken key that a complete listing does not show: the listing is wrong, not the key.
  return yield* failed.reason === "already-exists"
    ? new RoamingDriveError({ reason: "not-listed", key, cause: failed })
    : failed;
});

const readIndex = Effect.fn("Roaming.readIndex")(function* (ref: DriveRef) {
  const { object, bytes } = yield* readLatest(ref);
  const index = yield* decodeIndex(text(bytes)).pipe(
    Effect.mapError(() => corrupt("The restore point index is unreadable.")),
  );
  if (
    index.cleanup !== undefined &&
    (index.cleanup.targets.length !== index.collecting.length ||
      index.cleanup.targets.some((target, i) => target.key !== index.collecting[i]))
  ) {
    return yield* corrupt("Cleanup claims do not match their recorded revisions.");
  }
  return { object, index };
});

const encoded = (index: Index) =>
  encodeIndex(index).pipe(
    Effect.orDie,
    Effect.map((json) => Buffer.from(json)),
  );

/**
 * The index, created empty when there is none. Only the create can tell whether an index the
 * listing does not show exists, and doing it first gives every later step an ID to use instead.
 */
const openIndex = Effect.fn("Roaming.openIndex")(function* (prefix: string) {
  const drive = yield* RoamingDrive;
  const key = indexKey(prefix);
  const listed = yield* drive.find(key).pipe(
    Effect.catchTags({
      RoamingDriveError: (error) =>
        error.reason === "not-listed" ? Effect.succeed(null) : Effect.fail(error),
    }),
  );
  if (listed !== null) return yield* readIndex(listed);
  const empty: Index = { schema: "kiln-restore-index.v1", good: [], collecting: [] };
  return yield* drive.create(key, yield* encoded(empty)).pipe(
    Effect.map((object) => ({ object, index: empty })),
    Effect.catchTags({
      RoamingDriveError: (error) => locate(key, error).pipe(Effect.flatMap(readIndex)),
    }),
  );
});

const saveIndex = Effect.fn("Roaming.saveIndex")(function* (object: DriveObject, index: Index) {
  const drive = yield* RoamingDrive;
  yield* drive.replace(object, yield* encoded(index));
});

/** Creates an object and proves the drive holds these bytes, including after a lost reply. */
const createVerified = Effect.fn("Roaming.createVerified")(function* (
  key: string,
  bytes: Uint8Array,
) {
  const drive = yield* RoamingDrive;
  const created = yield* drive
    .create(key, bytes)
    .pipe(
      Effect.catchTags({ RoamingDriveError: (error) => locate(key, error) }),
      Effect.flatMap(readLatest),
    );
  if (sha256(created.bytes) !== sha256(bytes)) {
    return yield* corrupt("The drive returned different bytes than were uploaded.", [key]);
  }
  return created.object;
});

const nullIfMissing = <A, R>(found: Effect.Effect<A, RoamingDriveError, R>) =>
  found.pipe(
    Effect.catchTags({
      RoamingDriveError: (error) =>
        error.reason === "missing" ? Effect.succeed(null) : Effect.fail(error),
    }),
  );

const loadManifest = Effect.fn("Roaming.loadManifest")(function* (
  prefix: string,
  point: GoodPoint,
) {
  const ref = { id: point.manifestId, key: pointKey(prefix, point.id) };
  const found = yield* readLatest(ref).pipe(nullIfMissing);
  if (found === null) return yield* corrupt(`Restore point ${point.id} has no manifest.`);
  if (sha256(found.bytes) !== point.manifestSha256) {
    return yield* corrupt(`The manifest of restore point ${point.id} was altered.`);
  }
  return yield* decodeManifest(text(found.bytes)).pipe(
    Effect.mapError(() => corrupt(`The manifest of restore point ${point.id} is unreadable.`)),
  );
});

/** Which packs still hold the bytes that were verified. A deep check re-reads them. */
const soundPacks = Effect.fn("Roaming.soundPacks")(function* (
  packs: ReadonlyArray<typeof Pack.Type>,
  deep: boolean,
) {
  const drive = yield* RoamingDrive;
  const sound = yield* Effect.forEach(
    packs,
    Effect.fnUntraced(function* (pack) {
      const object = yield* drive.stat(pack).pipe(nullIfMissing);
      if (object?.revision !== pack.revision || object.size !== pack.size) return false;
      return !deep || sha256(yield* drive.read(object)) === pack.sha256;
    }),
    { concurrency: STAT_CONCURRENCY },
  );
  return new Set(sound.flatMap((isSound, position) => (isSound ? [position] : [])));
});

/**
 * Uploads a capture and promotes it to a good restore point. Uploading alone proves nothing: the
 * point becomes good only once every new object has been read back, every reused pack is still
 * present, and the index accepts it at the revision those checks ran against. Safe to repeat with
 * the same id and capture after a failure.
 */
export const publishRestorePoint = Effect.fn("Roaming.publishRestorePoint")(function* (input: {
  readonly prefix: string;
  readonly id: string;
  readonly device: string;
  readonly capturedAt: number;
  readonly capture: WorkspaceCapture;
  /** Re-reads reused packs too. Finds silent damage that a revision check cannot. */
  readonly deep?: boolean;
}) {
  const { prefix, id } = input;
  let current = yield* openIndex(prefix);
  const parent = current.index.good.findLast((point) => point.id !== id) ?? null;

  const packs: Array<typeof Pack.Type> = [];
  const stored = new Map<string, { readonly pack: number; readonly offset: number }>();
  const previous =
    parent === null
      ? null
      : yield* loadManifest(prefix, parent).pipe(
          // A damaged parent costs a full upload; it must not block a new good point.
          Effect.catchTags({ RestorePointError: () => Effect.succeed(null) }),
        );
  if (previous !== null) {
    const sound = yield* soundPacks(previous.packs, input.deep ?? false);
    const wanted = new Set(input.capture.files.map((file) => file.sha256));
    const positions = new Map<number, number>();
    for (const entry of previous.entries) {
      if (!sound.has(entry.pack) || !wanted.has(entry.sha256)) continue;
      let position = positions.get(entry.pack);
      if (position === undefined) {
        position = packs.push(previous.packs[entry.pack]!) - 1;
        positions.set(entry.pack, position);
      }
      stored.set(entry.sha256, { pack: position, offset: entry.offset });
    }
  }

  let parts: Uint8Array[] = [];
  let size = 0;
  let part = 0;
  const flush = Effect.fn("Roaming.uploadPack")(function* () {
    if (parts.length === 0) return;
    const bytes = Buffer.concat(parts);
    const object = yield* createVerified(packKey(prefix, id, part++), bytes);
    packs.push({
      id: object.id,
      key: object.key,
      revision: object.revision,
      size: bytes.length,
      sha256: sha256(bytes),
    });
    parts = [];
    size = 0;
  });
  for (const file of input.capture.files) {
    if (stored.has(file.sha256)) continue;
    if (size > 0 && size + file.bytes.length > MAX_PACK_BYTES) yield* flush();
    stored.set(file.sha256, { pack: packs.length, offset: size });
    parts.push(file.bytes);
    size += file.bytes.length;
  }
  yield* flush();

  const manifest: Manifest = {
    schema: "kiln-restore-point.v1",
    id,
    capturedAt: input.capturedAt,
    device: input.device,
    packs,
    entries: input.capture.files.map((file) => ({
      path: file.path,
      kind: file.kind,
      sha256: file.sha256,
      size: file.bytes.length,
      executable: file.executable,
      ...stored.get(file.sha256)!,
    })),
    omitted: input.capture.omitted,
  };
  const manifestBytes = Buffer.from(yield* encodeManifest(manifest).pipe(Effect.orDie));
  const uploaded = yield* createVerified(pointKey(prefix, id), manifestBytes);
  const needed = [
    ...packs,
    { ...uploaded, size: manifestBytes.length, sha256: sha256(manifestBytes) },
  ];
  const point: GoodPoint = {
    id,
    manifestId: uploaded.id,
    manifestSha256: sha256(manifestBytes),
    capturedAt: input.capturedAt,
    device: input.device,
    parent: parent?.id ?? null,
    pinned: false,
  };

  for (let tries = 0; ; tries++) {
    const { good, collecting } = current.index;
    if (good.some((known) => known.id === id && known.manifestSha256 === point.manifestSha256)) {
      return point;
    }
    if (tries === PROMOTION_ATTEMPTS) break;
    if (needed.some((object) => collecting.includes(object.key))) {
      return yield* new RestorePointError({
        reason: "contended",
        detail: "Another device is removing data this snapshot uses. Try again.",
        paths: [],
      });
    }
    if ((yield* soundPacks(needed, false)).size !== needed.length) {
      return yield* corrupt("Data for this snapshot disappeared before it was verified.");
    }
    const saved = yield* saveIndex(current.object, {
      ...current.index,
      good: [...good, point],
    }).pipe(
      Effect.as(true),
      Effect.catchTags({
        RoamingDriveError: (error) =>
          error.reason === "stale" || error.reason === "outcome-unknown"
            ? Effect.succeed(false)
            : Effect.fail(error),
      }),
    );
    if (saved) return point;
    current = yield* readIndex(current.object);
  }
  return yield* new RestorePointError({
    reason: "contended",
    detail: "Other devices kept updating the restore points. Try again.",
    paths: [],
  });
});

const isSafePath = (path: string) => isPortablePath(path) && localOnlyReason(path) === null;

const linkStaysInside = (path: string, target: string) => {
  if (NodePath.posix.isAbsolute(target) || target.includes("\\")) return false;
  const resolved = NodePath.posix.normalize(
    NodePath.posix.join(NodePath.posix.dirname(path), target),
  );
  return resolved !== ".." && !resolved.startsWith("../") && localOnlyReason(resolved) === null;
};

const loadVerifiedFiles = Effect.fn("Roaming.loadVerifiedFiles")(function* (
  prefix: string,
  point: GoodPoint,
) {
  const manifest = yield* loadManifest(prefix, point);
  const unsafe = manifest.entries.filter((entry) => !isSafePath(entry.path));
  if (unsafe.length > 0) {
    return yield* new RestorePointError({
      reason: "unsafe-path",
      detail: "The restore point names paths it must not write:",
      paths: unsafe.map((entry) => entry.path),
    });
  }
  const packs: Uint8Array[] = [];
  for (const pack of manifest.packs) {
    const found = yield* readLatest(pack).pipe(nullIfMissing);
    if (found === null || sha256(found.bytes) !== pack.sha256) {
      return yield* corrupt(`Restore point ${point.id} has a missing or damaged pack.`, [pack.key]);
    }
    packs.push(found.bytes);
  }
  const files = manifest.entries.map((entry) => ({
    ...entry,
    bytes: packs[entry.pack]?.subarray(entry.offset, entry.offset + entry.size) ?? new Uint8Array(),
  }));
  const damaged = files.filter((file) => sha256(file.bytes) !== file.sha256);
  if (damaged.length > 0) {
    return yield* corrupt(
      `Restore point ${point.id} has damaged files:`,
      damaged.map((file) => file.path),
    );
  }
  return files;
});
type VerifiedFile = Effect.Success<ReturnType<typeof loadVerifiedFiles>>[number];

export interface StagedRestore {
  readonly point: GoodPoint;
  readonly directory: string;
  readonly files: ReadonlyArray<Omit<VerifiedFile, "bytes">>;
  /** Links that point outside the project, which are not recreated. */
  readonly skippedLinks: ReadonlyArray<string>;
  /** Newer points that failed verification. */
  readonly rejected: ReadonlyArray<{ readonly id: string; readonly problem: string }>;
}

const writeFailed = (path: string, cause: unknown) =>
  new RestorePointError({
    reason: "write-failed",
    detail: "Could not write",
    paths: [path],
    cause,
  });

/**
 * Writes the newest point that still verifies into a new directory. Never touches a workspace.
 * A damaged point falls back to the one before it, unless the caller asked for it by id. A
 * connection failure never falls back.
 */
export const stageRestorePoint = Effect.fn("Roaming.stageRestorePoint")(function* (input: {
  readonly prefix: string;
  /** Must not exist yet. */
  readonly directory: string;
  readonly id?: string;
}) {
  const drive = yield* RoamingDrive;
  const listed = yield* drive.find(indexKey(input.prefix));
  if (listed === null && (yield* drive.list(`${input.prefix}/`)).length > 0) {
    return yield* new RestorePointError({
      reason: "index-missing",
      detail:
        "Snapshot data is stored here, but the index that says which snapshots are good is not listed. Try again later; nothing was changed.",
      paths: [],
    });
  }
  const good = listed === null ? [] : (yield* readIndex(listed)).index.good;
  const candidates = good
    .filter((point) => input.id === undefined || point.id === input.id)
    .toReversed();
  const rejected: Array<{ readonly id: string; readonly problem: string }> = [];
  for (const point of candidates) {
    const files = yield* loadVerifiedFiles(input.prefix, point).pipe(
      Effect.catchTags({
        RestorePointError: (error) =>
          input.id === undefined
            ? Effect.sync(() => void rejected.push({ id: point.id, problem: error.message })).pipe(
                Effect.as(null),
              )
            : Effect.fail(error),
      }),
    );
    if (files === null) continue;

    yield* Effect.tryPromise({
      try: () => NodeFSP.mkdir(input.directory, { mode: 0o700 }),
      catch: (cause) =>
        new RestorePointError({
          reason: "destination-in-use",
          detail: "Restore points are only written to a new directory:",
          paths: [input.directory],
          cause,
        }),
    });
    const skippedLinks: string[] = [];
    // Links go last, so no file is ever written through one.
    const ordered = [...files].sort(
      (a, b) => Number(a.kind === "link") - Number(b.kind === "link"),
    );
    yield* Effect.forEach(ordered, (file) =>
      Effect.tryPromise({
        try: async () => {
          const target = NodePath.join(input.directory, file.path);
          if (file.kind === "link" && !linkStaysInside(file.path, text(file.bytes))) {
            skippedLinks.push(file.path);
            return;
          }
          await NodeFSP.mkdir(NodePath.dirname(target), { recursive: true });
          if (file.kind === "link") {
            await NodeFSP.symlink(text(file.bytes), target);
            return;
          }
          const mode = file.executable ? 0o755 : 0o644;
          await NodeFSP.writeFile(target, file.bytes, { flag: "wx", mode });
          if (sha256(await NodeFSP.readFile(target)) !== file.sha256) {
            throw new Error("The written file does not match the restore point.");
          }
        },
        catch: (cause) => writeFailed(file.path, cause),
      }),
    ).pipe(
      Effect.onError(() =>
        Effect.promise(() => NodeFSP.rm(input.directory, { recursive: true, force: true })),
      ),
    );
    return {
      point,
      directory: input.directory,
      files: files.map(({ bytes: _bytes, ...file }) => file),
      skippedLinks,
      rejected,
    } satisfies StagedRestore;
  }
  return yield* new RestorePointError({
    reason: "none-available",
    detail:
      candidates.length > 0
        ? "No restore point could be verified."
        : input.id === undefined
          ? "No snapshot has been completed here yet."
          : `There is no restore point ${input.id}.`,
    paths: rejected.map(({ id }) => id),
  });
});

type Current = {
  readonly sha256: string;
  readonly kind: "file" | "link";
  readonly executable: boolean;
};

const readCurrent = async (absolute: string): Promise<Current | "other" | null> => {
  const stat = await NodeFSP.lstat(absolute).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return null;
    throw error;
  });
  if (stat === null) return null;
  if (stat.isSymbolicLink()) {
    const target = await NodeFSP.readlink(absolute, { encoding: "buffer" });
    return { sha256: sha256(target), kind: "link", executable: false };
  }
  if (!stat.isFile()) return "other";
  const bytes = await NodeFSP.readFile(absolute);
  return { sha256: sha256(bytes), kind: "file", executable: (stat.mode & 0o100) !== 0 };
};

const sameContent = (current: Current | "other" | null, expected: Current | null) =>
  current === null || current === "other" || expected === null
    ? current === expected
    : current.sha256 === expected.sha256 &&
      current.kind === expected.kind &&
      current.executable === expected.executable;

const putFile = async (
  absolute: string,
  file: Pick<VerifiedFile, "kind" | "executable" | "bytes">,
) => {
  await NodeFSP.mkdir(NodePath.dirname(absolute), { recursive: true });
  const temporary = NodePath.join(
    NodePath.dirname(absolute),
    `.kiln-restore-${NodeCrypto.randomUUID()}`,
  );
  try {
    if (file.kind === "link") await NodeFSP.symlink(text(file.bytes), temporary);
    else {
      const mode = file.executable ? 0o755 : 0o644;
      await NodeFSP.writeFile(temporary, file.bytes, { flag: "wx", mode });
    }
    await NodeFSP.rename(temporary, absolute);
  } catch (error) {
    await NodeFSP.rm(temporary, { force: true });
    throw error;
  }
};

/**
 * Copies a staged restore over the workspace. The current workspace first becomes a verified
 * restore point on `backup`, which lives on this machine. Anything that backup does not cover stops
 * the restore before the first write, a later failure puts the replaced files back, and files the
 * restore point does not know are left alone.
 */
export const applyStagedRestore = Effect.fn("Roaming.applyStagedRestore")(function* <E, R>(input: {
  readonly cwd: string;
  readonly listPaths: Effect.Effect<ReadonlyArray<string>, E, R>;
  readonly staged: StagedRestore;
  readonly backup: RoamingDrive["Service"];
  readonly backupId: string;
  readonly device: string;
}) {
  const { cwd, staged } = input;
  const capture = yield* captureWorkspace({ cwd, listPaths: input.listPaths });
  const backup = yield* publishRestorePoint({
    prefix: "before-restore",
    id: input.backupId,
    device: input.device,
    capturedAt: yield* Clock.currentTimeMillis,
    capture,
    deep: true,
  }).pipe(Effect.provideService(RoamingDrive, input.backup));

  const captured = new Map(capture.files.map((file) => [file.path, file]));
  const skipped = new Set(staged.skippedLinks);
  const wanted = staged.files.filter((file) => !skipped.has(file.path));
  const attempt = <A>(path: string, run: () => Promise<A>) =>
    Effect.tryPromise({ try: run, catch: (cause) => writeFailed(path, cause) });

  const unprotected: string[] = [];
  const pending: typeof wanted = [];
  for (const file of wanted) {
    const absolute = NodePath.join(cwd, file.path);
    const current = yield* attempt(file.path, () => readCurrent(absolute));
    const known = captured.get(file.path) ?? null;
    if ((yield* attempt(file.path, () => blockedParent(cwd, file.path))) !== null) {
      unprotected.push(file.path);
    } else if (!sameContent(current, known)) unprotected.push(file.path);
    else if (!sameContent(current, file)) pending.push(file);
  }
  if (unprotected.length > 0) {
    return yield* new RestorePointError({
      reason: "unprotected",
      detail: "Nothing was changed. These paths hold content the backup does not cover:",
      paths: unprotected,
    });
  }

  const written: typeof wanted = [];
  const rollBack = Effect.suspend(() =>
    Effect.forEach(written.toReversed(), (file) =>
      Effect.promise(async () => {
        const absolute = NodePath.join(cwd, file.path);
        // Someone edited the restored file already; their edit wins and the backup keeps the rest.
        if (!sameContent(await readCurrent(absolute), file)) return;
        const original = captured.get(file.path);
        if (original === undefined) await NodeFSP.rm(absolute, { force: true });
        else await putFile(absolute, original);
      }),
    ),
  );
  yield* Effect.forEach(pending, (file) =>
    Effect.gen(function* () {
      const absolute = NodePath.join(cwd, file.path);
      const source = NodePath.join(staged.directory, file.path);
      const bytes = yield* attempt(file.path, async () =>
        file.kind === "link"
          ? await NodeFSP.readlink(source, { encoding: "buffer" })
          : await NodeFSP.readFile(source),
      );
      if (sha256(bytes) !== file.sha256) {
        return yield* corrupt("The staged copy was modified:", [file.path]);
      }
      const current = yield* attempt(file.path, () => readCurrent(absolute));
      if (!sameContent(current, captured.get(file.path) ?? null)) {
        return yield* new RestorePointError({
          reason: "workspace-changed",
          detail: "The workspace changed during the restore, so it was undone:",
          paths: [file.path],
        });
      }
      yield* attempt(file.path, () => putFile(absolute, { ...file, bytes }));
      written.push(file);
    }),
  ).pipe(Effect.onError(() => rollBack));

  const restored = new Set(wanted.map((file) => file.path));
  return {
    backup,
    written: written.map((file) => file.path),
    leftAlone: capture.files.map((file) => file.path).filter((path) => !restored.has(path)),
  };
});

/**
 * Keeps the two newest points of each device, everything from the last day, the newest of each day
 * for two weeks, the newest of each week for eight, and every pinned point.
 */
export function retainedPoints(
  good: ReadonlyArray<GoodPoint>,
  now: number,
): ReadonlyArray<GoodPoint> {
  const buckets = new Set<string>();
  const perDevice = new Map<string, number>();
  return good
    .toReversed()
    .filter((point) => {
      const age = now - point.capturedAt;
      const newer = perDevice.get(point.device) ?? 0;
      perDevice.set(point.device, newer + 1);
      const bucket =
        age < 14 * DAY_MS
          ? `day:${Math.floor(point.capturedAt / DAY_MS)}`
          : age < 56 * DAY_MS
            ? `week:${Math.floor(point.capturedAt / (7 * DAY_MS))}`
            : null;
      const first = bucket !== null && !buckets.has(bucket);
      if (bucket !== null) buckets.add(bucket);
      return point.pinned || newer < 2 || age < DAY_MS || first;
    })
    .toReversed();
}

/**
 * Drops points that retention no longer keeps, then the data only they used. The index records what
 * is about to go before anything is deleted, which makes a concurrent promotion lose its revision
 * check and look again.
 */
export const pruneRestorePoints = Effect.fn("Roaming.pruneRestorePoints")(function* (
  prefix: string,
) {
  const drive = yield* RoamingDrive;
  const now = yield* Clock.currentTimeMillis;
  const listed = yield* drive.find(indexKey(prefix));
  if (listed === null) return { dropped: [], deleted: 0 };
  const { object, index } = yield* readIndex(listed);
  // A retry finishes exactly the interrupted batch. Retention is recalculated
  // only when starting a fresh batch, never while another collector may be active.
  const kept = index.cleanup ? index.good : retainedPoints(index.good, now);
  const used = new Set<string>([indexKey(prefix)]);
  const usedIds = new Set<string>([object.id]);
  for (const point of kept) {
    used.add(pointKey(prefix, point.id));
    usedIds.add(point.manifestId);
    for (const pack of (yield* loadManifest(prefix, point)).packs) {
      used.add(pack.key);
      usedIds.add(pack.id);
    }
  }
  const eligible = (ref: DriveRef) =>
    !used.has(ref.key) &&
    !usedIds.has(ref.id) &&
    ref.key.startsWith(prefix + "/") &&
    isPortablePath(ref.key) &&
    /^(?:points\/[^/]+\.json|packs\/[^/]+-\d+)$/u.test(ref.key.slice(prefix.length + 1));
  const dropped = index.good.filter((point) => !kept.includes(point)).map((point) => point.id);
  let cleanup = index.cleanup;
  if (!cleanup && index.collecting.length > 0) {
    // An older client saved keys without revisions. Keep restore available,
    // but never infer which version it intended to delete.
    return yield* corrupt("Interrupted legacy cleanup has no recorded revisions.");
  }
  if (!cleanup) {
    const droppedKeys = new Set(dropped.map((id) => pointKey(prefix, id)));
    const targets = (yield* drive.list(prefix + "/"))
      .filter(
        (candidate) =>
          eligible(candidate) &&
          (droppedKeys.has(candidate.key) || now - candidate.createdAt >= ORPHAN_GRACE_MS),
      )
      .map(({ id, key, revision }) => ({ id, key, revision }));
    if (!targets.length) return { dropped: [], deleted: 0 };
    cleanup = { generation: NodeCrypto.randomUUID(), targets };
    yield* saveIndex(object, {
      ...index,
      good: kept,
      collecting: targets.map((candidate) => candidate.key),
      cleanup,
    });
  }
  if (!cleanup.targets.every(eligible))
    return yield* corrupt("Cleanup would remove protected data.");
  let deleted = 0;
  for (const target of cleanup.targets) {
    const current = yield* drive.stat(target).pipe(nullIfMissing);
    // Another worker may have finished this batch and the key may already
    // have been reused. Never substitute a newer version for the claimed one.
    if (
      !current ||
      current.key !== target.key ||
      current.id !== target.id ||
      current.revision !== target.revision
    )
      continue;
    const removed = yield* drive.remove(current).pipe(Effect.as(true), nullIfMissing);
    if (removed) deleted++;
  }
  for (let tries = 0; tries < PROMOTION_ATTEMPTS; tries++) {
    const latest = yield* readIndex(object);
    if (latest.index.cleanup?.generation !== cleanup.generation) return { dropped, deleted };
    const cleared = yield* saveIndex(latest.object, {
      schema: latest.index.schema,
      good: latest.index.good,
      collecting: [],
    }).pipe(
      Effect.as(true),
      Effect.catchTags({
        RoamingDriveError: (error) =>
          error.reason === "stale" ? Effect.succeed(false) : Effect.fail(error),
      }),
    );
    if (cleared) return { dropped, deleted };
  }
  return yield* new RestorePointError({
    reason: "contended",
    detail: "Cleanup finished but its claims are still pending. Retry cleanup.",
    paths: [],
  });
});
