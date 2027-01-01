import type { PgClient } from "@effect/sql-pg/PgClient";
import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Drizzle from "@alchemy.run/drizzle";
import * as Planetscale from "@alchemy.run/planetscale";
import * as Alchemy from "alchemy";
import * as RemovalPolicy from "alchemy/RemovalPolicy";
import type { EffectPgDatabase } from "drizzle-orm/effect-postgres";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as SchemaIssue from "effect/SchemaIssue";

import { parseRelayDatabaseUrl, relayDatabaseMode } from "./dbConfig.ts";

export class RelayDb extends Context.Service<
  RelayDb,
  EffectPgDatabase & {
    readonly $client: PgClient;
  }
>()("t3code-relay/db/RelayDb") {}

export class RelayTransactions extends Context.Service<
  RelayTransactions,
  {
    readonly withTransaction: RelayDb["Service"]["$client"]["withTransaction"];
  }
>()("t3code-relay/db/RelayTransactions") {
  static readonly layer = Layer.effect(
    RelayTransactions,
    Effect.gen(function* () {
      const db = yield* RelayDb;
      return RelayTransactions.of({
        withTransaction: db.$client.withTransaction,
      });
    }),
  );
}

const externalDatabaseUrlConfig = Config.option(Config.Redacted("RELAY_DATABASE_URL")).pipe(
  Config.map(
    Option.flatMap((value) => {
      const trimmed = Redacted.value(value).trim();
      return trimmed.length > 0 ? Option.some(trimmed) : Option.none();
    }),
  ),
);

export const usesExternalRelayDatabase = Effect.map(externalDatabaseUrlConfig, Option.isSome);

export const PlanetscaleDatabase = Effect.gen(function* () {
  const { stage } = yield* Alchemy.Stack;
  const schema = yield* Drizzle.Schema("RelaySchema", {
    schema: "./src/persistence/schema.ts",
    out: "./migrations/postgres",
    dialect: "postgres",
  });

  const mode = relayDatabaseMode(stage);
  const database =
    mode === "shared-database"
      ? yield* Planetscale.PostgresDatabase("RelayPostgresDatabase", {
          name: "t3coderelay",
          region: { slug: "us-west" },
          clusterSize: "PS_1280",
          migrations: { dir: schema.out, table: "relay_migrations" },
          replicas: 2,
        }).pipe(RemovalPolicy.protect())
      : yield* Planetscale.PostgresDatabase.ref("RelayPostgresDatabase", {
          stage: "prod",
        });
  const branch =
    mode === "stage-branch"
      ? yield* Planetscale.PostgresBranch("RelayPostgresBranch", {
          database,
          migrations: { dir: schema.out, table: "relay_migrations" },
        })
      : undefined;

  const runtimeRole = yield* Planetscale.PostgresRole("RelayPostgresRuntimeRole", {
    database,
    ...(branch ? { branch } : {}),
    inheritedRoles: ["pg_read_all_data", "pg_write_all_data"],
  });

  return { branch, database, runtimeRole };
});

export const RelayHyperdrive = Effect.gen(function* () {
  const { stage } = yield* Alchemy.Stack;
  const externalUrl = yield* externalDatabaseUrlConfig;
  if (Option.isSome(externalUrl)) {
    const origin = yield* parseRelayDatabaseUrl(externalUrl.value).pipe(
      Effect.mapError(
        (error) =>
          new Config.ConfigError(
            new Schema.SchemaError(new SchemaIssue.InvalidValue({ message: error.message })),
          ),
      ),
    );
    return yield* Cloudflare.Hyperdrive.Connection("RelayHyperdrive", {
      origin,
      caching: {
        disabled: true,
      },
      originConnectionLimit: 20,
    });
  }
  const { runtimeRole } = yield* PlanetscaleDatabase;
  return yield* Cloudflare.Hyperdrive.Connection("RelayHyperdrive", {
    // Hyperdrive pools connections itself, so a PgBouncer in front of Postgres only adds work.
    // It splits the limit across regional pools, and a query holds its connection for the whole
    // round trip, so too low a limit queues clients while Postgres is idle. More backends cost
    // CPU, and Hyperdrive can briefly exceed this: stay well under max_connections (250).
    origin: runtimeRole.origin,
    caching: {
      disabled: true,
    },
    originConnectionLimit: relayDatabaseMode(stage) === "shared-database" ? 180 : 40,
  });
});
