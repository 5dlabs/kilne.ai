// @effect-diagnostics nodeBuiltinImport:off - synthetic workspace fixture.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

import { publishRestorePoint, stageRestorePoint } from "./RestorePoints.ts";
import {
  type DriveObject,
  type DriveRef,
  RoamingDrive,
  RoamingDriveError,
} from "./RoamingDrive.ts";
import { captureWorkspace } from "./workspaceCapture.ts";

export const PREFIX = "kiln/demo";

/** A synthetic project in a temporary folder, with snapshots of it kept on `drive`. */
export const makeWorkspace = Effect.fnUntraced(function* (drive: RoamingDrive["Service"]) {
  const fileSystem = yield* FileSystem.FileSystem;
  const root = yield* fileSystem.makeTempDirectoryScoped({ prefix: "kiln-roaming-" });
  const cwd = NodePath.join(root, "work");
  yield* Effect.promise(() => NodeFSP.mkdir(cwd));
  const write = (path: string, contents: string | Uint8Array, mode = 0o644) =>
    Effect.promise(async () => {
      const target = NodePath.join(cwd, path);
      await NodeFSP.mkdir(NodePath.dirname(target), { recursive: true });
      await NodeFSP.writeFile(target, contents);
      await NodeFSP.chmod(target, mode);
    });
  const read = (path: string, from = cwd) =>
    Effect.promise(() => NodeFSP.readFile(NodePath.join(from, path), "utf8").catch(() => null));
  const listPaths = Effect.promise(async () => {
    const entries = await NodeFSP.readdir(cwd, { recursive: true, withFileTypes: true });
    return entries
      .filter((entry) => !entry.isDirectory())
      .map((entry) => NodePath.relative(cwd, NodePath.join(entry.parentPath, entry.name)));
  });
  const snapshot = (id: string, options: { device?: string; deep?: boolean; at?: number } = {}) =>
    captureWorkspace({ cwd, listPaths }).pipe(
      Effect.flatMap((capture) =>
        publishRestorePoint({
          prefix: PREFIX,
          id,
          device: options.device ?? "laptop",
          capturedAt: options.at ?? 0,
          capture,
          ...(options.deep === undefined ? {} : { deep: options.deep }),
        }),
      ),
      Effect.provideService(RoamingDrive, drive),
    );
  const stage = (name: string, id?: string) =>
    stageRestorePoint({
      prefix: PREFIX,
      directory: NodePath.join(root, name),
      ...(id === undefined ? {} : { id }),
    }).pipe(Effect.provideService(RoamingDrive, drive));
  return { root, cwd, write, read, listPaths, snapshot, stage };
});

type Operation = "list" | "find" | "stat" | "read" | "create" | "replace" | "remove";
type Fault = "unavailable" | "lost-before" | "lost-after";

/** An in-memory drive with the documented create, revision and lost-reply behavior. */
export const makeFakeDrive = () => {
  const objects = new Map<string, DriveObject & { bytes: Uint8Array }>();
  const calls: Array<{ readonly operation: Operation; readonly key: string }> = [];
  let revisions = 0;
  /** `complete: false` is what the drive admits. A hidden key with `complete: true` is a wrong list. */
  let listing = { complete: true, hidden: (_key: string): boolean => false };
  let intercept: (
    operation: Operation,
    key: string,
  ) => Fault | Effect.Effect<void> | undefined = () => undefined;

  const run = <A>(operation: Operation, key: string, act: (now: number) => A) =>
    Effect.gen(function* () {
      calls.push({ operation, key });
      const found = intercept(operation, key);
      if (found === "unavailable")
        return yield* new RoamingDriveError({ reason: "unavailable", key });
      if (found === "lost-before") {
        return yield* new RoamingDriveError({ reason: "outcome-unknown", key });
      }
      if (found !== undefined && found !== "lost-after") yield* found;
      const now = yield* Clock.currentTimeMillis;
      const result = yield* Effect.try({
        try: () => act(now),
        catch: (error) => error as RoamingDriveError,
      });
      if (found === "lost-after") {
        return yield* new RoamingDriveError({ reason: "outcome-unknown", key });
      }
      return result;
    });
  const expectRevision = (object: DriveObject) => {
    const stored = objects.get(object.key);
    if (stored === undefined) throw new RoamingDriveError({ reason: "missing", key: object.key });
    if (stored.revision !== object.revision) {
      throw new RoamingDriveError({ reason: "stale", key: object.key });
    }
    return stored;
  };
  const store = (key: string, bytes: Uint8Array, createdAt: number) => {
    const revision = String(++revisions);
    const object = { id: `doc-${key}`, key, revision, size: bytes.length, createdAt };
    objects.set(key, { ...object, bytes: new Uint8Array(bytes) });
    return object;
  };

  const listed = (prefix: string) =>
    [...objects.values()]
      .filter((object) => object.key.startsWith(prefix) && !listing.hidden(object.key))
      .map(({ bytes: _bytes, ...object }) => object);
  const requireComplete = (key: string) => {
    if (!listing.complete) throw new RoamingDriveError({ reason: "not-listed", key });
  };

  const drive = RoamingDrive.of({
    list: (prefix) =>
      run("list", prefix, () => {
        requireComplete(prefix);
        return listed(prefix);
      }),
    find: (key) =>
      run("find", key, () => {
        const found = listed(key).find((object) => object.key === key);
        if (found === undefined) requireComplete(key);
        return found ?? null;
      }),
    stat: ({ id, key }: DriveRef) =>
      run("stat", key, () => {
        const found = [...objects.values()].find((object) => object.id === id);
        if (found === undefined) throw new RoamingDriveError({ reason: "missing", key });
        const { bytes: _bytes, ...object } = found;
        return object;
      }),
    read: (object) => run("read", object.key, () => expectRevision(object).bytes),
    create: (key, bytes) =>
      run("create", key, (now) => {
        if (objects.has(key)) throw new RoamingDriveError({ reason: "already-exists", key });
        return store(key, bytes, now);
      }),
    replace: (object, bytes) =>
      run("replace", object.key, () => {
        store(object.key, bytes, expectRevision(object).createdAt);
      }),
    remove: (object) =>
      run("remove", object.key, () => {
        expectRevision(object);
        objects.delete(object.key);
      }),
  });
  return {
    drive,
    objects,
    calls,
    setIntercept: (next: typeof intercept) => {
      intercept = next;
    },
    setListing: (next: Partial<typeof listing>) => {
      listing = { ...listing, ...next };
    },
    /** Damages stored bytes without changing the revision, as failing storage would. */
    damage: (key: string) => {
      const object = objects.get(key)!;
      object.bytes = object.bytes.map((byte, position) => (position === 0 ? byte ^ 0xff : byte));
    },
  };
};
