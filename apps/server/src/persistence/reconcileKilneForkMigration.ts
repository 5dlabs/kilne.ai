import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

type MigrationRow = { readonly id: number; readonly name: string };

const KILNE_SHIFTED_MIGRATIONS: ReadonlyArray<readonly [number, string]> = [
  [83, "Memories"],
  [84, "CommandReadIndexes"],
  [85, "LastExecutedRunIndex"],
  [86, "TurnItemCounts"],
  [87, "RepairModelSelectionOptionsEncoding"],
];

function kilnePreSyncPrefixLength(history: ReadonlyArray<MigrationRow>): number | undefined {
  const later = history.filter((row) => row.id >= 83).toSorted((a, b) => a.id - b.id);
  if (later.length === 0 || later.length > KILNE_SHIFTED_MIGRATIONS.length) {
    return undefined;
  }
  const matches = later.every((row, index) => {
    const expected = KILNE_SHIFTED_MIGRATIONS[index];
    return expected !== undefined && row.id === expected[0] && row.name === expected[1];
  });
  return matches ? later.length : undefined;
}

/**
 * Rewrites Kilne's pre-sync `83..87` migration ids to upstream's `83..85` numbering so
 * `assertV2MigrationsCanRun` and `servicePreflight` accept existing Kilne databases while
 * allowing `086..194` (including `192_Memories`, `193_RepairModelSelectionOptionsEncoding`, and
 * `194_ReconcileUpstream086And087`) to run cleanly.
 */
export function reconciledKilneForkHistory(
  history: ReadonlyArray<MigrationRow>,
): ReadonlyArray<MigrationRow> {
  const prefixLength = kilnePreSyncPrefixLength(history);
  if (prefixLength === undefined) return history;
  const later = history.filter((row) => row.id >= 83).toSorted((a, b) => a.id - b.id);
  return [
    ...history.filter((row) => row.id < 83),
    ...later.flatMap((row) =>
      row.id >= 84 && row.id <= 86 ? [{ id: row.id - 1, name: row.name }] : [],
    ),
  ];
}

export const reconcileKilneForkMigration = Effect.fn("reconcileKilneForkMigration")(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql.withTransaction(
    Effect.gen(function* () {
      const tables = yield* sql`
        SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'effect_sql_migrations'
      `;
      if (tables.length === 0) return;
      const history = yield* sql<{ readonly migration_id: number; readonly name: string }>`
        SELECT migration_id, name FROM effect_sql_migrations WHERE migration_id >= 83
      `;
      const prefixLength = kilnePreSyncPrefixLength(
        history.map((row) => ({ id: row.migration_id, name: row.name })),
      );
      if (prefixLength === undefined) return;

      yield* sql`DELETE FROM effect_sql_migrations WHERE migration_id = 83 AND name = 'Memories'`;
      if (prefixLength >= 2) {
        yield* sql`
          UPDATE effect_sql_migrations
          SET migration_id = 83
          WHERE migration_id = 84 AND name = 'CommandReadIndexes'
        `;
      }
      if (prefixLength >= 3) {
        yield* sql`
          UPDATE effect_sql_migrations
          SET migration_id = 84
          WHERE migration_id = 85 AND name = 'LastExecutedRunIndex'
        `;
      }
      if (prefixLength >= 4) {
        yield* sql`
          UPDATE effect_sql_migrations
          SET migration_id = 85
          WHERE migration_id = 86 AND name = 'TurnItemCounts'
        `;
      }
      if (prefixLength >= 5) {
        yield* sql`
          DELETE FROM effect_sql_migrations
          WHERE migration_id = 87 AND name = 'RepairModelSelectionOptionsEncoding'
        `;
      }
    }),
  );
});
