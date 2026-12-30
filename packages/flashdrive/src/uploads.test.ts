import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";

import { DRIVE, json, refusal } from "./testing/fakeFlashDrive.ts";
import { setup } from "./testing/harness.ts";

const everyByte = Uint8Array.from({ length: 1024 }, (_, index) => index % 256);
const text = (value: string) => new TextEncoder().encode(value);
const once = { retry: { maxAttempts: 1 } };
const newFile = {
  driveId: DRIVE,
  externalId: "src/a.bin",
  filename: "a.bin",
  format: "file",
} as const;

describe("uploads.create", () => {
  it.effect.each([
    { transport: "proxy", bytes: everyByte },
    { transport: "direct", bytes: everyByte },
    { transport: "proxy", bytes: new Uint8Array() },
  ] as const)("stores exact bytes by $transport transfer", ({ transport, bytes }) =>
    Effect.gen(function* () {
      const { client, service } = yield* setup();
      service.settings.transport = transport;

      const created = yield* client.uploads.create({ ...newFile, bytes });
      const read = yield* client.files.snapshot({ driveId: DRIVE, documentId: created.documentId });

      expect(read.bytes).toEqual(bytes);
      expect(created).toMatchObject({ committedRevision: "1", sizeBytes: bytes.length });
      expect(read.document.contentRevision).toBe(created.committedRevision);
    }),
  );

  it.effect("is found by ID and read by its revision while the listing still leaves it out", () =>
    Effect.gen(function* () {
      const { client, service } = yield* setup(once);
      service.settings.listingLags = true;
      service.fail(/complete$/, "lost-answer");
      const unknown = yield* Effect.flip(client.uploads.create({ ...newFile, bytes: everyByte }));
      const uploadId = "uploadId" in unknown ? (unknown.uploadId ?? "") : "";

      const created = yield* client.uploads.resume({ driveId: DRIVE, uploadId });
      const target = { driveId: DRIVE, documentId: created.documentId };
      const revision = created.committedRevision;

      expect(yield* client.files.listAll({ driveId: DRIVE })).toEqual({
        files: [],
        complete: false,
      });
      expect(yield* client.files.listAllDocuments({ driveId: DRIVE })).toEqual([]);
      expect(yield* client.files.get(target)).toMatchObject({
        externalId: newFile.externalId,
        contentRevision: revision,
        sourceBytes: everyByte.length,
      });
      expect((yield* client.files.readBytes({ ...target, revision })).bytes).toEqual(everyByte);
    }),
  );

  it.effect("reports a taken external ID the same way at both checks, and never overwrites", () =>
    Effect.gen(function* () {
      const { client, service } = yield* setup();
      const atPrepare = service.put("src/a.bin", "theirs");
      const early = yield* Effect.flip(client.uploads.create({ ...newFile, bytes: everyByte }));

      service.settings.beforeComplete = () => {
        service.settings.beforeComplete = undefined;
        service.put("src/b.bin", "theirs too");
      };
      const late = yield* Effect.flip(
        client.uploads.create({ ...newFile, externalId: "src/b.bin", bytes: everyByte }),
      );

      expect(early).toMatchObject({ _tag: "FlashDriveAlreadyExistsError", status: 428 });
      expect(late).toMatchObject({ _tag: "FlashDriveAlreadyExistsError", status: 409 });
      expect(service.content(atPrepare.id)).toBe("theirs");
      expect(service.files.size).toBe(2);
    }),
  );

  it.effect(
    "sends a signed URL only the named headers, and asks for a new URL after a failure",
    () =>
      Effect.gen(function* () {
        const { client, service } = yield* setup();
        service.settings.transport = "direct";
        service.fail(/PUT \/signed/, { status: 503, headers: {}, body: new Uint8Array() });

        yield* client.uploads.create({ ...newFile, bytes: everyByte });

        const puts = service.sent(/PUT \/signed/);
        expect(puts).toHaveLength(2);
        expect(new Set(puts.map((put) => put.query.get("signature"))).size).toBe(2);
        for (const { headers } of puts) {
          expect(headers).not.toHaveProperty("authorization");
          expect(headers).not.toHaveProperty("flashdrive-client");
          expect(headers).toHaveProperty("x-storage-checksum");
        }
        expect(new TextDecoder().decode(service.sent(/complete$/)[0]?.body)).toBe(
          '{"transport":"direct"}',
        );
      }),
  );

  it.effect("refuses a signed URL that is not HTTPS before sending any bytes", () =>
    Effect.gen(function* () {
      const { client, service } = yield* setup();
      service.settings.transport = "direct";
      service.settings.signedOrigin = "http://storage.example";

      const error = yield* Effect.flip(client.uploads.create({ ...newFile, bytes: everyByte }));

      expect(error._tag).toBe("FlashDriveResponseError");
      expect(service.sent(/PUT/)).toHaveLength(0);
    }),
  );

  it.effect.each([
    { on: /POST .*\/uploads$/, fault: "lost-answer", stage: "prepare" },
    { on: /POST .*\/transfer$/, fault: "lost-answer", stage: "transfer" },
    { on: /PUT .*\/content$/, fault: "lost-request", stage: "transfer" },
    { on: /PUT .*\/content$/, fault: "lost-answer", stage: "transfer" },
  ] as const)("continues with the same key after $fault at $on", ({ on, fault, stage }) =>
    Effect.gen(function* () {
      const { client, service } = yield* setup(once);
      const input = { ...newFile, bytes: everyByte, idempotencyKey: "save-1" };
      service.fail(on, fault);

      const error = yield* Effect.flip(client.uploads.create(input));
      expect(error).toMatchObject({
        _tag: "FlashDriveUploadInterruptedError",
        stage,
        idempotencyKey: "save-1",
      });
      expect(service.files.size).toBe(0);

      const created = yield* client.uploads.create(input);
      expect(service.files.get(created.documentId)?.bytes).toEqual(everyByte);
      expect(service.files.size).toBe(1);
    }),
  );

  it.effect("reports a lost completion as unknown, then recovers it by key or by upload ID", () =>
    Effect.gen(function* () {
      const { client, service } = yield* setup(once);
      const input = { ...newFile, bytes: everyByte, idempotencyKey: "save-1" };
      service.fail(/complete$/, "lost-answer");

      const error = yield* Effect.flip(client.uploads.create(input));
      expect(error).toMatchObject({
        _tag: "FlashDriveOutcomeUnknownError",
        operation: "uploads.create",
        idempotencyKey: "save-1",
        uploadId: expect.any(String),
        cause: "connection reset",
      });
      const uploadId = "uploadId" in error ? (error.uploadId ?? "") : "";

      const byUpload = yield* client.uploads.resume({ driveId: DRIVE, uploadId });
      const byKey = yield* client.uploads.create(input);
      expect(byKey).toMatchObject(byUpload);
      expect([...service.files.values()].map((file) => file.revision)).toEqual([1]);
    }),
  );

  it.effect("applies once even if the service offers a new transfer for a completed upload", () =>
    Effect.gen(function* () {
      const { client, service } = yield* setup(once);
      const input = { ...newFile, bytes: everyByte, idempotencyKey: "save-1" };
      const first = yield* client.uploads.create(input);
      service.fail(/transfer$/, json(200, { transport: "proxy" }));

      expect(yield* client.uploads.create(input)).toEqual(first);
      expect([...service.files.values()].map((file) => file.revision)).toEqual([1]);
    }),
  );

  it.effect("checks an upload that expired before calling it unfinished", () =>
    Effect.gen(function* () {
      const { client, service } = yield* setup(once);
      const input = { ...newFile, bytes: everyByte, idempotencyKey: "save-1" };
      service.fail(/transfer$/, refusal(409, "upload_expired"));
      const unfinished = yield* Effect.flip(client.uploads.create(input));
      service.fail(/complete$/, "lost-answer");
      yield* Effect.flip(client.uploads.create(input));
      service.fail(/transfer$/, refusal(409, "upload_expired"));
      const finished = yield* client.uploads.create(input);

      expect(unfinished).toMatchObject({
        _tag: "FlashDriveRejectedError",
        code: "upload_expired",
      });
      expect(finished.committedRevision).toBe("1");
      expect(service.files.size).toBe(1);
    }),
  );

  it.effect("does not claim that nothing changed when a completed upload cannot be read back", () =>
    Effect.gen(function* () {
      const { client, service } = yield* setup(once);
      const input = { ...newFile, bytes: everyByte, idempotencyKey: "save-1" };
      yield* client.uploads.create(input);
      service.fail(/GET .*\/uploads\//, "lost-request");

      const error = yield* Effect.flip(client.uploads.create(input));

      expect(error).toMatchObject({ _tag: "FlashDriveUploadPendingError", state: "sealed" });
    }),
  );

  it.effect("refuses a key already used for other content", () =>
    Effect.gen(function* () {
      const { client } = yield* setup();
      yield* client.uploads.create({ ...newFile, bytes: everyByte, idempotencyKey: "save-1" });

      const error = yield* Effect.flip(
        client.uploads.create({ ...newFile, bytes: text("other"), idempotencyKey: "save-1" }),
      );

      expect(error).toMatchObject({
        _tag: "FlashDriveRejectedError",
        code: "idempotency_conflict",
      });
    }),
  );
});

describe("when processing raises latestRevision after an upload", () => {
  it.effect(
    "the bytes stay readable by committedRevision, and only a fresh read can change them",
    () =>
      Effect.gen(function* () {
        const { client, service } = yield* setup();
        service.settings.processingRaisesRevision = true;
        const created = yield* client.uploads.create({ ...newFile, bytes: text("one") });
        const target = { driveId: DRIVE, documentId: created.documentId };
        const document = yield* client.files.get(target);
        const revision = created.committedRevision;

        expect(document).toMatchObject({ contentRevision: revision, latestRevision: "2" });
        const read = yield* client.files.readBytes({ ...target, revision });
        expect(read.bytes).toEqual(text("one"));

        const base = { ...document, latestRevision: revision };
        const refused = yield* Effect.all([
          Effect.flip(client.uploads.replace({ driveId: DRIVE, base, bytes: text("two") })),
          Effect.flip(client.files.remove({ ...target, expectedRevision: revision })),
        ]);
        expect(refused.map((error) => error._tag)).toEqual([
          "FlashDriveStaleVersionError",
          "FlashDriveStaleVersionError",
        ]);
        expect(service.content(created.documentId)).toBe("one");

        const replaced = yield* client.uploads.replace({
          driveId: DRIVE,
          base: document,
          bytes: text("two"),
        });
        const after = yield* client.files.get(target);
        expect(after).toMatchObject({
          contentRevision: replaced.committedRevision,
          latestRevision: "4",
        });
        yield* client.files.remove({ ...target, expectedRevision: after.latestRevision });
        expect(service.files.size).toBe(0);
      }),
  );
});

describe("after an unknown outcome", () => {
  const lostCreate = Effect.fnUntraced(function* () {
    const harness = yield* setup(once);
    const input = { ...newFile, bytes: text("one"), idempotencyKey: "save-1" };
    harness.service.fail(/complete$/, "lost-answer");
    yield* Effect.flip(harness.client.uploads.create(input));
    return { ...harness, input };
  });

  it.effect("a repeat once the key is forgotten finds the file instead of adding another", () =>
    Effect.gen(function* () {
      const { client, service, input } = yield* lostCreate();
      service.forgetKeys();
      const error = yield* Effect.flip(client.uploads.create(input));

      expect(error._tag).toBe("FlashDriveAlreadyExistsError");
      expect(service.files.size).toBe(1);
    }),
  );

  it.effect("a repeat answers with the first result, even for a file deleted since", () =>
    Effect.gen(function* () {
      const { client, service, input } = yield* lostCreate();
      const [file] = service.files.values();
      const target = { driveId: DRIVE, documentId: file?.id ?? "" };
      yield* client.files.remove({ ...target, expectedRevision: "1" });

      const repeated = yield* client.uploads.create(input);
      const missing = yield* Effect.flip(client.files.get(target));

      expect(repeated).toMatchObject({ documentId: target.documentId, committedRevision: "1" });
      expect(missing._tag).toBe("FlashDriveNotFoundError");
    }),
  );

  it.effect.each([
    { keys: "remembered", forget: false },
    { keys: "forgotten", forget: true },
  ])("a repeated replace never undoes a later writer, with keys $keys", ({ forget }) =>
    Effect.gen(function* () {
      const { client, service } = yield* setup(once);
      const file = service.put("index.json", "one");
      const target = { driveId: DRIVE, documentId: file.id };
      const base = yield* client.files.get(target);
      const input = { driveId: DRIVE, base, bytes: text("mine"), idempotencyKey: "index-1" };
      service.fail(/complete$/, "lost-answer");
      yield* Effect.flip(client.uploads.replace(input));
      service.overwrite(file.id, "theirs");
      if (forget) service.forgetKeys();

      const repeated = yield* client.uploads.replace(input).pipe(
        Effect.map((result) => result.committedRevision),
        Effect.catchTags({ FlashDriveStaleVersionError: (error) => Effect.succeed(error._tag) }),
      );

      expect(repeated).toBe(forget ? "FlashDriveStaleVersionError" : "2");
      expect((yield* client.files.get(target)).contentRevision).toBe("3");
      expect(service.content(file.id)).toBe("theirs");
    }),
  );
});

describe("after the service accepts an upload", () => {
  it.effect.each([
    refusal(401, "invalid_credentials"),
    refusal(403, "forbidden"),
    refusal(404, "not_found"),
    { status: 200, headers: {}, body: text("<html>") },
  ])("a status read answered with %o leaves it pending, not refused", (answer) =>
    Effect.gen(function* () {
      const { client, service } = yield* setup(once);
      service.settings.settleReads = 1;
      service.fail(/GET .*\/uploads\//, answer);
      const completed = yield* Deferred.make<void>();
      service.settings.beforeComplete = () => Deferred.doneUnsafe(completed, Effect.void);
      const saving = yield* Effect.forkChild(
        Effect.flip(client.uploads.create({ ...newFile, bytes: everyByte })),
      );
      yield* Deferred.await(completed);
      yield* TestClock.adjust("250 millis");

      expect(yield* Fiber.join(saving)).toMatchObject({
        _tag: "FlashDriveUploadPendingError",
        uploadId: service
          .sent(/complete$/)[0]
          ?.path.split("/")
          .at(-2),
        state: "accepted",
      });
      expect(service.files.size).toBe(1);
    }),
  );

  it.effect("an unreadable answer to completion leaves it pending, with the upload ID", () =>
    Effect.gen(function* () {
      const { client, service } = yield* setup(once);
      service.fail(/complete$/, { status: 202, headers: {}, body: text("<html>") });
      const error = yield* Effect.flip(client.uploads.create({ ...newFile, bytes: everyByte }));

      expect(error).toMatchObject({
        _tag: "FlashDriveUploadPendingError",
        uploadId: expect.any(String),
        cause: { _tag: "FlashDriveResponseError" },
      });
    }),
  );
});

describe("uploads.replace", () => {
  it.effect("keeps the folder and labels, and leaves out labels the service sets", () =>
    Effect.gen(function* () {
      const { client, service } = yield* setup();
      const file = service.put("notes.md", "one", {
        folderId: "folder-1",
        format: "md",
        metadata: { session: "s1", "media.width": 3, "index.state": "done" },
      });
      const base = yield* client.files.get({ driveId: DRIVE, documentId: file.id });

      yield* client.uploads.replace({ driveId: DRIVE, base, bytes: text("two") });

      expect(service.files.get(file.id)).toMatchObject({
        externalId: "notes.md",
        folderId: "folder-1",
        format: "md",
        metadata: { session: "s1" },
        revision: 2,
      });
      expect(service.content(file.id)).toBe("two");
    }),
  );

  it.effect("fails as stale at both checks and keeps the other writer's bytes", () =>
    Effect.gen(function* () {
      const { client, service } = yield* setup();
      const file = service.put("notes.md", "one");
      const target = { driveId: DRIVE, documentId: file.id };
      const first = yield* client.files.get(target);
      service.overwrite(file.id, "theirs");
      const early = yield* Effect.flip(
        client.uploads.replace({ driveId: DRIVE, base: first, bytes: text("mine") }),
      );

      const second = yield* client.files.get(target);
      service.settings.beforeComplete = () => service.overwrite(file.id, "theirs again");
      const late = yield* Effect.flip(
        client.uploads.replace({ driveId: DRIVE, base: second, bytes: text("mine") }),
      );

      expect(early).toMatchObject({ _tag: "FlashDriveStaleVersionError", status: 412 });
      expect(late).toMatchObject({ _tag: "FlashDriveStaleVersionError", status: 412 });
      expect(service.sent(/complete$/)).toHaveLength(1);
      expect(service.content(file.id)).toBe("theirs again");
    }),
  );
});

describe("uploads.resume", () => {
  const accepted = Effect.fnUntraced(function* (settleReads: number) {
    const harness = yield* setup(once);
    harness.service.settings.settleReads = settleReads;
    harness.service.fail(/complete$/, "lost-answer");
    const error = yield* Effect.flip(
      harness.client.uploads.create({ ...newFile, bytes: everyByte }),
    );
    const uploadId = "uploadId" in error ? (error.uploadId ?? "") : "";
    return { ...harness, target: { driveId: DRIVE, uploadId } };
  });

  it.effect("waits until the service names the revision", () =>
    Effect.gen(function* () {
      const { client, target } = yield* accepted(3);
      const waiting = yield* Effect.forkChild(client.uploads.resume(target));
      yield* TestClock.adjust("750 millis");
      expect(yield* Fiber.join(waiting)).toMatchObject({
        uploadId: target.uploadId,
        committedRevision: "1",
      });
    }),
  );

  it.effect("reports a slow upload as pending, not failed", () =>
    Effect.gen(function* () {
      const { client, target } = yield* accepted(1_000);
      const waiting = yield* Effect.forkChild(
        Effect.flip(client.uploads.resume({ ...target, settleTimeout: "10 seconds" })),
      );
      yield* TestClock.adjust("10 seconds");
      expect(yield* Fiber.join(waiting)).toMatchObject({
        _tag: "FlashDriveUploadPendingError",
        uploadId: target.uploadId,
        state: "accepted",
      });
    }),
  );

  it.effect("separates an upload without bytes from one the service failed", () =>
    Effect.gen(function* () {
      const { client, service } = yield* setup(once);
      service.fail(/transfer$/, refusal(403, "forbidden"));
      yield* Effect.flip(client.uploads.create({ ...newFile, bytes: everyByte }));
      const uploadId =
        service
          .sent(/transfer$/)[0]
          ?.path.split("/")
          .at(-2) ?? "";

      const waiting = yield* Effect.flip(client.uploads.resume({ driveId: DRIVE, uploadId }));
      service.fail(/GET .*\/uploads\//, {
        status: 200,
        headers: {},
        body: text(`{"id":"${uploadId}","state":"failed","error_code":"file_unreadable"}`),
      });
      const failed = yield* Effect.flip(client.uploads.resume({ driveId: DRIVE, uploadId }));

      expect(waiting._tag).toBe("FlashDriveUploadInterruptedError");
      expect(failed).toMatchObject({
        _tag: "FlashDriveUploadFailedError",
        code: "file_unreadable",
      });
    }),
  );
});

describe("local-only guard", () => {
  it.effect("refuses local-only names before sending anything, whatever the caller allows", () =>
    Effect.gen(function* () {
      const { client, service } = yield* setup({ localOnly: () => undefined });
      const send = (externalId: string) =>
        client.uploads.create({ ...newFile, externalId, bytes: everyByte });

      const git = yield* Effect.flip(send(".git/config"));
      const env = yield* Effect.flip(send("apps/web/.env"));
      expect(git).toMatchObject({ _tag: "FlashDrivePathRefusedError", reason: "git" });
      expect(env).toMatchObject({ _tag: "FlashDrivePathRefusedError", reason: "env-file" });
      expect(service.requests).toHaveLength(0);

      yield* send("node_modules/kept-on-purpose.js");
      expect(service.files.size).toBe(1);
    }),
  );

  it.effect("keeps dependencies and credentials local by default, also through a rename", () =>
    Effect.gen(function* () {
      const { client, service } = yield* setup();
      const file = service.put("key.txt", "synthetic");
      const errors = yield* Effect.all([
        Effect.flip(
          client.uploads.create({ ...newFile, externalId: "node_modules/a.js", bytes: everyByte }),
        ),
        Effect.flip(
          client.files.relocate({
            driveId: DRIVE,
            documentId: file.id,
            expectedRevision: "1",
            filename: "id_rsa",
          }),
        ),
        Effect.flip(client.folders.create({ driveId: DRIVE, name: ".git" })),
      ]);

      expect(errors).toMatchObject([
        { reason: "dependencies", refusedBy: "client" },
        { reason: "credentials", refusedBy: "client" },
        { reason: "git", refusedBy: "client" },
      ]);
      expect(service.requests).toHaveLength(0);
    }),
  );
});
