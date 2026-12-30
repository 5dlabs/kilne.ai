import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// Before 026 wrapped its subqueries in json(), SQLite builds that drop the JSON subtype across a
// subquery stored options as a string holding the array, which ModelSelection rejects.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    UPDATE projection_threads
    SET model_selection_json = json_set(
      model_selection_json,
      '$.options',
      json(json_extract(model_selection_json, '$.options'))
    )
    WHERE json_valid(model_selection_json)
      AND json_type(model_selection_json, '$.options') = 'text'
      AND json_valid(json_extract(model_selection_json, '$.options'))
      AND json_type(json_extract(model_selection_json, '$.options')) = 'array'
  `;

  yield* sql`
    UPDATE projection_projects
    SET default_model_selection_json = json_set(
      default_model_selection_json,
      '$.options',
      json(json_extract(default_model_selection_json, '$.options'))
    )
    WHERE json_valid(default_model_selection_json)
      AND json_type(default_model_selection_json, '$.options') = 'text'
      AND json_valid(json_extract(default_model_selection_json, '$.options'))
      AND json_type(json_extract(default_model_selection_json, '$.options')) = 'array'
  `;

  for (const path of ["$.modelSelection.options", "$.defaultModelSelection.options"]) {
    yield* sql`
      UPDATE orchestration_events
      SET payload_json = json_set(payload_json, ${path}, json(json_extract(payload_json, ${path})))
      WHERE json_valid(payload_json)
        AND json_type(payload_json, ${path}) = 'text'
        AND json_valid(json_extract(payload_json, ${path}))
        AND json_type(json_extract(payload_json, ${path})) = 'array'
    `;
  }
});
