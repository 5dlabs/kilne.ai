// @effect-diagnostics nodeBuiltinImport:off
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import {
  type DriveObject,
  type DriveRef,
  RoamingDrive,
  RoamingDriveError,
} from "./RoamingDrive.ts";

const isRoamingDriveError = Schema.is(RoamingDriveError);

const failure = (key: string) => (cause: unknown) => {
  if (isRoamingDriveError(cause)) return cause;
  const code = (cause as NodeJS.ErrnoException).code;
  const reason =
    code === "EEXIST" ? "already-exists" : code === "ENOENT" ? "missing" : "unavailable";
  return new RoamingDriveError({ reason, key, cause });
};

/** A drive in a directory on this machine, for backups that must work offline. One process only. */
export const makeLocalDrive = Effect.fn("LocalDrive.make")(function* (root: string) {
  const writes = yield* Semaphore.make(1);
  const describe = async (key: string): Promise<DriveObject> => {
    const stat = await NodeFSP.stat(NodePath.join(root, key), { bigint: true });
    const revision = `${stat.ino}:${stat.mtimeNs}:${stat.size}`;
    return { id: key, key, revision, size: Number(stat.size), createdAt: Number(stat.birthtimeMs) };
  };
  const requireRevision = async (object: DriveObject) => {
    if ((await describe(object.key)).revision !== object.revision) {
      throw new RoamingDriveError({ reason: "stale", key: object.key });
    }
  };
  const writeThrough = async (
    key: string,
    bytes: Uint8Array,
    commit: (temporary: string, target: string) => Promise<void>,
  ) => {
    const target = NodePath.join(root, key);
    await NodeFSP.mkdir(NodePath.dirname(target), { recursive: true, mode: 0o700 });
    const temporary = `${target}.${NodeCrypto.randomUUID()}.partial`;
    try {
      const file = await NodeFSP.open(temporary, "wx", 0o600);
      try {
        await file.writeFile(bytes);
        await file.sync();
      } finally {
        await file.close();
      }
      await commit(temporary, target);
    } finally {
      await NodeFSP.rm(temporary, { force: true });
    }
    return describe(key);
  };
  const attempt = <A>(key: string, run: () => Promise<A>) =>
    Effect.tryPromise({ try: run, catch: failure(key) });

  const list = Effect.fn("LocalDrive.list")((prefix: string) =>
    attempt(prefix, async () => {
      const names = await NodeFSP.readdir(root, { recursive: true, withFileTypes: true }).catch(
        (error: NodeJS.ErrnoException) => {
          if (error.code === "ENOENT") return [];
          throw error;
        },
      );
      const keys = names
        .filter((entry) => entry.isFile() && !entry.name.endsWith(".partial"))
        .map((entry) => NodePath.relative(root, NodePath.join(entry.parentPath, entry.name)))
        .map((path) => path.split(NodePath.sep).join("/"))
        .filter((key) => key.startsWith(prefix));
      return Promise.all(keys.map(describe));
    }),
  );
  const stat = Effect.fn("LocalDrive.stat")((object: DriveRef) =>
    attempt(object.key, () => describe(object.key)),
  );
  const find = Effect.fn("LocalDrive.find")((key: string) =>
    stat({ id: key, key }).pipe(
      Effect.catchTags({
        RoamingDriveError: (error) =>
          error.reason === "missing" ? Effect.succeed(null) : Effect.fail(error),
      }),
    ),
  );
  const read = Effect.fn("LocalDrive.read")((object: DriveObject) =>
    attempt(object.key, async () => {
      await requireRevision(object);
      return new Uint8Array(await NodeFSP.readFile(NodePath.join(root, object.key)));
    }),
  );
  // link() refuses an existing name, so a create can neither overwrite nor show partial bytes.
  const create = Effect.fn("LocalDrive.create")((key: string, bytes: Uint8Array) =>
    attempt(key, () => writeThrough(key, bytes, NodeFSP.link)).pipe(writes.withPermit),
  );
  const replace = Effect.fn("LocalDrive.replace")((object: DriveObject, bytes: Uint8Array) =>
    attempt(object.key, async () => {
      await requireRevision(object);
      await writeThrough(object.key, bytes, NodeFSP.rename);
    }).pipe(writes.withPermit),
  );
  const remove = Effect.fn("LocalDrive.remove")((object: DriveObject) =>
    attempt(object.key, async () => {
      await requireRevision(object);
      await NodeFSP.rm(NodePath.join(root, object.key));
    }).pipe(writes.withPermit),
  );
  return RoamingDrive.of({ list, find, stat, read, create, replace, remove });
});
