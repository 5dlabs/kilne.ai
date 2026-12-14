import { PGlite } from "@electric-sql/pglite";
import { PgClient } from "@effect/sql-pg/PgClient";
import { describe, expect, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as PgDrizzle from "drizzle-orm/effect-postgres";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as SqlError from "effect/sql/SqlError";

import * as RelayDb from "../db.ts";
import * as UserSettings from "./UserSettings.ts";

function toSqlError(cause: unknown, fallback: string): SqlError.SqlError {
  return new SqlError.SqlError({
    reason: new SqlError.UnknownError({
      cause,
      message: cause instanceof Error ? cause.message : fallback,
    }),
  });
}

function makePgliteDb(pg: PGlite): Effect.Effect<RelayDb.RelayDb["Service"]> {
  const client = {
    withTransaction: <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      Effect.acquireUseRelease(
        Effect.tryPromise({
          try: () => pg.query("BEGIN"),
          catch: (cause) => toSqlError(cause, "BEGIN failed"),
        }),
        () => effect,
        (_, exit) =>
          Effect.promise(() =>
            pg.query(exit._tag === "Success" ? "COMMIT" : "ROLLBACK"),
          ).pipe(Effect.orDie),
      ),
    unsafe: (query: string, params?: ReadonlyArray<unknown>) => {
      const sqlParams = params ? [...params] : [];
      const exec = (rowMode?: "array") =>
        Effect.tryPromise({
          try: async () => {
            const res = await pg.query(
              query,
              sqlParams,
              rowMode ? { rowMode } : undefined,
            );
            return res.rows;
          },
          catch: (cause) => toSqlError(cause, "Query failed"),
        });
      return {
        values: exec("array") as Effect.Effect<
          ReadonlyArray<ReadonlyArray<unknown>>,
          SqlError.SqlError
        >,
        withoutTransform: exec(),
        raw: exec(),
      };
    },
  } as unknown as PgClient;

  return PgDrizzle.makeWithDefaults().pipe(
    Effect.provideService(PgClient, client),
  ) as unknown as Effect.Effect<RelayDb.RelayDb["Service"]>;
}

const layerPgliteUserSettings = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const pg = yield* Effect.acquireRelease(
    Effect.promise(() => PGlite.create()),
    (client) => Effect.promise(() => client.close()),
  );
  const migrationsDir = yield* path.fromFileUrl(
    new URL("../../migrations/postgres/", import.meta.url),
  );
  const migrations = (yield* fs.readDirectory(migrationsDir)).toSorted();
  yield* Effect.forEach(migrations, (name) =>
    fs
      .readFileString(`${migrationsDir}${name}/migration.sql`)
      .pipe(Effect.flatMap((migration) => Effect.promise(() => pg.exec(migration)))),
  );
  const db = yield* makePgliteDb(pg);
  return { db, pg };
});

describe("UserSettings", () => {
  it.effect("reads, creates, updates with CAS, rejects conflicts and oversized payloads", () =>
    Effect.gen(function* () {
      const { db } = yield* layerPgliteUserSettings;
      const layer = UserSettings.layer.pipe(
        Layer.provide(Layer.succeed(RelayDb.RelayDb, db)),
      );

      yield* Effect.gen(function* () {
        const service = yield* UserSettings.UserSettings;

        // 1. Empty user starts at revision 0
        expect(yield* service.get({ userId: "user-1" })).toEqual({
          revision: 0,
          settings: {},
          updatedAt: null,
        });

        // 2. First write with expectedRevision: 0 creates revision 1
        const created = yield* service.put({
          userId: "user-1",
          settings: { chatWidth: "wide", language: "en" },
          sharedServerDefaults: { autoResumeLimitedThreads: true },
          expectedRevision: 0,
        });
        expect(created.revision).toBe(1);
        expect(created.settings).toEqual({ chatWidth: "wide", language: "en" });
        expect(created.sharedServerDefaults).toEqual({ autoResumeLimitedThreads: true });
        expect(typeof created.updatedAt).toBe("string");

        // 3. Repeat create with expectedRevision: 0 fails with conflict holding revision 1
        const duplicateCreateError = yield* Effect.flip(
          service.put({
            userId: "user-1",
            settings: { chatWidth: "narrow" },
            expectedRevision: 0,
          }),
        );
        expect(duplicateCreateError._tag).toBe("UserSettingsRevisionConflictError");
        if (duplicateCreateError._tag === "UserSettingsRevisionConflictError") {
          expect(duplicateCreateError.current.revision).toBe(1);
          expect(duplicateCreateError.current.settings).toEqual({
            chatWidth: "wide",
            language: "en",
          });
        }

        // 4. Compare-and-swap update from revision 1 -> 2
        const updated = yield* service.put({
          userId: "user-1",
          settings: { chatWidth: "narrow" },
          expectedRevision: 1,
        });
        expect(updated.revision).toBe(2);
        expect(updated.settings).toEqual({ chatWidth: "narrow" });
        expect(updated.sharedServerDefaults).toBeUndefined();

        // 5. Stale revision fails with current revision 2
        const staleError = yield* Effect.flip(
          service.put({
            userId: "user-1",
            settings: { chatWidth: "comfortable" },
            expectedRevision: 1,
          }),
        );
        expect(staleError._tag).toBe("UserSettingsRevisionConflictError");
        if (staleError._tag === "UserSettingsRevisionConflictError") {
          expect(staleError.current.revision).toBe(2);
        }

        // 6. Unconditional upsert bumps revision to 3
        const forced = yield* service.put({
          userId: "user-1",
          settings: { chatWidth: "comfortable" },
        });
        expect(forced.revision).toBe(3);
        expect(yield* service.get({ userId: "user-1" })).toEqual(forced);

        // 7. Payload over 64 KiB is rejected
        const oversizedError = yield* Effect.flip(
          service.put({
            userId: "user-1",
            settings: { blob: "x".repeat(UserSettings.RELAY_USER_SETTINGS_MAX_BYTES) },
          }),
        );
        expect(oversizedError._tag).toBe("UserSettingsTooLargeError");
      }).pipe(Effect.provide(layer));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});
