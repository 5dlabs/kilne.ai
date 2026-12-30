import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Long-term memory for the voice thread. `seq` is the search index's row id; an explicit integer
 * key keeps it stable across VACUUM, so the index never needs rebuilding.
 *
 * Pre-sync Kilne builds ran this schema at migration 083, so every step is idempotent and
 * preserves existing memory rows and FTS5 index entries.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    CREATE TABLE IF NOT EXISTS memories (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      id TEXT NOT NULL UNIQUE,
      kind TEXT NOT NULL,
      text TEXT NOT NULL,
      thread_id TEXT NOT NULL,
      message_id TEXT,
      run_id TEXT,
      created_at TEXT NOT NULL
    )
  `;

  const existingSearch = yield* sql<{ readonly name: string }>`
    SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'memories_search'
  `;
  const existed = existingSearch.length > 0;

  // An SQLite build without FTS5 still gets memory; search scans instead. Only SQLITE_ERROR
  // means "unsupported". Disk and I/O failures must fail the migration so startup retries it.
  const indexed = existed
    ? true
    : yield* sql`
        CREATE VIRTUAL TABLE IF NOT EXISTS memories_search USING fts5(
          text,
          content = 'memories',
          content_rowid = 'seq',
          tokenize = 'porter unicode61 remove_diacritics 1'
        )
      `.pipe(
        Effect.as(true),
        Effect.catchIf(
          (cause) =>
            Predicate.hasProperty(cause.reason.cause, "errcode") &&
            cause.reason.cause.errcode === 1,
          (cause) =>
            Effect.logWarning(
              "Memory search index unavailable; search will scan memories.",
              cause,
            ).pipe(Effect.as(false)),
        ),
      );
  if (!indexed) return;
  if (!existed) {
    yield* sql`
      INSERT INTO memories_search (rowid, text)
      SELECT seq, text FROM memories
    `;
  }

  const existingTriggers = yield* sql<{ readonly name: string }>`
    SELECT name FROM sqlite_master
    WHERE type = 'trigger' AND name IN ('memories_search_insert', 'memories_search_delete')
  `;
  const triggerNames = new Set(existingTriggers.map((row) => row.name));

  if (!triggerNames.has("memories_search_insert")) {
    yield* sql`
      CREATE TRIGGER memories_search_insert AFTER INSERT ON memories BEGIN
        INSERT INTO memories_search (rowid, text) VALUES (new.seq, new.text);
      END
    `;
  }
  if (!triggerNames.has("memories_search_delete")) {
    yield* sql`
      CREATE TRIGGER memories_search_delete AFTER DELETE ON memories BEGIN
        INSERT INTO memories_search (memories_search, rowid, text)
        VALUES ('delete', old.seq, old.text);
      END
    `;
  }
});
