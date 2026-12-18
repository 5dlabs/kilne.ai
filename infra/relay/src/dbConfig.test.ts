import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";

import { parseRelayDatabaseUrl, relayDatabaseMode } from "./dbConfig.ts";

describe("relayDatabaseMode", () => {
  it("uses shared-database only for prod", () => {
    expect(relayDatabaseMode("prod")).toBe("shared-database");
    expect(relayDatabaseMode("dev_edge")).toBe("stage-branch");
  });
});

describe("parseRelayDatabaseUrl", () => {
  it.effect("parses a direct Neon postgresql URL into a Hyperdrive public origin", () =>
    Effect.gen(function* () {
      const origin = yield* parseRelayDatabaseUrl(
        "postgresql://neondb_owner:secret%2Bpass@ep-aged-truth.us-west-2.aws.neon.tech/neondb?sslmode=require",
      );
      expect(origin.scheme).toBe("postgres");
      expect(origin.host).toBe("ep-aged-truth.us-west-2.aws.neon.tech");
      expect(origin.port).toBe(5432);
      expect(origin.database).toBe("neondb");
      expect(origin.user).toBe("neondb_owner");
      expect(Redacted.value(origin.password)).toBe("secret+pass");
    }),
  );

  it.effect("parses explicit custom ports", () =>
    Effect.gen(function* () {
      const origin = yield* parseRelayDatabaseUrl(
        "postgres://relay:pw@db.example.com:15432/relaydb",
      );
      expect(origin.port).toBe(15432);
      expect(origin.database).toBe("relaydb");
    }),
  );

  it.effect(
    "rejects Neon pooled (-pooler) hostnames, non-postgres protocols, and missing fields",
    () =>
      Effect.gen(function* () {
        const poolerErr = yield* Effect.flip(
          parseRelayDatabaseUrl(
            "postgresql://user:pass@ep-aged-truth-pooler.us-west-2.aws.neon.tech/neondb",
          ),
        );
        expect(poolerErr._tag).toBe("InvalidRelayDatabaseUrlError");
        expect(poolerErr.message).toContain("-pooler");

        const schemeErr = yield* Effect.flip(
          parseRelayDatabaseUrl("mysql://user:pass@db.example.com/db"),
        );
        expect(schemeErr.message).toContain("protocol");

        const emptyDbErr = yield* Effect.flip(
          parseRelayDatabaseUrl("postgres://user:pass@db.example.com/"),
        );
        expect(emptyDbErr.message).toContain("database");
      }),
  );
});
