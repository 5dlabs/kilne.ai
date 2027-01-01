// oxlint-disable effecttsgo/node-builtin-import -- Tests exercise temp filesystem layouts and fake child processes directly.
import * as NodeEvents from "node:events";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { assert, describe, it, vi } from "vite-plus/test";

import { resolveNamedDevTalkConfig, startSupervisedNamedTalkWorker } from "./dev-named-talk.ts";

function createFixture(options?: {
  readonly withLiveKitCliConfig?: boolean;
  readonly environmentIdPath?: string;
  readonly environmentId?: string;
}) {
  const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-nt-test-"));
  const repoRoot = NodePath.join(root, "repo");
  const homeDir = NodePath.join(root, "home");
  const baseDir = NodePath.join(homeDir, ".t3");
  NodeFS.mkdirSync(NodePath.join(repoRoot, "apps", "livekit-agent", "src"), { recursive: true });
  NodeFS.writeFileSync(
    NodePath.join(repoRoot, "apps", "livekit-agent", "src", "cli.ts"),
    "// stub\n",
  );
  if (options?.withLiveKitCliConfig !== false) {
    NodeFS.mkdirSync(NodePath.join(homeDir, ".livekit"), { recursive: true });
    NodeFS.writeFileSync(NodePath.join(homeDir, ".livekit", "cli-config.yaml"), "projects: []\n");
  }
  if (options?.environmentId !== undefined) {
    const envIdFile = NodePath.join(
      baseDir,
      options.environmentIdPath ?? NodePath.join("dev", "userdata", "environment-id"),
    );
    NodeFS.mkdirSync(NodePath.dirname(envIdFile), { recursive: true });
    NodeFS.writeFileSync(envIdFile, `${options.environmentId}\n`);
  }
  return {
    root,
    repoRoot,
    homeDir,
    baseDir,
    cleanup: () => NodeFS.rmSync(root, { recursive: true, force: true }),
  };
}

describe("dev-named-talk", () => {
  describe("resolveNamedDevTalkConfig", () => {
    it("wires matching server and worker env vars for dev:desktop and strips T3_AUTH_TOKEN", () => {
      const fixture = createFixture({ environmentId: "env-dev-desktop-1" });
      try {
        const fixedKey = "b".repeat(64);
        const config = resolveNamedDevTalkConfig({
          mode: "dev:desktop",
          baseDir: fixture.baseDir,
          explicitT3Home: false,
          repoRoot: fixture.repoRoot,
          homeDir: fixture.homeDir,
          serverPort: "13773",
          env: { T3_AUTH_TOKEN: "must-be-removed", ELECTRON_RUN_AS_NODE: "1" },
          generateWorkerKey: () => fixedKey,
        });

        assert.isNotNull(config);
        assert.equal(config.environmentId, "env-dev-desktop-1");
        assert.equal(config.workerKey, fixedKey);
        assert.equal(config.speechMode, "gemini-live");
        assert.equal(config.serverEnvPatch.T3_DEV_NAMED_TALK_WORKER_KEY, fixedKey);
        assert.equal(config.serverEnvPatch.T3_DEV_NAMED_TALK_SOCKET_DIR, config.socketDir);
        assert.equal(config.serverEnvPatch.T3_DEV_NAMED_TALK_SPEECH_MODE, "gemini-live");
        assert.equal(config.workerEnv.T3_SPEECH_PROVIDER, "gemini-live");
        assert.equal(config.workerEnv.SUPERBOT_ALLOW_METERED_SPEECH, "1");
        assert.equal(config.workerEnv.T3_DEV_NAMED_TALK_ENVIRONMENT_ID, "env-dev-desktop-1");
        assert.equal(config.workerEnv.T3_DEV_NAMED_TALK_WORKER_KEY, fixedKey);
        assert.equal(config.workerEnv.T3_BASE_URL, "http://127.0.0.1:13773");
        assert.equal(config.workerEnv.T3_AUTH_TOKEN, undefined);
        assert.equal(config.workerEnv.ELECTRON_RUN_AS_NODE, undefined);
      } finally {
        fixture.cleanup();
      }
    });

    it("returns null when opted out, in dev:web, missing LiveKit config, or missing environment-id", () => {
      const withEnvId = createFixture({ environmentId: "env-1" });
      const noLiveKit = createFixture({ withLiveKitCliConfig: false, environmentId: "env-1" });
      const noEnvId = createFixture();
      try {
        assert.isNull(
          resolveNamedDevTalkConfig({
            mode: "dev:web",
            baseDir: withEnvId.baseDir,
            explicitT3Home: false,
            repoRoot: withEnvId.repoRoot,
            homeDir: withEnvId.homeDir,
            env: {},
          }),
        );
        assert.isNull(
          resolveNamedDevTalkConfig({
            mode: "dev:desktop",
            baseDir: withEnvId.baseDir,
            explicitT3Home: false,
            repoRoot: withEnvId.repoRoot,
            homeDir: withEnvId.homeDir,
            env: { T3_DEV_NAMED_TALK_AUTO: "0" },
          }),
        );
        assert.isNull(
          resolveNamedDevTalkConfig({
            mode: "dev:desktop",
            baseDir: noLiveKit.baseDir,
            explicitT3Home: false,
            repoRoot: noLiveKit.repoRoot,
            homeDir: noLiveKit.homeDir,
            env: {},
          }),
        );
        assert.isNull(
          resolveNamedDevTalkConfig({
            mode: "dev:desktop",
            baseDir: noEnvId.baseDir,
            explicitT3Home: false,
            repoRoot: noEnvId.repoRoot,
            homeDir: noEnvId.homeDir,
            env: {},
          }),
        );
      } finally {
        withEnvId.cleanup();
        noLiveKit.cleanup();
        noEnvId.cleanup();
      }
    });
  });

  describe("startSupervisedNamedTalkWorker", () => {
    it("creates a 0700 socket directory, restarts after unexpected exit, and stops cleanly", async () => {
      const fixture = createFixture({ environmentId: "env-supervise" });
      vi.useFakeTimers();
      try {
        const config = resolveNamedDevTalkConfig({
          mode: "dev:desktop",
          baseDir: fixture.baseDir,
          explicitT3Home: false,
          repoRoot: fixture.repoRoot,
          homeDir: fixture.homeDir,
          env: {},
          generateWorkerKey: () => "c".repeat(64),
        });
        assert.isNotNull(config);

        const spawned: Array<{
          readonly emitter: NodeEvents.EventEmitter & {
            exitCode: number | null;
            signalCode: NodeJS.Signals | null;
            kill: ReturnType<typeof vi.fn>;
          };
        }> = [];
        const restarts: Array<{ code: number | null; delayMs: number }> = [];

        const spawnMock = vi.fn(() => {
          const emitter = Object.assign(new NodeEvents.EventEmitter(), {
            exitCode: null as number | null,
            signalCode: null as NodeJS.Signals | null,
            kill: vi.fn((signal?: NodeJS.Signals) => {
              emitter.signalCode = signal ?? "SIGTERM";
              emitter.emit("exit", null, emitter.signalCode);
              return true;
            }),
          });
          spawned.push({ emitter });
          return emitter as unknown as ReturnType<typeof import("node:child_process").spawn>;
        });

        const supervisor = startSupervisedNamedTalkWorker(config, {
          spawn: spawnMock as unknown as typeof import("node:child_process").spawn,
          initialBackoffMs: 1_000,
          maxBackoffMs: 4_000,
          onRestart: ({ code, delayMs }) => restarts.push({ code, delayMs }),
        });

        assert.equal(NodeFS.statSync(config.socketDir).mode & 0o777, 0o700);
        assert.equal(spawnMock.mock.calls.length, 1);

        // Simulate a worker crash (e.g., LiveKit ping timeout uncaught error).
        spawned[0]!.emitter.exitCode = 1;
        spawned[0]!.emitter.emit("exit", 1, null);
        assert.deepEqual(restarts, [{ code: 1, delayMs: 1_000 }]);

        await vi.advanceTimersByTimeAsync(1_000);
        assert.equal(spawnMock.mock.calls.length, 2);

        await supervisor.stop();
        assert.equal(spawned[1]!.emitter.kill.mock.calls.length, 1);

        // Ensure no further restarts happen after stop().
        await vi.advanceTimersByTimeAsync(10_000);
        assert.equal(spawnMock.mock.calls.length, 2);
      } finally {
        vi.useRealTimers();
        fixture.cleanup();
      }
    });
  });
});
