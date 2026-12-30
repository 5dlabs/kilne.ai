import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";

import { DRIVE, TOKEN } from "./testing/fakeFlashDrive.ts";
import { setupLoopback } from "./testing/harness.ts";

const everyByte = Uint8Array.from({ length: 200_000 }, (_, index) => index % 256);

// Real fetch over real sockets. The service behind them is still the synthetic one.
describe("over loopback sockets", () => {
  it.live.each(["proxy", "direct"] as const)("round-trips binary by %s transfer", (transport) =>
    Effect.gen(function* () {
      const { client, service } = yield* setupLoopback();
      service.settings.transport = transport;
      const created = yield* client.uploads.create({
        driveId: DRIVE,
        externalId: "src/a.bin",
        filename: "a.bin",
        format: "file",
        bytes: everyByte,
      });
      const target = { driveId: DRIVE, documentId: created.documentId };
      const range = { offset: 100_000, length: 5_000 };

      expect((yield* client.files.readBytes(target)).bytes).toEqual(everyByte);
      expect((yield* client.files.readBytes({ ...target, range })).bytes).toEqual(
        everyByte.slice(100_000, 105_000),
      );
      const [signed] = service.sent(/PUT \/signed/);
      expect(signed?.headers["authorization"]).toBeUndefined();
      expect(signed?.headers["content-type"]).toBeUndefined();
      expect(signed?.headers["content-length"] ?? "200000").toBe("200000");
      expect(service.sent(/complete$/)[0]?.headers["authorization"]).toBe(`Bearer ${TOKEN}`);
    }),
  );

  it.live("applies a keyed write once when the socket dies after the write", () =>
    Effect.gen(function* () {
      const { client, service } = yield* setupLoopback();
      const file = service.put("log", "one");
      service.fail(/PATCH/, "lost-answer");
      yield* client.files.writeBytes({
        driveId: DRIVE,
        documentId: file.id,
        expectedRevision: "1",
        bytes: new TextEncoder().encode(" two"),
        at: "end",
      });

      expect(service.sent(/PATCH/)).toHaveLength(2);
      expect(service.content(file.id)).toBe("one two");
    }),
  );

  it.live("reads again when the socket dies in the middle of a body", () =>
    Effect.gen(function* () {
      const { client, service } = yield* setupLoopback();
      const file = service.put("a.bin", everyByte);
      service.fail(/source$/, "short-body");
      const read = yield* client.files.readBytes({ driveId: DRIVE, documentId: file.id });

      expect(read.bytes).toEqual(everyByte);
      expect(service.sent(/source$/)).toHaveLength(2);
    }),
  );

  it.live("sends a change without a key once when the socket dies", () =>
    Effect.gen(function* () {
      const { client, service } = yield* setupLoopback();
      const file = service.put("a.txt", "one");
      service.fail(/PATCH/, "lost-answer");
      const error = yield* Effect.flip(
        client.files.relocate({
          driveId: DRIVE,
          documentId: file.id,
          expectedRevision: "1",
          filename: "b.txt",
        }),
      );

      expect(error._tag).toBe("FlashDriveOutcomeUnknownError");
      expect(service.sent(/PATCH/)).toHaveLength(1);
    }),
  );

  it.live("closes the request when the caller is interrupted", () =>
    Effect.gen(function* () {
      const { client, service, hung, hangUp } = yield* setupLoopback();
      service.fail(/GET/, "hang");
      const reading = yield* Effect.forkChild(client.files.listAll({ driveId: DRIVE }));
      yield* hung;
      yield* Fiber.interrupt(reading);
      yield* hangUp;

      expect(service.requests).toHaveLength(1);
    }),
  );
});
