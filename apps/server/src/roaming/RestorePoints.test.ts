// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { TestClock } from "effect/testing";

import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as VcsProcess from "../vcs/VcsProcess.ts";
import { makeLocalDrive } from "./LocalDrive.ts";
import {
  applyStagedRestore,
  type GoodPoint,
  pruneRestorePoints,
  publishRestorePoint,
  retainedPoints,
  stageRestorePoint,
} from "./RestorePoints.ts";
import { RoamingDrive } from "./RoamingDrive.ts";
import { makeFakeDrive, makeWorkspace, PREFIX } from "./RoamingDrive.testkit.ts";
import { previewRoaming } from "./previewRoaming.ts";
import { captureWorkspace, sha256 } from "./workspaceCapture.ts";

const DAY = 86_400_000;
const setup = Effect.fn("setup")(function* () {
  const fake = makeFakeDrive();
  return { fake, ...(yield* makeWorkspace(fake.drive)) };
});

const layerTest = VcsProcess.layer.pipe(
  Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
);

it.layer(layerTest)("RestorePoints", (it) => {
  describe("capture", () => {
    it.effect("holds uncommitted, untracked and deleted work from a Git checkout", () =>
      Effect.gen(function* () {
        const { cwd, write, read, fake, stage } = yield* setup();
        const git = yield* GitVcsDriver.makeVcsDriverShape();
        const run = (...args: ReadonlyArray<string>) =>
          git.execute({ operation: "RestorePoints.test.git", cwd, args });
        yield* run("init");
        yield* write(".gitignore", "dist/\n");
        yield* write("edited.ts", "committed");
        yield* write("removed.ts", "committed");
        yield* run("add", "-A");
        yield* run("-c", "user.name=T", "-c", "user.email=t@example.test", "commit", "-m", "first");
        yield* write("edited.ts", "uncommitted");
        yield* write("untracked.ts", "untracked");
        yield* write("dist/bundle.js", "built");
        yield* Effect.promise(() => NodeFSP.rm(NodePath.join(cwd, "removed.ts")));

        yield* write(".env", "CANARY=synthetic");
        yield* write("notes.txt", "-----BEGIN OPENSSH PRIVATE KEY-----");
        const preview = yield* previewRoaming(cwd);
        expect(preview).toEqual({
          files: [
            { path: ".gitignore", kind: "file", sizeBytes: 6 },
            { path: "edited.ts", kind: "file", sizeBytes: 11 },
            { path: "untracked.ts", kind: "file", sizeBytes: 9 },
          ],
          totalBytes: 26,
          omitted: [
            { path: ".env", reason: "credentials" },
            { path: "notes.txt", reason: "credentials" },
          ],
        });
        yield* write("nested/inside.ts", "data");
        const nested = yield* previewRoaming(NodePath.join(cwd, "nested"));
        expect(nested.files).toEqual([{ path: "inside.ts", kind: "file", sizeBytes: 4 }]);
        yield* Effect.promise(() => NodeFSP.rm(NodePath.join(cwd, "nested/inside.ts")));
        expect(yield* Effect.flip(previewRoaming(""))).toMatchObject({ reason: "invalid-root" });
        yield* write(".ssh/nested/config", "local only");
        expect(yield* previewRoaming(NodePath.join(cwd, ".ssh/nested"))).toEqual({
          files: [],
          totalBytes: 0,
          omitted: [{ path: ".", reason: "credentials" }],
        });
        const large = NodePath.join(cwd, "large.bin");
        yield* Effect.promise(async () => {
          await NodeFSP.writeFile(large, "");
          await NodeFSP.truncate(large, 64 * 1024 * 1024);
        });
        expect(yield* Effect.flip(previewRoaming(cwd))).toMatchObject({ reason: "too-large" });
        yield* Effect.promise(() => NodeFSP.rm(large));

        const listPaths = git.listWorkspaceFiles(cwd).pipe(Effect.map((listed) => listed.paths));
        const capture = yield* captureWorkspace({ cwd, listPaths });
        yield* publishRestorePoint({
          prefix: PREFIX,
          id: "one",
          device: "laptop",
          capturedAt: 0,
          capture,
        }).pipe(Effect.provideService(RoamingDrive, fake.drive));
        const staged = yield* stage("restored");
        expect(staged.files.map((file) => file.path)).toEqual([
          ".gitignore",
          "edited.ts",
          "untracked.ts",
        ]);
        expect(yield* read("edited.ts", staged.directory)).toBe("uncommitted");
      }),
    );

    it.effect("keeps source exactly and leaves local-only files behind", () =>
      Effect.gen(function* () {
        const { cwd, write, read, listPaths, snapshot, stage, root } = yield* setup();
        const binary = new Uint8Array([0, 255, 13, 10, 0]);
        yield* write("src/app.ts", "export const a = 1;\r\n");
        yield* write("scripts/run.sh", "#!/bin/sh\n", 0o755);
        yield* write("assets/logo.bin", binary);
        yield* write("empty.txt", "");
        yield* write(".env.example", "KEY=\n");
        yield* write(".env", "KEY=synthetic\n");
        yield* write("config/deploy.key", "synthetic");
        yield* write("notes/pasted.txt", "-----BEGIN OPENSSH PRIVATE KEY-----\nsynthetic\n");
        yield* write(".git/config", "[core]\n");
        yield* write("web/node_modules/x/index.js", "x");
        yield* write("odd\\name.ts", "not portable");
        yield* Effect.promise(() => NodeFSP.symlink("src/app.ts", NodePath.join(cwd, "entry.ts")));
        yield* Effect.promise(() => NodeFSP.symlink("/etc/hosts", NodePath.join(cwd, "outside")));

        const capture = yield* captureWorkspace({ cwd, listPaths });
        expect(
          Object.fromEntries(capture.omitted.map((entry) => [entry.path, entry.reason])),
        ).toEqual({
          ".env": "credentials",
          "config/deploy.key": "credentials",
          "notes/pasted.txt": "credentials",
          ".git/config": "vcs-metadata",
          "web/node_modules/x/index.js": "dependencies",
          "odd\\name.ts": "unsupported-name",
        });

        yield* snapshot("one");
        const staged = yield* stage("restored");
        expect(yield* read("src/app.ts", staged.directory)).toBe("export const a = 1;\r\n");
        expect(yield* read("empty.txt", staged.directory)).toBe("");
        const logo = yield* Effect.promise(() =>
          NodeFSP.readFile(NodePath.join(staged.directory, "assets/logo.bin")),
        );
        expect(new Uint8Array(logo)).toEqual(binary);
        const script = yield* Effect.promise(() =>
          NodeFSP.stat(NodePath.join(staged.directory, "scripts/run.sh")),
        );
        expect(script.mode & 0o111).not.toBe(0);
        expect(
          yield* Effect.promise(() => NodeFSP.readlink(NodePath.join(root, "restored/entry.ts"))),
        ).toBe("src/app.ts");
        expect(staged.skippedLinks).toEqual(["outside"]);
        expect(yield* read(".env", staged.directory)).toBeNull();
      }),
    );

    it.effect("never mixes two versions when files change during the scan", () =>
      Effect.gen(function* () {
        const { cwd, write, listPaths } = yield* setup();
        yield* write("a.ts", "v1");
        yield* write("b.ts", "v1");
        let scans = 0;
        // The second listing closes the first round, after every file was read.
        const editing = Effect.suspend(() =>
          ++scans === 2
            ? write("a.ts", "v2").pipe(
                Effect.andThen(write("b.ts", "v2")),
                Effect.andThen(listPaths),
              )
            : listPaths,
        );
        const capture = yield* captureWorkspace({ cwd, listPaths: editing });
        expect(capture.files.map((file) => Buffer.from(file.bytes).toString())).toEqual([
          "v2",
          "v2",
        ]);
        expect(scans).toBe(4);
      }),
    );

    it.effect("fails instead of guessing when the workspace never settles", () =>
      Effect.gen(function* () {
        const { cwd, write, listPaths, fake } = yield* setup();
        yield* write("a.ts", "0");
        let scans = 0;
        const churning = Effect.suspend(() => write("a.ts", `edit ${++scans}`)).pipe(
          Effect.andThen(listPaths),
        );
        const error = yield* captureWorkspace({ cwd, listPaths: churning }).pipe(Effect.flip);
        expect(error).toMatchObject({ reason: "still-changing", paths: ["a.ts"] });
        expect(fake.calls).toEqual([]);
      }),
    );
  });

  describe("promotion", () => {
    it.effect("does not treat a completed upload as a good restore point", () =>
      Effect.gen(function* () {
        const { write, read, fake, snapshot, stage } = yield* setup();
        yield* write("a.ts", "good");
        yield* snapshot("one");
        yield* write("a.ts", "newer");
        fake.setIntercept((operation) => (operation === "replace" ? "unavailable" : undefined));
        const capture = yield* snapshot("two").pipe(Effect.flip);
        expect(capture).toMatchObject({ reason: "unavailable" });
        expect(fake.objects.has(`${PREFIX}/points/two.json`)).toBe(true);

        fake.setIntercept(() => undefined);
        const staged = yield* stage("restored");
        expect(staged.point.id).toBe("one");
        expect(yield* read("a.ts", staged.directory)).toBe("good");
      }),
    );

    it.effect("rejects an upload whose stored bytes differ", () =>
      Effect.gen(function* () {
        const { write, fake, snapshot, stage } = yield* setup();
        yield* write("a.ts", "good");
        fake.setIntercept((operation, key) =>
          operation === "read" && key.includes("/packs/")
            ? Effect.sync(() => fake.damage(key))
            : undefined,
        );
        expect(yield* snapshot("one").pipe(Effect.flip)).toMatchObject({ reason: "corrupt" });
        fake.setIntercept(() => undefined);
        expect(yield* stage("restored").pipe(Effect.flip)).toMatchObject({
          reason: "none-available",
        });
      }),
    );

    it.effect.each([
      { name: "the index reply is lost", at: "create", step: "/index.json", fault: "lost-after" },
      { name: "the pack upload fails", at: "create", step: "/packs/", fault: "lost-before" },
      { name: "the pack reply is lost", at: "create", step: "/packs/", fault: "lost-after" },
      { name: "the manifest reply is lost", at: "create", step: "/points/", fault: "lost-after" },
      { name: "the promotion is lost", at: "replace", step: "/index.json", fault: "lost-before" },
      { name: "its reply is lost", at: "replace", step: "/index.json", fault: "lost-after" },
    ] as const)("recovers when $name", ({ at, step, fault }) =>
      Effect.gen(function* () {
        const { write, fake, snapshot, stage } = yield* setup();
        yield* write("a.ts", "good");
        let faults = 0;
        fake.setIntercept((operation, key) =>
          operation === at && key.includes(step) && faults++ === 0 ? fault : undefined,
        );
        yield* snapshot("one").pipe(Effect.catchTags({ RoamingDriveError: () => snapshot("one") }));
        expect(faults).toBeGreaterThan(0);
        expect((yield* stage("restored")).point.id).toBe("one");
        const packs = [...fake.objects.keys()].filter((key) => key.includes("/packs/"));
        expect(packs).toHaveLength(1);
      }),
    );

    it.effect("finishes while the listing lags behind its own uploads", () =>
      Effect.gen(function* () {
        const { write, fake, snapshot, stage } = yield* setup();
        yield* write("a.ts", "good");
        fake.setIntercept((operation) =>
          operation === "create"
            ? Effect.sync(() => fake.setListing({ complete: false, hidden: () => true }))
            : undefined,
        );
        expect((yield* snapshot("one")).id).toBe("one");
        fake.setListing({ complete: true, hidden: () => false });
        expect((yield* stage("restored")).point.id).toBe("one");
      }),
    );

    it.effect.each([
      { name: "the drive admits its listing is behind", complete: false },
      { name: "a complete listing leaves it out", complete: true },
    ])("uploads and deletes nothing around an unlisted index when $name", ({ complete }) =>
      Effect.gen(function* () {
        const { write, fake, snapshot } = yield* setup();
        yield* write("a.ts", "good");
        yield* snapshot("one");
        yield* write("a.ts", "newer");
        yield* TestClock.adjust("40 days");
        const before = [...fake.objects.values()];
        fake.setListing({ complete, hidden: (key) => key.endsWith("index.json") });
        expect(yield* snapshot("two").pipe(Effect.flip)).toMatchObject({ reason: "not-listed" });
        yield* pruneRestorePoints(PREFIX).pipe(
          Effect.provideService(RoamingDrive, fake.drive),
          Effect.exit,
        );
        expect([...fake.objects.values()]).toEqual(before);
      }),
    );

    it.effect("reads the index again when another device saves it in between", () =>
      Effect.gen(function* () {
        const { write, fake, snapshot } = yield* setup();
        yield* write("a.ts", "good");
        yield* snapshot("one");
        let raced = false;
        fake.setIntercept((operation, key) => {
          if (operation !== "read" || !key.endsWith("index.json") || raced) return undefined;
          raced = true;
          return snapshot("other", { device: "desktop" }).pipe(Effect.orDie);
        });
        expect((yield* snapshot("two")).parent).toBe("other");
      }),
    );

    it.effect("keeps both points when two devices promote at once", () =>
      Effect.gen(function* () {
        const { write, fake, snapshot, stage, read } = yield* setup();
        yield* write("a.ts", "base");
        yield* snapshot("base");
        yield* write("a.ts", "desktop");
        let raced = false;
        fake.setIntercept((operation) => {
          if (operation !== "replace" || raced) return undefined;
          raced = true;
          return write("a.ts", "laptop").pipe(
            Effect.andThen(snapshot("laptop-1", { device: "laptop" })),
            Effect.orDie,
          );
        });
        const desktop = yield* snapshot("desktop-1", { device: "desktop" });
        expect(desktop.parent).toBe("base");
        expect(yield* read("a.ts", (yield* stage("l", "laptop-1")).directory)).toBe("laptop");
        expect(yield* read("a.ts", (yield* stage("d", "desktop-1")).directory)).toBe("desktop");
      }),
    );

    it.effect("uploads only changed files and repacks what a deep check finds damaged", () =>
      Effect.gen(function* () {
        const { write, read, fake, snapshot, stage } = yield* setup();
        yield* write("a.ts", "a".repeat(1_000));
        yield* write("b.ts", "b");
        yield* snapshot("one");
        yield* write("b.ts", "b2");
        yield* snapshot("two");
        expect(fake.objects.get(`${PREFIX}/packs/two-0`)?.size).toBe(2);

        fake.damage(`${PREFIX}/packs/one-0`);
        yield* snapshot("three", { deep: true });
        const staged = yield* stage("restored");
        expect(staged.point.id).toBe("three");
        expect(yield* read("a.ts", staged.directory)).toBe("a".repeat(1_000));
      }),
    );
  });

  describe("restore", () => {
    it.effect.each([
      { name: "the listing is behind", stored: true, complete: false, reason: "not-listed" },
      { name: "a listing omits the index", stored: true, complete: true, reason: "index-missing" },
      { name: "nothing was stored", stored: false, complete: true, reason: "none-available" },
    ])("says $reason when $name", ({ stored, complete, reason }) =>
      Effect.gen(function* () {
        const { write, fake, snapshot, stage, read, root } = yield* setup();
        yield* write("a.ts", "good");
        if (stored) yield* snapshot("one");
        fake.setListing({ complete, hidden: (key) => key.endsWith("index.json") });
        expect(yield* stage("early").pipe(Effect.flip)).toMatchObject({ reason });
        expect(yield* read("early/a.ts", root)).toBeNull();
        fake.setListing({ complete: true, hidden: () => false });
        if (stored) expect((yield* stage("restored")).point.id).toBe("one");
      }),
    );

    it.effect("falls back past a damaged point but not past a lost connection", () =>
      Effect.gen(function* () {
        const { write, read, fake, snapshot, stage } = yield* setup();
        yield* write("a.ts", "older");
        yield* snapshot("one");
        yield* write("a.ts", "newer");
        yield* snapshot("two");

        fake.setIntercept((operation, key) =>
          operation === "read" && key.endsWith("two-0") ? "unavailable" : undefined,
        );
        expect(yield* stage("offline").pipe(Effect.flip)).toMatchObject({ reason: "unavailable" });

        fake.setIntercept(() => undefined);
        fake.damage(`${PREFIX}/packs/two-0`);
        const staged = yield* stage("restored");
        expect(staged.point.id).toBe("one");
        expect(staged.rejected.map((point) => point.id)).toEqual(["two"]);
        expect(yield* read("a.ts", staged.directory)).toBe("older");
      }),
    );

    it.effect("refuses an existing directory and paths outside the project", () =>
      Effect.gen(function* () {
        const { cwd, root, fake, stage, write, snapshot, read } = yield* setup();
        yield* write("a.ts", "good");
        yield* snapshot("one");
        expect(yield* stage("work").pipe(Effect.flip)).toMatchObject({
          reason: "destination-in-use",
        });
        expect(yield* read("a.ts", cwd)).toBe("good");

        const bytes = new Uint8Array([1]);
        const file = { kind: "file", bytes, sha256: sha256(bytes), executable: false } as const;
        yield* publishRestorePoint({
          prefix: PREFIX,
          id: "hostile",
          device: "other",
          capturedAt: 0,
          capture: {
            files: [
              { ...file, path: "../escaped.ts" },
              { ...file, path: ".git/hooks/post-checkout" },
            ],
            omitted: [],
          },
        }).pipe(Effect.provideService(RoamingDrive, fake.drive));
        expect(yield* stage("hostile", "hostile").pipe(Effect.flip)).toMatchObject({
          reason: "unsafe-path",
          paths: ["../escaped.ts", ".git/hooks/post-checkout"],
        });
        expect((yield* stage("fallback")).point.id).toBe("one");
        expect(yield* read("escaped.ts", root)).toBeNull();
      }),
    );

    it.effect("backs up current work before replacing it and leaves unknown files alone", () =>
      Effect.gen(function* () {
        const { cwd, root, write, read, listPaths, snapshot, stage } = yield* setup();
        yield* write("a.ts", "good");
        yield* write("gone.ts", "still wanted");
        yield* snapshot("one");
        const staged = yield* stage("restored");
        yield* write("a.ts", "uncommitted work");
        yield* write("new.ts", "untracked work");
        yield* Effect.promise(() => NodeFSP.rm(NodePath.join(cwd, "gone.ts")));

        const backup = yield* makeLocalDrive(NodePath.join(root, "backups"));
        const result = yield* applyStagedRestore({
          cwd,
          listPaths,
          staged,
          backup,
          backupId: "before-1",
          device: "laptop",
        });
        expect(result.written.toSorted()).toEqual(["a.ts", "gone.ts"]);
        expect(result.leftAlone).toEqual(["new.ts"]);
        expect(yield* read("a.ts")).toBe("good");
        expect(yield* read("new.ts")).toBe("untracked work");

        const undone = yield* stageRestorePoint({
          prefix: "before-restore",
          directory: NodePath.join(root, "undo"),
        }).pipe(Effect.provideService(RoamingDrive, backup));
        expect(yield* read("a.ts", undone.directory)).toBe("uncommitted work");
        expect(yield* read("new.ts", undone.directory)).toBe("untracked work");
      }),
    );

    it.effect("changes nothing when the backup fails or would miss a file", () =>
      Effect.gen(function* () {
        const { cwd, root, write, read, listPaths, snapshot, stage } = yield* setup();
        yield* write("a.ts", "good");
        yield* write("b.ts", "good");
        yield* snapshot("one");
        const staged = yield* stage("restored");
        yield* write("a.ts", "current a");
        yield* write("b.ts", "current b");
        const broken = makeFakeDrive();
        broken.setIntercept((operation) => (operation === "create" ? "unavailable" : undefined));
        const request = { cwd, staged, backupId: "before-1", device: "laptop" };
        expect(
          yield* applyStagedRestore({ ...request, listPaths, backup: broken.drive }).pipe(
            Effect.flip,
          ),
        ).toMatchObject({ reason: "unavailable" });

        // b.ts is now ignored by the project, so no snapshot would hold its contents.
        const ignoring = listPaths.pipe(
          Effect.map((paths) => paths.filter((path) => path !== "b.ts")),
        );
        const backup = yield* makeLocalDrive(NodePath.join(root, "backups"));
        expect(
          yield* applyStagedRestore({ ...request, listPaths: ignoring, backup }).pipe(Effect.flip),
        ).toMatchObject({ reason: "unprotected", paths: ["b.ts"] });
        expect([yield* read("a.ts"), yield* read("b.ts")]).toEqual(["current a", "current b"]);
      }),
    );

    it.effect("puts replaced files back when a later write fails", () =>
      Effect.gen(function* () {
        const { cwd, root, write, read, listPaths, snapshot, stage } = yield* setup();
        yield* write("a.ts", "good");
        yield* write("z.ts", "good");
        yield* snapshot("one");
        const staged = yield* stage("restored");
        yield* write("a.ts", "current a");
        yield* write("z.ts", "current z");
        // A modified staged copy is only noticed when its turn comes, after a.ts was replaced.
        yield* Effect.promise(() =>
          NodeFSP.writeFile(NodePath.join(staged.directory, "z.ts"), "tampered"),
        );
        const backup = yield* makeLocalDrive(NodePath.join(root, "backups"));
        const error = yield* applyStagedRestore({
          cwd,
          listPaths,
          staged,
          backup,
          backupId: "before-1",
          device: "laptop",
        }).pipe(Effect.flip);
        expect(error).toMatchObject({ reason: "corrupt", paths: ["z.ts"] });
        expect([yield* read("a.ts"), yield* read("z.ts")]).toEqual(["current a", "current z"]);
      }),
    );

    it.effect("does not write through a linked directory", () =>
      Effect.gen(function* () {
        const { cwd, root, write, read, listPaths, snapshot, stage } = yield* setup();
        yield* write("lib/a.ts", "good");
        yield* snapshot("one");
        const staged = yield* stage("restored");
        yield* Effect.promise(async () => {
          await NodeFSP.rm(NodePath.join(cwd, "lib"), { recursive: true });
          await NodeFSP.mkdir(NodePath.join(root, "elsewhere"));
          await NodeFSP.symlink(NodePath.join(root, "elsewhere"), NodePath.join(cwd, "lib"));
        });
        const backup = yield* makeLocalDrive(NodePath.join(root, "backups"));
        const error = yield* applyStagedRestore({
          cwd,
          listPaths,
          staged,
          backup,
          backupId: "before-1",
          device: "laptop",
        }).pipe(Effect.flip);
        expect(error).toMatchObject({ reason: "unprotected", paths: ["lib/a.ts"] });
        expect(yield* read("elsewhere/a.ts", root)).toBeNull();
      }),
    );
  });

  describe("retention", () => {
    it("keeps recent, daily, weekly, pinned and each device's newest points", () => {
      const now = 100 * DAY;
      const point = (id: string, age: number, extra: Partial<GoodPoint> = {}): GoodPoint => ({
        id,
        manifestId: "",
        manifestSha256: "",
        capturedAt: now - age * DAY,
        device: "laptop",
        parent: null,
        pinned: false,
        ...extra,
      });
      const kept = retainedPoints(
        [
          point("ancient", 80),
          point("ancient-pinned", 80, { pinned: true }),
          point("other-device", 70, { device: "desktop" }),
          point("week-older", 29.5),
          point("week-newer", 29),
          point("day-older", 3.5),
          point("day-newer", 3.1),
          point("today-1", 0.5),
          point("today-2", 0.4),
          point("today-3", 0.1),
        ],
        now,
      );
      expect(kept.map(({ id }) => id)).toEqual([
        "ancient-pinned",
        "other-device",
        "week-newer",
        "day-newer",
        "today-1",
        "today-2",
        "today-3",
      ]);
    });

    it.effect("prunes old data without breaking the points it keeps", () =>
      Effect.gen(function* () {
        const { write, read, fake, snapshot, stage } = yield* setup();
        yield* write("shared.ts", "shared");
        for (const [position, age] of [90, 80, 70, 0].entries()) {
          yield* write("a.ts", `version ${position}`);
          yield* snapshot(`p${position}`, { at: -age * DAY });
        }
        for (const object of fake.objects.values()) {
          fake.objects.set(object.key, { ...object, createdAt: -90 * DAY });
        }
        const result = yield* pruneRestorePoints(PREFIX).pipe(
          Effect.provideService(RoamingDrive, fake.drive),
        );
        expect(result.dropped).toEqual(["p0", "p1"]);
        // p0's pack still holds shared.ts for the points that stay.
        expect(fake.objects.has(`${PREFIX}/packs/p0-0`)).toBe(true);
        expect(fake.objects.has(`${PREFIX}/packs/p1-0`)).toBe(false);
        const staged = yield* stage("restored");
        expect(yield* read("shared.ts", staged.directory)).toBe("shared");
        expect(yield* read("a.ts", staged.directory)).toBe("version 3");
      }),
    );

    it.effect("refuses promotion while a prune has claimed data but has not deleted it", () =>
      Effect.gen(function* () {
        const { write, fake, snapshot, stage } = yield* setup();
        yield* write("a.ts", "one");
        yield* snapshot("one");
        yield* write("a.ts", "two");
        let started = false;
        fake.setIntercept((operation, key) => {
          if (operation === "remove") return "unavailable";
          if (operation !== "replace" || !key.endsWith("index.json") || started) return undefined;
          started = true;
          for (const object of fake.objects.values()) {
            fake.objects.set(object.key, { ...object, createdAt: -2 * DAY });
          }
          return pruneRestorePoints(PREFIX).pipe(
            Effect.provideService(RoamingDrive, fake.drive),
            Effect.flip,
            Effect.tap((error) => Effect.sync(() => expect(error.reason).toBe("unavailable"))),
            Effect.asVoid,
            Effect.orDie,
          );
        });
        expect(yield* snapshot("two").pipe(Effect.flip)).toMatchObject({ reason: "contended" });
        expect((yield* stage("restored")).point.id).toBe("one");
        fake.setIntercept(() => undefined);
        const prune = pruneRestorePoints(PREFIX).pipe(
          Effect.provideService(RoamingDrive, fake.drive),
        );
        expect((yield* prune).deleted).toBe(2);
        expect((yield* snapshot("three")).id).toBe("three");
      }),
    );

    it.effect.each([
      { op: "replace", n: 1, fault: "lost-after" },
      { op: "remove", n: 1, fault: "lost-before" },
      { op: "remove", n: 1, fault: "lost-after" },
      { op: "remove", n: 2, fault: "unavailable" },
      { op: "replace", n: 2, fault: "lost-before" },
      { op: "replace", n: 2, fault: "lost-after" },
    ] as const)("recovers after $op $n ($fault) from persisted objects alone", ({ op, n, fault }) =>
      Effect.gen(function* () {
        const { write, fake, snapshot } = yield* setup();
        yield* write("a.ts", "keep");
        yield* snapshot("one");
        for (const key of ["packs/old-0", "points/old.json", "unrelated.txt"]) {
          yield* fake.drive.create(PREFIX + "/" + key, Buffer.from("old"));
        }
        yield* TestClock.adjust("2 days");
        let calls = 0;
        fake.setIntercept((operation) => (operation === op && ++calls === n ? fault : undefined));
        yield* pruneRestorePoints(PREFIX).pipe(
          Effect.provideService(RoamingDrive, fake.drive),
          Effect.flip,
        );
        const restarted = makeFakeDrive();
        for (const [key, value] of fake.objects) restarted.objects.set(key, structuredClone(value));
        const retry = pruneRestorePoints(PREFIX).pipe(
          Effect.provideService(RoamingDrive, restarted.drive),
        );
        yield* retry;
        expect((yield* retry).deleted).toBe(0);
        expect(restarted.objects.has(PREFIX + "/packs/old-0")).toBe(false);
        expect(restarted.objects.has(PREFIX + "/points/old.json")).toBe(false);
        expect(restarted.objects.has(PREFIX + "/unrelated.txt")).toBe(true);
        const restored = yield* makeWorkspace(restarted.drive);
        expect(yield* restored.read("a.ts", (yield* restored.stage("restored")).directory)).toBe(
          "keep",
        );
      }),
    );

    it.effect("preserves replacement bytes and a concurrent promotion on cleanup retry", () =>
      Effect.gen(function* () {
        const { fake, snapshot, write, stage } = yield* setup();
        yield* write("a.ts", "keep");
        yield* snapshot("one");
        const key = PREFIX + "/packs/old-0";
        const old = yield* fake.drive.create(key, Buffer.from("old"));
        yield* TestClock.adjust("2 days");
        fake.setIntercept((op) => (op === "remove" ? "lost-before" : undefined));
        const prune = pruneRestorePoints(PREFIX).pipe(
          Effect.provideService(RoamingDrive, fake.drive),
        );
        yield* prune.pipe(Effect.flip);
        fake.setIntercept(() => undefined);
        yield* fake.drive.replace(old, Buffer.from("replacement"));
        yield* snapshot("two");
        expect((yield* prune).deleted).toBe(0);
        expect(Buffer.from(fake.objects.get(key)!.bytes).toString()).toBe("replacement");
        expect((yield* stage("restored")).point.id).toBe("two");
      }),
    );

    it.effect("a late collector cannot release a newer deletion batch", () =>
      Effect.gen(function* () {
        const { fake, snapshot, write, stage } = yield* setup();
        yield* write("a.ts", "keep");
        yield* snapshot("one");
        const first = PREFIX + "/packs/old-0";
        const second = PREFIX + "/packs/new-0";
        yield* fake.drive.create(first, Buffer.from("old"));
        yield* TestClock.adjust("2 days");
        const prune = pruneRestorePoints(PREFIX).pipe(
          Effect.provideService(RoamingDrive, fake.drive),
        );
        let raced = false;
        fake.setIntercept((op, key) => {
          if (op !== "remove" || key !== first || raced) return undefined;
          raced = true;
          return Effect.gen(function* () {
            yield* prune;
            yield* fake.drive.create(second, Buffer.from("new"));
            yield* TestClock.adjust("2 days");
            fake.setIntercept((op) => (op === "remove" ? "unavailable" : undefined));
            yield* prune.pipe(Effect.flip);
          }).pipe(Effect.orDie);
        });
        yield* prune;
        const index = fake.objects.get(PREFIX + "/index.json")!;
        expect(JSON.parse(Buffer.from(index.bytes).toString()).collecting).toEqual([second]);
        fake.setIntercept(() => undefined);
        expect((yield* prune).deleted).toBe(1);
        expect((yield* stage("retained")).point.id).toBe("one");
      }),
    );

    it.effect("allows restore but refuses deletion with legacy key-only claims", () =>
      Effect.gen(function* () {
        const { fake, snapshot, write, stage } = yield* setup();
        yield* write("a.ts", "keep");
        yield* snapshot("one");
        const index = fake.objects.get(PREFIX + "/index.json")!;
        const data = JSON.parse(Buffer.from(index.bytes).toString());
        data.collecting = [PREFIX + "/packs/old-0"];
        yield* fake.drive.replace(index, Buffer.from(JSON.stringify(data)));
        expect(
          yield* pruneRestorePoints(PREFIX).pipe(
            Effect.provideService(RoamingDrive, fake.drive),
            Effect.flip,
          ),
        ).toMatchObject({ reason: "corrupt" });
        expect(fake.calls.some((call) => call.operation === "remove")).toBe(false);
        expect((yield* stage("retained")).point.id).toBe("one");
      }),
    );

    it.effect("refuses a claim on a retained pack even if the index names its exact revision", () =>
      Effect.gen(function* () {
        const { fake, snapshot, write } = yield* setup();
        yield* write("a.ts", "keep");
        yield* snapshot("one");
        const pack = fake.objects.get(PREFIX + "/packs/one-0")!;
        const index = fake.objects.get(PREFIX + "/index.json")!;
        const data = JSON.parse(Buffer.from(index.bytes).toString());
        data.collecting = [pack.key];
        data.cleanup = { generation: "stale", targets: [pack] };
        yield* fake.drive.replace(index, Buffer.from(JSON.stringify(data)));
        expect(
          yield* pruneRestorePoints(PREFIX).pipe(
            Effect.provideService(RoamingDrive, fake.drive),
            Effect.flip,
          ),
        ).toMatchObject({ reason: "corrupt" });
        expect(fake.calls.some((call) => call.operation === "remove")).toBe(false);
      }),
    );

    it.effect.each([
      { name: "data", content: "two" },
      // Unchanged source reuses every pack, so only the new manifest can disappear.
      { name: "manifest", content: "one" },
    ])("never promotes a point whose $name a concurrent prune removed", ({ content }) =>
      Effect.gen(function* () {
        const { write, fake, snapshot, stage } = yield* setup();
        yield* write("a.ts", "one");
        yield* snapshot("one");
        yield* write("a.ts", content);
        let pruned = false;
        fake.setIntercept((operation, key) => {
          if (operation !== "replace" || !key.endsWith("index.json") || pruned) return undefined;
          pruned = true;
          // Everything unlisted is old enough to collect, including this upload.
          for (const object of fake.objects.values()) {
            fake.objects.set(object.key, { ...object, createdAt: -2 * DAY });
          }
          return pruneRestorePoints(PREFIX).pipe(
            Effect.provideService(RoamingDrive, fake.drive),
            Effect.asVoid,
            Effect.orDie,
          );
        });
        expect(yield* snapshot("two").pipe(Effect.flip)).toMatchObject({ reason: "corrupt" });
        expect((yield* stage("restored")).point.id).toBe("one");
      }),
    );
  });
});
