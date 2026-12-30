// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import { FlashDriveCredentialError } from "@t3tools/flashdrive";
import {
  DRIVE,
  type FakeFlashDrive,
  type Fault,
  refusal,
  setup as connect,
} from "@t3tools/flashdrive/testing";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Redacted from "effect/Redacted";
import { TestClock } from "effect/testing";

import { makeFlashDriveRoamingDrive } from "./FlashDriveRoamingDrive.ts";
import { makeLocalDrive } from "./LocalDrive.ts";
import { applyStagedRestore, pruneRestorePoints, publishRestorePoint } from "./RestorePoints.ts";
import { makeWorkspace, PREFIX } from "./RoamingDrive.testkit.ts";
import { type DriveObject, RoamingDrive, type RoamingDriveError } from "./RoamingDrive.ts";
import { captureWorkspace } from "./workspaceCapture.ts";

const bytes = (text: string) => new Uint8Array(Buffer.from(text));
const answer = (body: unknown): Fault => ({
  status: 200,
  headers: {},
  body: bytes(JSON.stringify(body)),
});
const DETAILS = /^GET .*\/documents\/[^/]+$/;
const COMPLETE = /^POST .*\/complete$/;
const UPLOAD_STATUS = /^GET .*\/uploads\/[^/]+$/;

const setup = Effect.fnUntraced(function* (options?: Parameters<typeof connect>[0]) {
  const { service, client } = yield* connect(options);
  const drive = makeFlashDriveRoamingDrive(client, DRIVE);
  const keys = () => [...service.files.values()].map((file) => file.externalId).toSorted();
  return { service, drive, keys, ...(yield* makeWorkspace(drive)) };
});

/** Fails every matching request until the returned function is called. */
const failUntil = (service: FakeFlashDrive, on: RegExp, fault: Fault) => {
  let active = true;
  const pattern = new RegExp(on);
  pattern.test = (line) => active && on.test(line);
  service.fail(pattern, fault, Number.POSITIVE_INFINITY);
  return () => {
    active = false;
  };
};

// Everything here runs against the client's synthetic service, never FlashDrive.
it.layer(NodeServices.layer)("FlashDriveRoamingDrive", (it) => {
  describe("snapshots", () => {
    it.effect.each([
      { name: "nothing else happens", raises: false, lags: false },
      { name: "indexing raises the latest revision", raises: true, lags: false },
      { name: "listings lag behind", raises: false, lags: true },
      { name: "both happen", raises: true, lags: true },
    ])("publishes and restores when $name", ({ raises, lags }) =>
      Effect.gen(function* () {
        const { service, write, read, snapshot, stage } = yield* setup();
        service.settings.processingRaisesRevision = raises;
        service.settings.listingLags = lags;
        yield* write("a.ts", "older");
        yield* write("same.ts", "same");
        yield* snapshot("one");
        yield* write("a.ts", "newer");
        yield* snapshot("two");
        if (lags) {
          expect(yield* stage("early").pipe(Effect.flip)).toMatchObject({ reason: "not-listed" });
        }
        service.settings.listingLags = false;
        const staged = yield* stage("restored");
        expect(staged.point).toMatchObject({ id: "two", parent: "one" });
        expect(yield* read("a.ts", staged.directory)).toBe("newer");
        expect(yield* read("same.ts", staged.directory)).toBe("same");
      }),
    );

    it.effect("keeps both points when two devices publish at once", () =>
      Effect.gen(function* () {
        const { drive, write, snapshot, stage, read } = yield* setup();
        const desktop = yield* makeWorkspace(drive);
        yield* write("a.ts", "laptop");
        yield* desktop.write("a.ts", "desktop");
        yield* Effect.all([snapshot("l"), desktop.snapshot("d", { device: "desktop" })], {
          concurrency: "unbounded",
        });
        expect(yield* read("a.ts", (yield* stage("from-l", "l")).directory)).toBe("laptop");
        expect(yield* read("a.ts", (yield* stage("from-d", "d")).directory)).toBe("desktop");
      }),
    );

    it.effect.each([
      { name: "completions lose their answers", fault: "lost-answer", status: false, lags: false },
      { name: "listings lag as well", fault: "lost-answer", status: false, lags: true },
      { name: "the upload status is lost too", fault: "lost-answer", status: true, lags: false },
      { name: "no completion arrives", fault: "lost-request", status: false, lags: false },
    ] as const)("never loses or doubles a snapshot when $name", ({ fault, status, lags }) =>
      Effect.gen(function* () {
        const { service, write, keys, snapshot, stage } = yield* setup();
        yield* write("a.ts", "good");
        service.settings.listingLags = lags;
        const recover = [failUntil(service, COMPLETE, fault)];
        if (status) recover.push(failUntil(service, UPLOAD_STATUS, "lost-answer"));
        const first = yield* snapshot("one").pipe(Effect.result);
        if (fault === "lost-request") {
          expect(first).toMatchObject({ failure: { reason: "outcome-unknown" } });
          expect(keys()).toEqual([]);
        } else expect(first).toMatchObject({ success: { id: "one" } });

        for (const lift of recover) lift();
        service.settings.listingLags = false;
        yield* snapshot("one");
        expect((yield* stage("restored")).point.id).toBe("one");
        expect(keys()).toEqual(
          ["index.json", "packs/one-0", "points/one.json"].map((key) => `${PREFIX}/${key}`),
        );
      }),
    );

    it.effect("prunes by age and keeps everything while the listing lags", () =>
      Effect.gen(function* () {
        const { service, drive, write, keys, snapshot } = yield* setup();
        yield* write("a.ts", "good");
        yield* snapshot("one");
        yield* drive.create(`${PREFIX}/packs/abandoned-0`, bytes("left over"));
        const prune = pruneRestorePoints(PREFIX).pipe(Effect.provideService(RoamingDrive, drive));
        yield* TestClock.setTime(Date.parse("2026-01-01T12:00:00Z"));
        expect(yield* prune).toMatchObject({ deleted: 0 });

        yield* TestClock.setTime(Date.parse("2026-01-03T00:00:00Z"));
        service.settings.listingLags = true;
        service.put("elsewhere.txt", "recent");
        const before = keys();
        expect(yield* prune.pipe(Effect.flip)).toMatchObject({ reason: "not-listed" });
        expect(keys()).toEqual(before);
        service.settings.listingLags = false;
        expect(yield* prune).toMatchObject({ deleted: 1 });
        expect(keys()).not.toContain(`${PREFIX}/packs/abandoned-0`);
      }),
    );
  });

  describe("objects", () => {
    it.effect("finds keys on every page, whatever a listing's path follows", () =>
      Effect.gen(function* () {
        const { service, drive } = yield* setup();
        for (let number = 0; number < 120; number++) service.put(`other/${number}`, "x");
        const created = yield* drive.create("kiln/a.json", bytes("a"));
        service.settings.pathFollows = "location";
        service.files.get(created.id)!.filename = "renamed.json";
        expect(yield* drive.list("kiln/")).toEqual([created]);
        expect(yield* drive.find("kiln/a.json")).toEqual(created);
        expect(yield* drive.find("kiln/b.json")).toBeNull();
        expect(yield* drive.list("other/")).toHaveLength(120);

        service.settings.listingLags = true;
        const recent = yield* drive.create("kiln/recent", bytes("b"));
        expect(yield* drive.list("kiln/").pipe(Effect.flip)).toMatchObject({
          reason: "not-listed",
        });
        expect(yield* drive.find("kiln/recent").pipe(Effect.flip)).toMatchObject({
          reason: "not-listed",
        });
        expect(yield* drive.find("kiln/a.json")).toEqual(created);
        expect(yield* drive.stat(recent)).toEqual(recent);
      }),
    );

    it.effect.each([
      { name: "another writer's bytes", theirs: true },
      { name: "only the latest revision", theirs: false },
    ])("replaces only its own version when $name changed", ({ theirs }) =>
      Effect.gen(function* () {
        const { service, drive } = yield* setup();
        const object = yield* drive.create("kiln/a", bytes("mine"));
        service.settings.beforeComplete = () => {
          service.settings.beforeComplete = undefined;
          if (theirs) service.overwrite(object.id, "theirs");
          else service.files.get(object.id)!.revision++;
        };
        const result = yield* drive.replace(object, bytes("next")).pipe(Effect.result);
        if (theirs) expect(result).toMatchObject({ failure: { reason: "stale" } });
        expect(service.content(object.id)).toBe(theirs ? "theirs" : "next");
        expect(yield* drive.remove(object).pipe(Effect.flip)).toMatchObject({ reason: "stale" });
        expect(yield* drive.read(object).pipe(Effect.flip)).toMatchObject({ reason: "stale" });
        yield* drive.remove(yield* drive.stat(object));
        expect(yield* drive.stat(object).pipe(Effect.flip)).toMatchObject({ reason: "missing" });
      }),
    );

    it.effect("reads a size sent as text", () =>
      Effect.gen(function* () {
        const { service, drive } = yield* setup();
        const object = yield* drive.create("kiln/a", bytes("one"));
        const details = {
          id: object.id,
          external_id: object.key,
          source_bytes: "3",
          latest_revision: "2",
          content_revision: "1",
        };
        service.fail(DETAILS, answer(details));
        expect(yield* drive.stat(object)).toEqual({ ...object, createdAt: Infinity });
        service.fail(DETAILS, answer({ ...details, content_revision: null }));
        expect(yield* drive.stat(object).pipe(Effect.flip)).toMatchObject({
          reason: "unavailable",
        });
      }),
    );

    it.effect("sends an upload the service failed again under a new key", () =>
      Effect.gen(function* () {
        const { service, drive } = yield* setup();
        service.fail(COMPLETE, answer({ id: "upload-1", state: "failed", error_code: "broken" }));
        const object = yield* drive.create("kiln/a", bytes("one"));
        expect(service.content(object.id)).toBe("one");
      }),
    );

    it.effect("creates again after a deletion, and never over other bytes", () =>
      Effect.gen(function* () {
        const { service, drive } = yield* setup();
        const first = yield* drive.create("kiln/a", bytes("one"));
        expect(yield* drive.create("kiln/a", bytes("one"))).toEqual(first);
        expect(yield* drive.create("kiln/a", bytes("two")).pipe(Effect.flip)).toMatchObject({
          reason: "already-exists",
        });
        yield* drive.replace(first, bytes("three"));
        // The repeat is answered from the first create, whose bytes are gone.
        expect(yield* drive.create("kiln/a", bytes("one")).pipe(Effect.flip)).toMatchObject({
          reason: "already-exists",
          id: first.id,
        });
        expect(service.content(first.id)).toBe("three");

        yield* drive.remove(yield* drive.stat(first));
        const second = yield* drive.create("kiln/a", bytes("one"));
        expect(second.id).not.toBe(first.id);
        expect(yield* drive.read(second)).toEqual(bytes("one"));
      }),
    );
  });

  describe("failures", () => {
    const unreadable = answer({});
    it.effect.each([
      ["stat", DETAILS, refusal(401, "invalid_credentials"), "refused"],
      ["stat", DETAILS, refusal(403, "forbidden"), "refused"],
      ["stat", DETAILS, refusal(404, "not_found"), "missing"],
      ["stat", DETAILS, refusal(503, "unavailable"), "unavailable"],
      ["stat", DETAILS, unreadable, "unavailable"],
      ["read", /^GET .*\/source$/, "short-body", "unavailable"],
      ["read", /^GET .*\/source$/, refusal(412, "stale_version"), "stale"],
      ["create", /^POST .*\/uploads$/, refusal(402, "payment_required"), "refused"],
      ["create", /^POST .*\/uploads$/, refusal(429, "upload_limit"), "unavailable"],
      ["create", /^POST .*\/uploads$/, "lost-answer", "unavailable"],
      ["create", /^PUT .*\/content$/, "lost-request", "unavailable"],
      ["create", COMPLETE, refusal(409, "upload_expired"), "refused"],
      ["create", COMPLETE, refusal(503, "unavailable"), "outcome-unknown"],
      ["create", COMPLETE, unreadable, "outcome-unknown"],
      ["replace", COMPLETE, refusal(503, "unavailable"), "outcome-unknown"],
      ["remove", /^DELETE /, "lost-answer", "outcome-unknown"],
      ["remove", /^DELETE /, refusal(403, "forbidden"), "refused"],
    ] as const)("%s failing at %s reports the outcome (%#)", ([operation, on, fault, reason]) =>
      Effect.gen(function* () {
        const { service, drive } = yield* setup();
        const object = yield* drive.create("kiln/a", bytes("one"));
        failUntil(service, on, fault);
        const run: Effect.Effect<DriveObject | Uint8Array | void, RoamingDriveError> =
          operation === "create"
            ? drive.create("kiln/b", bytes("two"))
            : operation === "replace"
              ? drive.replace(object, bytes("two"))
              : drive[operation](object);
        expect(yield* run.pipe(Effect.flip)).toMatchObject({ reason });
      }),
    );

    it.effect("calls an accepted upload unknown when its status is refused", () =>
      Effect.gen(function* () {
        const { service, drive, keys } = yield* setup();
        service.settings.settleReads = 2;
        failUntil(service, UPLOAD_STATUS, refusal(401, "invalid_credentials"));
        const completed = yield* Deferred.make<void>();
        service.settings.beforeComplete = () => Deferred.doneUnsafe(completed, Effect.void);
        const creating = yield* drive
          .create("kiln/a", bytes("one"))
          .pipe(Effect.flip, Effect.forkChild);
        yield* Deferred.await(completed);
        yield* TestClock.adjust("1 minute");
        expect(yield* Fiber.join(creating)).toMatchObject({ reason: "outcome-unknown" });
        expect(keys()).toEqual(["kiln/a"]);
      }),
    );

    it.effect("calls a write unknown when the credential fails after a lost answer", () =>
      Effect.gen(function* () {
        let locked = false;
        const { service, drive, keys } = yield* setup({
          credential: Effect.suspend(() =>
            locked
              ? Effect.fail(new FlashDriveCredentialError({ cause: "locked" }))
              : Effect.succeed(Redacted.make("synthetic-token")),
          ),
        });
        service.settings.beforeComplete = () => {
          locked = true;
        };
        service.fail(COMPLETE, "lost-answer");
        const error = yield* drive.create("kiln/a", bytes("one")).pipe(Effect.flip);
        expect(error).toMatchObject({ reason: "outcome-unknown" });
        expect(yield* drive.create("kiln/b", bytes("two")).pipe(Effect.flip)).toMatchObject({
          reason: "refused",
        });
        expect(keys()).toEqual(["kiln/a"]);
      }),
    );
  });

  it.effect("sends no credential to the service, not even inside a pack", () =>
    Effect.gen(function* () {
      const { service, drive, root, cwd, write, listPaths, stage, read } = yield* setup();
      const canary = (number: number) => `CANARY-${number}-`;
      const key = "-----BEGIN PRIVATE KEY-----\n";
      const hostile: ReadonlyArray<readonly [string, string | Buffer]> = [
        [".env", ""],
        ["apps/web/.env", ""],
        ["uppercase/.ENV", ""],
        ["apps/.Env.Production", ""],
        [".env.", ""],
        [".env ", ""],
        [".e\u200bnv", ""],
        ["conf\\.env", ""],
        ["notes:server.pem", ""],
        ["vendor/lib/.git", "gitdir: /home/someone/"],
        [".GIT/config", ""],
        ["deploy/Id_Rsa", ""],
        ["notes/meeting.txt", key],
        ["notes/long.txt", "x".repeat(100_000) + key],
        ["notes/account.json", '{"private_key":"-----BEGIN PRIVATE KEY-----\\n'],
        ["notes/putty.txt", "PuTTY-User-Key-File-3: "],
      ];
      for (const [number, [path, before]] of hostile.entries()) {
        yield* write(path, `${before}${canary(number)}`);
      }
      yield* write("notes/wide.txt", Buffer.from(`${key}${canary(90)}`, "utf16le"));
      yield* write("src/app.ts", "ORDINARY-SOURCE");
      yield* Effect.promise(async () => {
        await NodeFSP.symlink("../.env", NodePath.join(cwd, "notes/link.txt"));
        await NodeFSP.mkdir(NodePath.join(root, "outside"));
        await NodeFSP.writeFile(NodePath.join(root, "outside/token.txt"), canary(91));
        await NodeFSP.symlink(NodePath.join(root, "outside"), NodePath.join(cwd, "lib"));
      });
      // Git still lists a tracked file after its folder was swapped for a link.
      const listed = listPaths.pipe(Effect.map((paths) => [...paths, "lib/token.txt"]));

      const capture = yield* captureWorkspace({ cwd, listPaths: listed });
      expect(capture.files.map((file) => file.path)).toEqual([
        "lib",
        "notes/link.txt",
        "src/app.ts",
      ]);
      expect(capture.omitted.map((file) => file.path)).toEqual(
        [...hostile.map(([path]) => path), "notes/wide.txt"].toSorted(),
      );

      yield* publishRestorePoint({
        prefix: PREFIX,
        id: "one",
        device: "laptop",
        capturedAt: 0,
        capture,
      }).pipe(Effect.provideService(RoamingDrive, drive));
      const sent = [
        ...service.requests.map((request) => request.body),
        ...[...service.files.values()].map((file) => file.bytes),
      ].map((body) => Buffer.from(body).toString("latin1").replaceAll("\0", ""));
      expect(sent.filter((body) => body.includes("ORDINARY-SOURCE"))).not.toEqual([]);
      expect(sent.filter((body) => body.includes("CANARY-"))).toEqual([]);

      const staged = yield* stage("restored");
      expect(staged.files.map((file) => file.path)).toContain("src/app.ts");
      expect(staged.skippedLinks.toSorted()).toEqual(["lib", "notes/link.txt"]);
      expect(yield* read("notes/link.txt", staged.directory)).toBeNull();
    }),
  );

  it.effect("restores without writing to the drive or losing current work", () =>
    Effect.gen(function* () {
      const { service, root, cwd, write, read, listPaths, snapshot, stage } = yield* setup();
      yield* write("a.ts", "good");
      yield* snapshot("one");
      yield* write("a.ts", "uncommitted");
      yield* write("new.ts", "untracked");

      const recover = failUntil(service, /^GET .*\/source$/, "short-body");
      expect(yield* stage("broken").pipe(Effect.flip)).toMatchObject({ reason: "unavailable" });
      recover();
      const before = service.requests.length;
      const staged = yield* stage("restored");
      expect(service.requests.slice(before).filter(({ method }) => method !== "GET")).toEqual([]);
      expect(yield* read("a.ts")).toBe("uncommitted");

      const backup = yield* makeLocalDrive(NodePath.join(root, "backups"));
      const result = yield* applyStagedRestore({
        cwd,
        listPaths,
        staged,
        backup,
        backupId: "before-1",
        device: "laptop",
      });
      expect(result).toMatchObject({ written: ["a.ts"], leftAlone: ["new.ts"] });
      expect([yield* read("a.ts"), yield* read("new.ts")]).toEqual(["good", "untracked"]);
      const saved = yield* backup.list("before-restore/packs/");
      const contents = yield* Effect.forEach(saved, (object) => backup.read(object));
      expect(Buffer.concat(contents).toString()).toContain("uncommitted");
    }),
  );
});
