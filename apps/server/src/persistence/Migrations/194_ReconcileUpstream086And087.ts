import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Ensures pre-sync Kilne databases (which reached migration 87 with `86_TurnItemCounts` and
 * `87_RepairModelSelectionOptionsEncoding`) receive upstream 086 (`QueuedTurnInputIndex`) and
 * 087 (`ProjectionProjectsCustomTitle`). Idempotent on databases where 086/087/092 already ran.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    CREATE INDEX IF NOT EXISTS orchestration_v2_projection_turn_items_queued_input_idx
    ON orchestration_v2_projection_turn_items(run_id)
    WHERE type = 'user_message'
      AND json_valid(payload_json)
      AND json_extract(payload_json, '$.inputIntent') = 'queued_turn'
  `;

  const columns = yield* sql<{ readonly name: string }>`
    PRAGMA table_info(projection_projects)
  `;
  if (!columns.some((column) => column.name === "has_custom_title")) {
    yield* sql`
      ALTER TABLE projection_projects
      ADD COLUMN has_custom_title INTEGER NOT NULL DEFAULT 0
    `;
    yield* sql`
      UPDATE projection_projects
      SET has_custom_title = 1
      WHERE project_id IN (
        SELECT stream_id FROM orchestration_events
        WHERE aggregate_kind = 'project'
          AND event_type = 'project.meta-updated'
          AND json_valid(payload_json)
          AND json_type(payload_json, '$.title') = 'text'
      )
    `;
  }
});
