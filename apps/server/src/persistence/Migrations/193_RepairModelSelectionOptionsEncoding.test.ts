import { assert, it } from "@effect/vitest";
import { ModelSelection } from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { runMigrations } from "../Migrations.ts";
import RepairModelSelectionOptionsEncoding from "./193_RepairModelSelectionOptionsEncoding.ts";

const layer = it.layer(NodeSqliteClient.layer({ filename: ":memory:" }));
const at = "2026-01-01T00:00:00.000Z";
// What 026 wrote on SQLite builds that drop the JSON subtype across a subquery.
const damagedOptions = JSON.stringify([
  { id: "effort", value: "max" },
  { id: "fastMode", value: true },
]);
const repairedOptions = [
  { id: "effort", value: "max" },
  { id: "fastMode", value: true },
];
const selection = (options: unknown) =>
  JSON.stringify({ instanceId: "claudeAgent", model: "claude-opus-4-6", options });
const decodeSelection = Schema.decodeUnknownExit(Schema.fromJsonString(ModelSelection));

layer("193_RepairModelSelectionOptionsEncoding", (it) => {
  it.effect(
    "restores options that 026 stored as a string, and leaves every other value alone",
    () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* runMigrations({ toMigrationInclusive: 25 });

        const projects: ReadonlyArray<readonly [string, string | null]> = [
          ["project-damaged", selection(damagedOptions)],
          ["project-array", selection(repairedOptions)],
          ["project-plain-string", selection("fast")],
          ["project-object-text", selection('{"effort":"max"}')],
          ["project-null", null],
        ];
        for (const [id, json] of projects) {
          yield* sql`
          INSERT INTO projection_projects (
            project_id, title, workspace_root, default_model_selection_json, scripts_json,
            created_at, updated_at, deleted_at
          ) VALUES (${id}, ${id}, ${`/tmp/${id}`}, ${json}, '[]', ${at}, ${at}, NULL)
        `;
        }
        yield* sql`
        INSERT INTO projection_threads (
          thread_id, project_id, title, model_selection_json, branch, worktree_path,
          latest_turn_id, created_at, updated_at, archived_at, latest_user_message_at,
          pending_approval_count, pending_user_input_count, has_actionable_proposed_plan,
          deleted_at, runtime_mode, interaction_mode
        ) VALUES (
          'thread-damaged', 'project-damaged', 'Damaged', ${selection(damagedOptions)},
          NULL, NULL, NULL, ${at}, ${at}, NULL, NULL, 0, 0, 0, NULL, 'full-access', 'default'
        )
      `;
        const events: ReadonlyArray<readonly [string, string, unknown]> = [
          [
            "event-thread-damaged",
            "thread.turn-start-requested",
            { modelSelection: JSON.parse(selection(damagedOptions)) },
          ],
          [
            "event-project-damaged",
            "project.created",
            { defaultModelSelection: JSON.parse(selection(damagedOptions)) },
          ],
          [
            "event-thread-plain-string",
            "thread.created",
            { modelSelection: JSON.parse(selection("fast")) },
          ],
        ];
        for (const [id, eventType, payload] of events) {
          yield* sql`
          INSERT INTO orchestration_events (
            event_id, aggregate_kind, stream_id, stream_version, event_type, occurred_at,
            command_id, causation_event_id, correlation_id, actor_kind, payload_json, metadata_json
          ) VALUES (
            ${id}, 'thread', ${id}, 1, ${eventType}, ${at}, ${`cmd-${id}`}, NULL, ${`corr-${id}`},
            'user', ${JSON.stringify(payload)}, '{}'
          )
        `;
        }

        // 026 and every later migration leave the damage in place.
        yield* runMigrations({ toMigrationInclusive: 136 });
        const [damagedBefore] = yield* sql<{ readonly json: string }>`
        SELECT default_model_selection_json AS json FROM projection_projects
        WHERE project_id = 'project-damaged'
      `;
        assert.strictEqual(JSON.parse(damagedBefore!.json).options, damagedOptions);
        assert.isTrue(Exit.isFailure(decodeSelection(damagedBefore!.json)));

        yield* runMigrations({ toMigrationInclusive: 137 });

        const projectRows = yield* sql<{ readonly id: string; readonly json: string | null }>`
        SELECT project_id AS id, default_model_selection_json AS json
        FROM projection_projects ORDER BY project_id
      `;
        const projectOptions = Object.fromEntries(
          projectRows.map((row) => [
            row.id,
            row.json === null ? null : JSON.parse(row.json).options,
          ]),
        );
        assert.deepStrictEqual(projectOptions, {
          "project-array": repairedOptions,
          "project-damaged": repairedOptions,
          "project-null": null,
          "project-object-text": '{"effort":"max"}',
          "project-plain-string": "fast",
        });
        const repairedProject = projectRows.find((row) => row.id === "project-damaged")!.json!;
        assert.isTrue(Exit.isSuccess(decodeSelection(repairedProject)));

        const [thread] = yield* sql<{ readonly json: string }>`
        SELECT model_selection_json AS json FROM projection_threads
        WHERE thread_id = 'thread-damaged'
      `;
        assert.deepStrictEqual(JSON.parse(thread!.json).options, repairedOptions);
        assert.isTrue(Exit.isSuccess(decodeSelection(thread!.json)));

        const eventRows = yield* sql<{ readonly id: string; readonly payload: string }>`
        SELECT event_id AS id, payload_json AS payload FROM orchestration_events
        WHERE event_id IN ('event-thread-damaged', 'event-project-damaged', 'event-thread-plain-string')
        ORDER BY event_id
      `;
        const eventPayloads = Object.fromEntries(
          eventRows.map((row) => [row.id, JSON.parse(row.payload)]),
        );
        assert.deepStrictEqual(
          eventPayloads["event-project-damaged"].defaultModelSelection.options,
          repairedOptions,
        );
        assert.deepStrictEqual(
          eventPayloads["event-thread-damaged"].modelSelection.options,
          repairedOptions,
        );
        assert.strictEqual(
          eventPayloads["event-thread-plain-string"].modelSelection.options,
          "fast",
        );

        // A second pass changes nothing.
        const snapshot = yield* sql`
        SELECT default_model_selection_json AS json FROM projection_projects ORDER BY project_id
      `;
        yield* RepairModelSelectionOptionsEncoding;
        assert.deepStrictEqual(
          yield* sql`
          SELECT default_model_selection_json AS json FROM projection_projects ORDER BY project_id
        `,
          snapshot,
        );
      }),
  );
});
