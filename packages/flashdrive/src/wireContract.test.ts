import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { DRIVE, type FakeRequest, json } from "./testing/fakeFlashDrive.ts";
import { setupLoopback } from "./testing/harness.ts";

// Requests and answers copied from https://docs.flashdrive.space/reference/content-api and
// /uploads-api, not from the simulator, and sent by real fetch. This checks the client against the
// text of the docs. Only a live drive can check the docs.

const FILE = "11111111-1111-4111-8111-111111111111";
const UPLOAD = "22222222-2222-4222-8222-222222222222";
const OPERATION = "33333333-3333-4333-8333-333333333333";
const FOLDER = "44444444-4444-4444-8444-444444444444";
const HELLO = new TextEncoder().encode("hello\n");
const HELLO_SHA256 = "5891b5b522d5df086d0ff0b110fbd9d21bb4fc7163af34d08286a2e846f6be03";

const fileFields = {
  id: FILE,
  external_id: "roaming/a/index.json",
  filename: "index.json",
  source_format: "file",
  source_bytes: "6",
  text_status: "none",
  text_status_reason: "not_text_format",
  latest_revision: "4",
  content_revision: "3",
  folder_id: FOLDER,
  metadata: { owner: "kiln", "media.kind": "other" },
  operation_id: OPERATION,
  operation_state: "searchable",
  kind: "other",
  created_at: "2026-11-09T10:00:00Z",
  updated_at: "2026-11-09T10:05:00Z",
};
const accepted = {
  id: UPLOAD,
  state: "accepted",
  document_id: FILE,
  operation_id: OPERATION,
  committed_revision: "5",
  warnings: [],
  error_code: null,
  error_message: null,
};

const SPECIFIC_HEADERS = ["content-type", "idempotency-key", "if-match", "range"];
const sent = ({ method, path, query, headers, body }: FakeRequest) => ({
  request: `${method} ${path}`,
  query: Object.fromEntries(query),
  headers: Object.fromEntries(
    Object.entries(headers).filter(([name]) => SPECIFIC_HEADERS.includes(name)),
  ),
  body: new TextDecoder().decode(body),
});
const route = (method: string, path: string, more: Partial<ReturnType<typeof sent>> = {}) => ({
  request: `${method} /v1/drives/${DRIVE}${path}`,
  query: {},
  headers: {},
  body: "",
  ...more,
});
const target = { driveId: DRIVE, documentId: FILE };

describe("documented requests and answers", () => {
  it.live("list files", () =>
    Effect.gen(function* () {
      const { client, service } = yield* setupLoopback();
      const entry = {
        document_id: FILE,
        path: "roaming/a/index.json",
        filename: "index.json",
        folder_id: null,
        format: "file",
        size_bytes: 6,
        revision: "4",
        searchable: true,
      };
      service.fail(/\/files$/, json(200, { data: [], next_cursor: "c1", complete: false }));
      service.fail(/\/files$/, json(200, { data: [entry], next_cursor: null, complete: true }));
      service.fail(/\/documents$/, json(200, { data: [fileFields], next_cursor: null }));

      const files = yield* client.files.listAll({ driveId: DRIVE, pattern: "roaming/a/**" });
      const details = yield* client.files.listAllDocuments({ driveId: DRIVE });

      expect(service.requests.map(sent)).toEqual([
        route("GET", "/files", { query: { pattern: "roaming/a/**", limit: "100" } }),
        route("GET", "/files", {
          query: { pattern: "roaming/a/**", limit: "100", cursor: "c1" },
        }),
        route("GET", "/documents", { query: { limit: "100" } }),
      ]);
      expect(files).toMatchObject({
        files: [{ documentId: FILE, path: "roaming/a/index.json", sizeBytes: 6, revision: "4" }],
        complete: true,
      });
      expect(details).toMatchObject([{ id: FILE, contentRevision: "3", latestRevision: "4" }]);
    }),
  );

  it.live("read a file's details and its bytes", () =>
    Effect.gen(function* () {
      const { client, service } = yield* setupLoopback();
      service.fail(/GET .*\/documents\/[^/]+$/, json(200, fileFields, { etag: '"4"' }));
      service.fail(/GET .*\/source$/, { status: 200, headers: { etag: '"4"' }, body: HELLO });
      service.fail(/GET .*\/source$/, {
        status: 206,
        headers: { etag: '"4"', "content-range": "bytes 1-2/6" },
        body: HELLO.slice(1, 3),
      });

      const document = yield* client.files.get(target);
      const whole = yield* client.files.readBytes({ ...target, revision: "3" });
      const part = yield* client.files.readBytes({ ...target, range: { offset: 1, length: 2 } });

      expect(service.requests.map(sent)).toEqual([
        route("GET", `/documents/${FILE}`),
        route("GET", `/documents/${FILE}/source`, { headers: { "if-match": '"3"' } }),
        route("GET", `/documents/${FILE}/source`, { headers: { range: "bytes=1-2" } }),
      ]);
      expect(document).toMatchObject({
        externalId: "roaming/a/index.json",
        contentRevision: "3",
        latestRevision: "4",
        sourceBytes: "6",
        folderId: FOLDER,
        createdAt: "2026-11-09T10:00:00Z",
      });
      expect(whole.bytes).toEqual(HELLO);
      expect(part).toMatchObject({ bytes: HELLO.slice(1, 3), totalBytes: 6 });
    }),
  );

  it.live("create, replace and look up an upload", () =>
    Effect.gen(function* () {
      const { client, service } = yield* setupLoopback();
      const prepared = json(201, { id: UPLOAD, state: "awaiting_content", expires_in: 86_400 });
      service.fail(/\/uploads$/, prepared, 2);
      service.fail(/\/transfer$/, json(200, { transport: "proxy" }), 2);
      service.fail(/\/content$/, json(200, { id: UPLOAD, state: "queued", uploaded: true }), 2);
      service.fail(/\/complete$/, json(202, accepted), 2);
      service.fail(/GET .*\/uploads\//, json(200, accepted));

      const created = yield* client.uploads.create({
        driveId: DRIVE,
        externalId: "roaming/a/index.json",
        filename: "index.json",
        format: "file",
        bytes: HELLO,
        idempotencyKey: "k1",
      });
      yield* client.uploads.replace({
        driveId: DRIVE,
        base: {
          id: FILE,
          externalId: "roaming/a/index.json",
          filename: "index.json",
          sourceFormat: "file",
          folderId: FOLDER,
          metadata: { owner: "kiln", "media.kind": "other" },
          latestRevision: "4",
        },
        bytes: HELLO,
        idempotencyKey: "k2",
      });
      yield* client.uploads.resume({ driveId: DRIVE, uploadId: UPLOAD });

      const steps = (key: string) => {
        const jsonStep = (step: string) => ({
          "content-type": "application/json",
          "idempotency-key": `${key}.${step}`,
        });
        return [
          route("POST", "/uploads", { headers: jsonStep("prepare"), body: expect.any(String) }),
          route("POST", `/uploads/${UPLOAD}/transfer`, {
            headers: {
              "content-type": "application/json",
              "idempotency-key": expect.stringMatching(/^[\x21-\x7e]{1,128}$/),
            },
            body: "{}",
          }),
          route("PUT", `/uploads/${UPLOAD}/content`, {
            headers: {
              "content-type": "application/octet-stream",
              "idempotency-key": `${key}.content`,
            },
            body: "hello\n",
          }),
          route("POST", `/uploads/${UPLOAD}/complete`, {
            headers: jsonStep("complete"),
            body: "{}",
          }),
        ];
      };
      expect(service.requests.map(sent)).toEqual([
        ...steps("k1"),
        ...steps("k2"),
        route("GET", `/uploads/${UPLOAD}`),
      ]);
      const described = {
        external_id: "roaming/a/index.json",
        filename: "index.json",
        format: "file",
        size_bytes: 6,
        sha256: HELLO_SHA256,
      };
      expect(
        service.sent(/\/uploads$/).map(({ body }) => JSON.parse(new TextDecoder().decode(body))),
      ).toEqual([
        described,
        {
          ...described,
          document_id: FILE,
          expected_revision: "4",
          folder_id: FOLDER,
          metadata: { owner: "kiln" },
        },
      ]);
      expect(created).toMatchObject({
        uploadId: UPLOAD,
        documentId: FILE,
        committedRevision: "5",
        sha256: HELLO_SHA256,
      });
    }),
  );

  it.live("remove a file and follow changes", () =>
    Effect.gen(function* () {
      const { client, service } = yield* setupLoopback();
      service.fail(
        /DELETE/,
        json(202, { operation_id: OPERATION, documents: [{ revision: "5" }], sequence: "9" }),
      );
      service.fail(/\/changes$/, json(200, { changes: [], cursor: "c1", has_more: false }));
      service.fail(
        /\/changes$/,
        json(200, {
          changes: [
            {
              sequence: "9",
              kind: "delete",
              document_id: FILE,
              revision: "5",
              external_id: null,
              folder_id: null,
              filename: null,
              operation_id: OPERATION,
              operation_state: null,
            },
            { sequence: "10", kind: "folder_upsert", folder_id: FOLDER },
          ],
          cursor: "c2",
          has_more: false,
          sequence: "10",
        }),
      );

      const removed = yield* client.files.remove({
        ...target,
        expectedRevision: "4",
        idempotencyKey: "k3",
      });
      const { cursor } = yield* client.files.changes({ driveId: DRIVE });
      const page = yield* client.files.changes({ driveId: DRIVE, cursor, limit: 1000 });

      expect(service.requests.map(sent)).toEqual([
        route("DELETE", `/documents/${FILE}`, {
          headers: { "idempotency-key": "k3", "if-match": '"4"' },
        }),
        route("GET", "/changes", { query: { version: "2" } }),
        route("GET", "/changes", { query: { version: "2", cursor: "c1", limit: "1000" } }),
      ]);
      expect(removed).toEqual({
        operationId: OPERATION,
        documents: [{ id: null, revision: "5" }],
        sequence: "9",
      });
      expect(page).toMatchObject({
        changes: [
          { kind: "delete", documentId: FILE },
          { kind: "folder_upsert", documentId: null },
        ],
        cursor: "c2",
        hasMore: false,
      });
    }),
  );
});
