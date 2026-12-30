import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { DRIVE, json, refusal } from "./testing/fakeFlashDrive.ts";
import { setup } from "./testing/harness.ts";

const everyByte = Uint8Array.from({ length: 1024 }, (_, index) => index % 256);
const text = (value: string) => new TextEncoder().encode(value);

describe("files.readBytes", () => {
  it.effect("reads the whole file, an empty file, and exact ranges", () =>
    Effect.gen(function* () {
      const { client, service } = yield* setup();
      const full = { driveId: DRIVE, documentId: service.put("a.bin", everyByte).id };
      const empty = { driveId: DRIVE, documentId: service.put("empty", "").id };

      const whole = yield* client.files.readBytes(full);
      const nothing = yield* client.files.readBytes(empty);
      const middle = yield* client.files.readBytes({ ...full, range: { offset: 250, length: 10 } });
      const tail = yield* client.files.readBytes({ ...full, range: { offset: 1020, length: 50 } });

      expect(whole).toEqual({ bytes: everyByte, totalBytes: 1024, etag: '"1"' });
      expect(nothing).toMatchObject({ bytes: new Uint8Array(), totalBytes: 0 });
      expect(middle).toMatchObject({ bytes: everyByte.slice(250, 260), totalBytes: 1024 });
      expect(tail).toMatchObject({ bytes: everyByte.slice(1020), totalBytes: 1024 });
      expect(yield* client.files.headBytes(full)).toEqual({ sizeBytes: 1024, etag: '"1"' });
    }),
  );

  it.effect("reads again after a body that ended early, instead of returning part of a file", () =>
    Effect.gen(function* () {
      const { client, service } = yield* setup();
      const file = service.put("a.bin", everyByte);
      service.fail(/GET .*\/source$/, "short-body");

      const read = yield* client.files.readBytes({ driveId: DRIVE, documentId: file.id });

      expect(read.bytes).toEqual(everyByte);
      expect(service.sent(/source$/)).toHaveLength(2);
    }),
  );

  it.effect("fails when the service ignores the range or answers a different one", () =>
    Effect.gen(function* () {
      const { client, service } = yield* setup();
      const target = { driveId: DRIVE, documentId: service.put("a.bin", everyByte).id };
      const range = { offset: 0, length: 4 };
      service.fail(/source$/, { status: 200, headers: {}, body: everyByte });
      const ignored = yield* Effect.flip(client.files.readBytes({ ...target, range }));
      service.fail(/source$/, {
        status: 206,
        headers: { "content-range": "bytes 4-7/1024" },
        body: everyByte.slice(4, 8),
      });
      const shifted = yield* Effect.flip(client.files.readBytes({ ...target, range }));

      expect(ignored).toMatchObject({ _tag: "FlashDriveResponseError", status: 200 });
      expect(shifted).toMatchObject({ _tag: "FlashDriveResponseError", status: 206 });
    }),
  );

  it.effect("accepts an older revision after a rename, and fails as stale after new bytes", () =>
    Effect.gen(function* () {
      const { client, service } = yield* setup();
      const target = { driveId: DRIVE, documentId: service.put("a.txt", "one").id };
      yield* client.files.relocate({ ...target, expectedRevision: "1", filename: "b.txt" });
      const renamed = yield* client.files.readBytes({ ...target, revision: "1" });
      service.overwrite(target.documentId, "two");
      const stale = yield* Effect.flip(client.files.readBytes({ ...target, revision: "1" }));

      expect(renamed.bytes).toEqual(text("one"));
      expect(stale._tag).toBe("FlashDriveStaleVersionError");
    }),
  );
});

describe("files changes", () => {
  it.effect("writes bytes at an offset, at the end and after a cut", () =>
    Effect.gen(function* () {
      const { client, service } = yield* setup();
      const target = { driveId: DRIVE, documentId: service.put("log", "0123456789").id };
      const write = (expectedRevision: string, at: "end" | { offset: number }, truncate?: number) =>
        client.files.writeBytes({ ...target, expectedRevision, bytes: text("ab"), at, truncate });

      const patched = yield* write("1", { offset: 2 });
      expect(service.content(target.documentId)).toBe("01ab456789");
      expect(patched).toMatchObject({ baseRevision: "1", committedRevision: "2", sizeBytes: 10 });
      yield* write("2", "end");
      expect(service.content(target.documentId)).toBe("01ab456789ab");
      yield* write("3", "end", 4);
      expect(service.content(target.documentId)).toBe("01abab");
    }),
  );

  it.effect("applies text edits together or not at all, and names the edit that failed", () =>
    Effect.gen(function* () {
      const { client, service } = yield* setup();
      const target = {
        driveId: DRIVE,
        documentId: service.put("a.ts", "let a = 1; let b = 2;").id,
      };
      const failed = yield* Effect.flip(
        client.files.editText({
          ...target,
          expectedRevision: "1",
          edits: [
            { old: "a = 1", new: "a = 3" },
            { old: "missing", new: "" },
          ],
        }),
      );
      expect(failed).toMatchObject({ code: "edit_text_not_found", index: 1 });
      expect(service.content(target.documentId)).toBe("let a = 1; let b = 2;");

      yield* client.files.editText({
        ...target,
        expectedRevision: "1",
        edits: [{ old: "a = 1", new: "a = 3" }],
      });
      expect(service.content(target.documentId)).toBe("let a = 3; let b = 2;");
    }),
  );

  it.effect("refuses every stale change and leaves the newer file alone", () =>
    Effect.gen(function* () {
      const { client, service } = yield* setup();
      const target = { driveId: DRIVE, documentId: service.put("a.txt", "one").id };
      service.overwrite(target.documentId, "newer");
      const stale = { ...target, expectedRevision: "1" };

      const errors = yield* Effect.all([
        Effect.flip(client.files.writeBytes({ ...stale, bytes: text("x"), at: "end" })),
        Effect.flip(client.files.editText({ ...stale, edits: [{ old: "newer", new: "x" }] })),
        Effect.flip(client.files.relocate({ ...stale, filename: "b.txt" })),
        Effect.flip(client.files.remove(stale)),
      ]);

      expect(errors.map((error) => error._tag)).toEqual(
        errors.map(() => "FlashDriveStaleVersionError"),
      );
      expect(service.content(target.documentId)).toBe("newer");
    }),
  );
});

describe("files.listAll", () => {
  it.effect("follows every page and says when the listing is not complete", () =>
    Effect.gen(function* () {
      const { client, service } = yield* setup();
      const paths = Array.from({ length: 201 }, (_, index) => `src/${index}.ts`);
      for (const path of paths) service.put(path, "x");

      const full = yield* client.files.listAll({ driveId: DRIVE });
      const details = yield* client.files.listAllDocuments({ driveId: DRIVE });
      service.settings.listingLags = true;
      service.put("src/new.ts", "x");
      const partial = yield* client.files.listAll({ driveId: DRIVE });

      expect(full.files.map((file) => file.path)).toEqual(paths);
      expect(full.complete).toBe(true);
      expect(details.map((file) => file.externalId)).toEqual(paths);
      expect(details[0]).toMatchObject({ createdAt: "2026-01-01T00:00:00Z", sourceBytes: 1 });
      expect(partial.files).toHaveLength(201);
      expect(partial.complete).toBe(false);
    }),
  );

  it.effect("keeps the prefix on every page and leaves out names that only start alike", () =>
    Effect.gen(function* () {
      const { client, service } = yield* setup();
      const packs = Array.from({ length: 150 }, (_, index) => `roaming/a/packs/${index}`);
      for (const key of packs) {
        service.put(key, "x");
        service.put(key.replace("/a/", "/ab/"), "x");
      }
      service.put("roaming/a/index.json", "{}");
      service.put("roaming/a", "x");
      const pattern = "roaming/a/**";

      const found = yield* client.files.listAll({ driveId: DRIVE, pattern });

      expect(found.files.map((file) => file.path)).toEqual([...packs, "roaming/a/index.json"]);
      expect(service.requests.map((request) => request.query.get("pattern"))).toEqual([
        pattern,
        pattern,
      ]);
    }),
  );

  it.effect("finds a moved file by key in full details, whichever way patterns read a path", () =>
    Effect.gen(function* () {
      const { client, service } = yield* setup();
      const file = service.put("roaming/a/index.json", "{}");
      const target = { driveId: DRIVE, documentId: file.id };
      const selection = { driveId: DRIVE, pattern: "roaming/a/**" };
      yield* client.files.relocate({ ...target, expectedRevision: "1", folderId: "archive" });

      const byKey = yield* client.files.listAll(selection);
      service.settings.pathFollows = "location";
      const byLocation = yield* client.files.listAll(selection);
      const details = yield* client.files.listAllDocuments({ driveId: DRIVE });

      expect(byKey.files.map((entry) => entry.documentId)).toEqual([file.id]);
      expect(byLocation).toEqual({ files: [], complete: true });
      expect(details).toMatchObject([{ id: file.id, externalId: "roaming/a/index.json" }]);
    }),
  );

  it.effect("fails when a later page fails or a cursor repeats, and returns no partial list", () =>
    Effect.gen(function* () {
      const { client, service } = yield* setup();
      const page = json(200, { data: [], next_cursor: "again", complete: false });
      service.fail(/files$/, page, 2);
      const looping = yield* Effect.flip(client.files.listAll({ driveId: DRIVE }));
      service.fail(/files$/, page);
      service.fail(/files$/, refusal(403, "forbidden"));
      const cut = yield* Effect.flip(client.files.listAll({ driveId: DRIVE }));

      expect(looping).toMatchObject({ problem: "a cursor it already returned" });
      expect(cut._tag).toBe("FlashDrivePermissionError");
    }),
  );
});

describe("files.changes", () => {
  it.effect("starts at the current position, then returns each later change once", () =>
    Effect.gen(function* () {
      const { client, service } = yield* setup();
      service.put("before.txt", "x");
      const start = yield* client.files.changes({ driveId: DRIVE });
      const file = service.put("after.txt", "x");
      yield* client.files.remove({ driveId: DRIVE, documentId: file.id, expectedRevision: "1" });

      const first = yield* client.files.changes({ driveId: DRIVE, cursor: start.cursor, limit: 1 });
      const second = yield* client.files.changes({ driveId: DRIVE, cursor: first.cursor });

      expect(start.changes).toEqual([]);
      expect(first).toMatchObject({
        changes: [{ kind: "upsert", documentId: file.id, externalId: "after.txt" }],
        hasMore: true,
      });
      expect(second).toMatchObject({
        changes: [{ kind: "delete", documentId: file.id, revision: "2", externalId: null }],
        hasMore: false,
      });
    }),
  );

  it.effect("asks for a full listing when the cursor is no longer usable", () =>
    Effect.gen(function* () {
      const { client, service } = yield* setup();
      service.fail(/changes$/, refusal(410, "cursor_reset"));
      const expired = yield* Effect.flip(client.files.changes({ driveId: DRIVE, cursor: "old" }));
      service.fail(/changes$/, refusal(400, "invalid_cursor"));
      const foreign = yield* Effect.flip(client.files.changes({ driveId: DRIVE, cursor: "other" }));

      expect(expired._tag).toBe("FlashDriveCursorResetError");
      expect(foreign._tag).toBe("FlashDriveCursorResetError");
    }),
  );
});
