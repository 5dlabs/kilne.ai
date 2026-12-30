import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Formatter from "effect/Formatter";
import * as Redacted from "effect/Redacted";
import * as TestClock from "effect/testing/TestClock";

import { FlashDriveCredentialError } from "./errors.ts";
import { DRIVE, json, refusal, TOKEN } from "./testing/fakeFlashDrive.ts";
import { setup } from "./testing/harness.ts";

const text = (value: string) => new TextEncoder().encode(value);
const once = { retry: { maxAttempts: 1 } };

describe("requests", () => {
  it.effect("carry the credential and this application's name, and no trace headers", () =>
    Effect.gen(function* () {
      const { client, service } = yield* setup();
      const file = service.put("a.txt", "one");
      yield* client.files
        .get({ driveId: DRIVE, documentId: file.id })
        .pipe(Effect.withSpan("caller"));

      expect(service.requests[0]?.headers).toEqual({
        authorization: `Bearer ${TOKEN}`,
        "flashdrive-client": "kiln-test/0.0.1",
      });
    }),
  );

  it.effect("read the credential again for every attempt", () =>
    Effect.gen(function* () {
      const tokens = ["expired-token", TOKEN];
      const { client, service } = yield* setup({
        credential: Effect.sync(() => Redacted.make(tokens.shift() ?? "")),
      });
      const file = service.put("a.txt", "one");
      service.fail(/GET/, refusal(503, "unavailable"));

      yield* client.files.get({ driveId: DRIVE, documentId: file.id });

      expect(service.requests.map((request) => request.headers["authorization"])).toEqual([
        "Bearer expired-token",
        `Bearer ${TOKEN}`,
      ]);
    }),
  );

  it.effect("are not sent when the credential cannot be read", () =>
    Effect.gen(function* () {
      const { client, service } = yield* setup({
        credential: Effect.fail(new FlashDriveCredentialError({ cause: "locked" })),
      });
      const error = yield* Effect.flip(client.files.listAll({ driveId: DRIVE }));

      expect(error._tag).toBe("FlashDriveCredentialError");
      expect(service.requests).toHaveLength(0);
    }),
  );

  it.effect("never put the credential or a signed URL in an error", () =>
    Effect.gen(function* () {
      const { client, service } = yield* setup(once);
      service.settings.transport = "direct";
      service.fail(/PUT \/signed/, "lost-request");
      service.fail(/GET/, "lost-request");
      const errors = yield* Effect.all([
        Effect.flip(
          client.uploads.create({
            driveId: DRIVE,
            externalId: "a",
            filename: "a",
            format: "file",
            bytes: text("x"),
          }),
        ),
        Effect.flip(client.files.listAll({ driveId: DRIVE })),
      ]);
      const shown = Formatter.format(errors) + JSON.stringify(errors);

      expect(errors.map((error) => error._tag)).toEqual([
        "FlashDriveUploadInterruptedError",
        "FlashDriveUnavailableError",
      ]);
      expect(shown).not.toContain(TOKEN);
      expect(shown).not.toContain("signature");
    }),
  );

  it.effect("refuse an ID that would change the route", () =>
    Effect.gen(function* () {
      const { client, service } = yield* setup();
      const error = yield* Effect.flip(
        client.files.get({ driveId: DRIVE, documentId: "../../workspaces/other" }),
      );
      expect(error).toMatchObject({ _tag: "FlashDriveInvalidInputError", field: "documentId" });
      expect(service.requests).toHaveLength(0);
    }),
  );
});

describe("refusals", () => {
  it.effect.each([
    [refusal(401, "invalid_credentials"), "FlashDriveAuthenticationError"],
    [refusal(403, "forbidden"), "FlashDrivePermissionError"],
    [refusal(404, "not_found"), "FlashDriveNotFoundError"],
    [refusal(402, "payment_required"), "FlashDriveQuotaError"],
    [refusal(409, "drive_limit_exceeded", { type: "quota" }), "FlashDriveQuotaError"],
    [refusal(404, "source_unavailable"), "FlashDriveNotFoundError"],
    [refusal(409, "duplicate_name"), "FlashDriveRejectedError"],
    [refusal(410, "api_version_retired", { type: "upgrade" }), "FlashDriveRejectedError"],
    [refusal(415, "unsupported_media_type"), "FlashDriveRejectedError"],
    [
      refusal(409, "request_in_progress", {
        retryable: "after_retry_after",
        retry_key: "same",
        details: { retry_after_seconds: 3 },
      }),
      "FlashDriveRateLimitedError",
    ],
    [refusal(500, "internal_error"), "FlashDriveUnavailableError"],
    [refusal(412, "stale_version"), "FlashDriveStaleVersionError"],
    [refusal(400, "git_data_stays_local"), "FlashDrivePathRefusedError"],
    [refusal(400, "env_file_stays_local"), "FlashDrivePathRefusedError"],
    [refusal(400, "a_code_added_later"), "FlashDriveRejectedError"],
    [refusal(503, "unavailable"), "FlashDriveUnavailableError"],
    [{ status: 502, headers: {}, body: text("<html>") }, "FlashDriveUnavailableError"],
    [{ status: 302, headers: { location: "/x" }, body: text("") }, "FlashDriveResponseError"],
    [json(200, { unexpected: true }), "FlashDriveResponseError"],
  ] as const)("map %o to %s", ([answer, tag]) =>
    Effect.gen(function* () {
      const { client, service } = yield* setup(once);
      service.fail(/GET/, answer);
      const error = yield* Effect.flip(client.files.get({ driveId: DRIVE, documentId: "d" }));
      expect(error._tag).toBe(tag);
    }),
  );
});

describe("retries", () => {
  it.effect("wait for the time the service asks for", () =>
    Effect.gen(function* () {
      const { client, service } = yield* setup({ retry: { baseDelay: "500 millis" } });
      const file = service.put("a.txt", "one");
      service.fail(/GET/, refusal(429, "rate_limited", {}, { "retry-after": "5" }));
      const reading = yield* Effect.forkChild(
        client.files.get({ driveId: DRIVE, documentId: file.id }),
      );

      yield* TestClock.adjust("4999 millis");
      expect(service.requests).toHaveLength(1);
      yield* TestClock.adjust("1 millis");
      expect(yield* Fiber.join(reading)).toMatchObject({ id: file.id });
      expect(service.requests).toHaveLength(2);
    }),
  );

  it.effect("hand a long wait back to the caller at once", () =>
    Effect.gen(function* () {
      const { client, service } = yield* setup();
      service.fail(/GET/, refusal(429, "rate_limited", {}, { "retry-after": "3600" }));
      const error = yield* Effect.flip(client.files.listAll({ driveId: DRIVE }));

      expect(error).toMatchObject({
        _tag: "FlashDriveRateLimitedError",
        retryAfterMs: 3_600_000,
      });
      expect(service.requests).toHaveLength(1);
    }),
  );

  it.effect("stop after the last attempt, and end a request that never answers", () =>
    Effect.gen(function* () {
      const { client, service } = yield* setup({ requestTimeout: "10 seconds" });
      service.fail(/GET/, "hang", 3);
      const reading = yield* Effect.forkChild(
        Effect.flip(client.files.listAll({ driveId: DRIVE })),
      );
      yield* TestClock.adjust("30 seconds");

      expect(yield* Fiber.join(reading)).toMatchObject({
        _tag: "FlashDriveUnavailableError",
        cause: "The request timed out.",
      });
      expect(service.requests).toHaveLength(3);
    }),
  );

  it.effect.each(["lost-request", "lost-answer", "gateway-timeout"] as const)(
    "repeat a keyed change after a %s and apply it once",
    (fault) =>
      Effect.gen(function* () {
        const { client, service } = yield* setup();
        const file = service.put("log", "one");
        service.fail(/PATCH .*\/source$/, fault);

        const receipt = yield* client.files.writeBytes({
          driveId: DRIVE,
          documentId: file.id,
          expectedRevision: "1",
          bytes: text(" two"),
          at: "end",
        });

        const [first, second] = service.sent(/PATCH .*\/source$/);
        expect(receipt.committedRevision).toBe("2");
        expect(service.content(file.id)).toBe("one two");
        expect(second?.headers["idempotency-key"]).toBe(first?.headers["idempotency-key"]);
        expect(second?.body).toEqual(first?.body);
      }),
  );

  it.effect.each(["lost-answer", "gateway-timeout"] as const)(
    "never repeat a change without a key after a %s",
    (fault) =>
      Effect.gen(function* () {
        const { client, service } = yield* setup();
        const file = service.put("a.txt", "one");
        service.fail(/PATCH/, fault);

        const error = yield* Effect.flip(
          client.files.relocate({
            driveId: DRIVE,
            documentId: file.id,
            expectedRevision: "1",
            filename: "b.txt",
          }),
        );

        expect(error).toMatchObject({
          _tag: "FlashDriveOutcomeUnknownError",
          operation: "files.relocate",
          idempotencyKey: undefined,
        });
        expect(service.sent(/PATCH/)).toHaveLength(1);
        expect(service.files.get(file.id)?.filename).toBe("b.txt");
      }),
  );

  it.effect.each([
    refusal(429, "rate_limited", {}, { "retry-after": "3600" }),
    refusal(401, "invalid_credentials"),
    refusal(409, "request_in_progress", { retryable: "after_backoff", retry_key: "same" }),
    { status: 302, headers: { location: "/x" }, body: text("") },
  ])("do not read %o as proof that an unanswered attempt did nothing", (answer) =>
    Effect.gen(function* () {
      const { client, service } = yield* setup({ retry: { maxAttempts: 2, baseDelay: 0 } });
      const file = service.put("a.txt", "one");
      service.fail(/DELETE/, "lost-answer");
      service.fail(/DELETE/, answer);

      const error = yield* Effect.flip(
        client.files.remove({
          driveId: DRIVE,
          documentId: file.id,
          expectedRevision: "1",
          idempotencyKey: "remove-1",
        }),
      );

      expect(error).toMatchObject({
        _tag: "FlashDriveOutcomeUnknownError",
        idempotencyKey: "remove-1",
      });
      expect(service.files.has(file.id)).toBe(false);
    }),
  );

  it.effect("keep an unanswered change unknown when the credential is gone for the repeat", () =>
    Effect.gen(function* () {
      const tokens = [TOKEN];
      const { client, service } = yield* setup({
        credential: Effect.suspend(() => {
          const token = tokens.shift();
          return token === undefined
            ? Effect.fail(new FlashDriveCredentialError({ cause: "locked" }))
            : Effect.succeed(Redacted.make(token));
        }),
      });
      const file = service.put("a.txt", "one");
      const target = { driveId: DRIVE, documentId: file.id };
      const remove = { ...target, expectedRevision: "1", idempotencyKey: "remove-1" };
      service.fail(/DELETE/, "lost-answer");

      const error = yield* Effect.flip(client.files.remove(remove));

      expect(error).toMatchObject({
        _tag: "FlashDriveOutcomeUnknownError",
        idempotencyKey: "remove-1",
        cause: { _tag: "FlashDriveCredentialError" },
      });
      tokens.push(TOKEN, TOKEN);
      expect((yield* Effect.flip(client.files.get(target)))._tag).toBe("FlashDriveNotFoundError");
      expect((yield* client.files.remove(remove)).documents).toEqual([
        { id: file.id, revision: "2" },
      ]);
    }),
  );
});

describe("configuration", () => {
  it.effect.each([
    [{ baseUrl: "http://api.example" }, "baseUrl"],
    [{ baseUrl: "https://api.example/v1" }, "baseUrl"],
    [{ baseUrl: "https://user@api.example" }, "baseUrl"],
    [{ client: { name: "has space", version: "1" } }, "client.name"],
    [{ client: { name: "kiln", version: "1/2" } }, "client.version"],
    [{ retry: { maxAttempts: 0 } }, "retry.maxAttempts"],
  ] as const)("refuses %o", ([options, field]) =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(setup(options));
      expect(error).toMatchObject({ _tag: "FlashDriveInvalidInputError", field });
    }),
  );
});
