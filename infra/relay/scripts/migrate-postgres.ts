import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import * as NodePath from "@effect/platform-node/NodePath";
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as PgClient from "@effect/sql-pg/PgClient";
import * as Config from "effect/Config";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Redacted from "effect/Redacted";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as Schema from "effect/Schema";
import * as SqlError from "effect/sql/SqlError";

import { parseRelayDatabaseUrl } from "../src/dbConfig.ts";

class MigrateDatabaseConfigError extends Schema.TaggedError<MigrateDatabaseConfigError>()(
  "MigrateDatabaseConfigError",
  {
    message: Schema.String,
  },
) {}

function parseEnvFile(contents: string): Readonly<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const rawLine of contents.split(/\r?\n/u)) {
    const line = rawLine.trim();
    if (line.length === 0 || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq === -1) continue;
    const key = line
      .slice(0, eq)
      .replace(/^export\s+/u, "")
      .trim();
    const val = line.slice(eq + 1).trim();
    if (key.length > 0) out[key] = val;
  }
  return out;
}

function splitMigrationStatements(sqlText: string): ReadonlyArray<string> {
  return sqlText
    .split(/-->\s*statement-breakpoint\s*/gu)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

const main = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const envFilePath = yield* path.fromFileUrl(new URL("../.env", import.meta.url));
  const envFromFile = (yield* fs.exists(envFilePath))
    ? parseEnvFile(yield* fs.readFileString(envFilePath))
    : {};
  const configuredUrl = Option.getOrUndefined(
    yield* Config.option(Config.Redacted("RELAY_DATABASE_URL")),
  );
  const databaseUrl = (
    (configuredUrl ? Redacted.value(configuredUrl) : undefined) ??
    envFromFile.RELAY_DATABASE_URL ??
    ""
  )
    .trim()
    .replace(/^(['"])(.*)\1$/u, "$2");
  if (databaseUrl.length === 0) {
    return yield* new MigrateDatabaseConfigError({
      message: "RELAY_DATABASE_URL is not configured.",
    });
  }

  const origin = yield* parseRelayDatabaseUrl(databaseUrl);
  const sslMode = new URL(databaseUrl).searchParams.get("sslmode")?.toLowerCase();
  const ssl = sslMode === "disable" ? false : { rejectUnauthorized: false };
  const pg = yield* PgClient.make({
    url: Redacted.make(databaseUrl),
    ssl,
  });

  yield* pg.unsafe(
    `CREATE TABLE IF NOT EXISTS "relay_migrations" ("id" text PRIMARY KEY NOT NULL, "applied_at" timestamptz NOT NULL DEFAULT now())`,
  );

  const appliedRows = yield* pg.unsafe<{ readonly id: string }>(
    `SELECT "id" FROM "relay_migrations"`,
  );
  const applied = new Set(appliedRows.map((row) => row.id));

  const migrationsDir = yield* path.fromFileUrl(
    new URL("../migrations/postgres/", import.meta.url),
  );
  const entries = (yield* fs.readDirectory(migrationsDir)).toSorted();
  let appliedCount = 0;

  for (const name of entries) {
    if (applied.has(name)) {
      yield* Console.log(`skip ${name}`);
      continue;
    }
    const migrationPath = path.join(migrationsDir, name, "migration.sql");
    if (!(yield* fs.exists(migrationPath))) continue;
    const sqlText = yield* fs.readFileString(migrationPath);
    const statements = splitMigrationStatements(sqlText);
    yield* pg.withTransaction(
      Effect.gen(function* () {
        for (const stmt of statements) {
          yield* pg.unsafe(stmt);
        }
        yield* pg.unsafe(`INSERT INTO "relay_migrations" ("id") VALUES ($1)`, [name]);
      }),
    );
    appliedCount += 1;
    yield* Console.log(`applied ${name}`);
  }

  yield* Console.log(
    `Postgres migrations complete on ${origin.host} (${appliedCount} applied, ${entries.length} total).`,
  );
}).pipe(
  Effect.scoped,
  Effect.catch((error) =>
    Effect.gen(function* () {
      if (SqlError.isSqlError(error)) {
        yield* Console.error(`SQL migration failed: ${error.message}`);
      } else if (error instanceof Error) {
        yield* Console.error(error.message);
      } else {
        yield* Console.error(String(error));
      }
      yield* Effect.sync(() => {
        process.exitCode = 1;
      });
    }),
  ),
  Effect.provide([NodeFileSystem.layer, NodePath.layer, Reactivity.layer]),
);

NodeRuntime.runMain(main);
