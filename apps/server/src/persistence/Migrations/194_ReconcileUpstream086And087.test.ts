import { assert, describe, it } from "@effect/vitest";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { migrationManifest, runMigrations } from "../Migrations.ts";
import CommandReadIndexes from "./083_CommandReadIndexes.ts";
import LastExecutedRunIndex from "./084_LastExecutedRunIndex.ts";
import TurnItemCounts from "./085_TurnItemCounts.ts";
import Memories from "./192_Memories.ts";
import RepairModelSelectionOptionsEncoding from "./193_RepairModelSelectionOptionsEncoding.ts";
import ReconcileUpstream086And087 from "./194_ReconcileUpstream086And087.ts";

const at = "2026-11-14T00:00:00.000Z";

describe("194_ReconcileUpstream086And087", () => {
  it.effect(
    "backfills has_custom_title, creates queued_input_idx when missing, and is idempotent",
    () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* runMigrations({ toMigrationInclusive: 85 });

        yield* sql`
          INSERT INTO projection_projects (
            project_id, title, workspace_root, default_model_selection_json, scripts_json,
            created_at, updated_at, deleted_at
          ) VALUES
            ('project-custom', 'Custom', '/tmp/custom', NULL, '[]', ${at}, ${at}, NULL),
            ('project-default', 'Default', '/tmp/default', NULL, '[]', ${at}, ${at}, NULL)
        `;
        yield* sql`
          INSERT INTO orchestration_events (
            event_id, aggregate_kind, stream_id, stream_version, event_type, occurred_at,
            command_id, causation_event_id, correlation_id, actor_kind, payload_json, metadata_json
          ) VALUES
            (
              'ev-custom', 'project', 'project-custom', 1, 'project.meta-updated', ${at},
              'cmd-1', NULL, 'corr-1', 'user', '{"title":"Custom"}', '{}'
            ),
            (
              'ev-no-title', 'project', 'project-default', 1, 'project.meta-updated', ${at},
              'cmd-2', NULL, 'corr-2', 'user', '{"scripts":[]}', '{}'
            )
        `;

        yield* ReconcileUpstream086And087;

        const projects = yield* sql<{
          readonly project_id: string;
          readonly has_custom_title: number;
        }>`SELECT project_id, has_custom_title FROM projection_projects ORDER BY project_id`;
        assert.deepStrictEqual(projects, [
          { project_id: "project-custom", has_custom_title: 1 },
          { project_id: "project-default", has_custom_title: 0 },
        ]);

        const indexes = yield* sql<{ readonly name: string }>`
          SELECT name FROM sqlite_master
          WHERE type = 'index' AND name = 'orchestration_v2_projection_turn_items_queued_input_idx'
        `;
        assert.strictEqual(indexes.length, 1);

        // Idempotent on second run and leaves existing values intact.
        yield* sql`UPDATE projection_projects SET has_custom_title = 0 WHERE project_id = 'project-custom'`;
        yield* ReconcileUpstream086And087;
        const [afterSecondRun] = yield* sql<{ readonly has_custom_title: number }>`
          SELECT has_custom_title FROM projection_projects WHERE project_id = 'project-custom'
        `;
        assert.strictEqual(afterSecondRun?.has_custom_title, 0);
      }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
  );

  it.effect(
    "upgrades a pre-sync Kilne database (083_Memories..087_RepairModelSelectionOptionsEncoding) cleanly",
    () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* runMigrations({ toMigrationInclusive: 82 });

        // Simulate pre-sync Kilne 083..087 state.
        yield* Memories;
        yield* sql`INSERT INTO effect_sql_migrations (migration_id, name) VALUES (83, 'Memories')`;
        yield* sql`
          INSERT INTO memories (id, kind, text, thread_id, message_id, run_id, created_at)
          VALUES ('mem-1', 'fact', 'Prefers tabs over spaces', 'thread-1', NULL, NULL, ${at})
        `;
        yield* CommandReadIndexes;
        yield* sql`INSERT INTO effect_sql_migrations (migration_id, name) VALUES (84, 'CommandReadIndexes')`;
        yield* LastExecutedRunIndex;
        yield* sql`INSERT INTO effect_sql_migrations (migration_id, name) VALUES (85, 'LastExecutedRunIndex')`;
        yield* TurnItemCounts;
        yield* sql`INSERT INTO effect_sql_migrations (migration_id, name) VALUES (86, 'TurnItemCounts')`;
        yield* RepairModelSelectionOptionsEncoding;
        yield* sql`
          INSERT INTO effect_sql_migrations (migration_id, name)
          VALUES (87, 'RepairModelSelectionOptionsEncoding')
        `;

        yield* sql`
          INSERT INTO projection_projects (
            project_id, title, workspace_root, default_model_selection_json, scripts_json,
            created_at, updated_at, deleted_at
          ) VALUES ('project-kilne', 'Renamed', '/tmp/kilne', NULL, '[]', ${at}, ${at}, NULL)
        `;
        yield* sql`
          INSERT INTO orchestration_events (
            event_id, aggregate_kind, stream_id, stream_version, event_type, occurred_at,
            command_id, causation_event_id, correlation_id, actor_kind, payload_json, metadata_json
          ) VALUES (
            'ev-kilne', 'project', 'project-kilne', 1, 'project.meta-updated', ${at},
            'cmd-kilne', NULL, 'corr-kilne', 'user', '{"title":"Renamed"}', '{}'
          )
        `;

        yield* runMigrations();
        assert.deepStrictEqual(yield* runMigrations(), []);

        const history = yield* sql<{ readonly migration_id: number; readonly name: string }>`
          SELECT migration_id, name FROM effect_sql_migrations ORDER BY migration_id
        `;
        assert.deepStrictEqual(
          history.map((row) => [row.migration_id, row.name] as const),
          migrationManifest,
        );

        const memories = yield* sql<{ readonly id: string; readonly text: string }>`
          SELECT id, text FROM memories
        `;
        assert.deepStrictEqual(memories, [{ id: "mem-1", text: "Prefers tabs over spaces" }]);

        const [project] = yield* sql<{ readonly has_custom_title: number }>`
          SELECT has_custom_title FROM projection_projects WHERE project_id = 'project-kilne'
        `;
        assert.strictEqual(project?.has_custom_title, 1);

        const indexes = yield* sql<{ readonly name: string }>`
          SELECT name FROM sqlite_master
          WHERE type = 'index' AND name = 'orchestration_v2_projection_turn_items_queued_input_idx'
        `;
        assert.strictEqual(indexes.length, 1);
      }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
  );
});
