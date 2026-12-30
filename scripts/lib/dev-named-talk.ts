// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-date -- Dev-runner supervises the local LiveKit Named Talk worker process directly outside Effect Clock.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

const VALID_WORKER_KEY_PATTERN = /^[a-f0-9]{64}$/;
const MAX_UNIX_SOCKET_DIR_LENGTH = 56;
const INITIAL_RESTART_BACKOFF_MS = 2_000;
const MAX_RESTART_BACKOFF_MS = 15_000;
const HEALTHY_UPTIME_RESET_MS = 30_000;
const SHUTDOWN_KILL_TIMEOUT_MS = 1_500;

export type NamedDevTalkMode = "dev" | "dev:server" | "dev:web" | "dev:desktop";

export interface NamedDevTalkConfig {
  readonly socketDir: string;
  readonly workerKey: string;
  readonly speechMode: "gemini-live";
  readonly environmentId: string;
  readonly workerEntryPath: string;
  readonly workerCwd: string;
  readonly logFilePath: string;
  readonly serverEnvPatch: Readonly<Record<string, string>>;
  readonly workerEnv: NodeJS.ProcessEnv;
}

export interface ResolveNamedDevTalkConfigInput {
  readonly mode: NamedDevTalkMode;
  readonly baseDir: string;
  readonly explicitT3Home: boolean;
  readonly repoRoot: string;
  readonly env: NodeJS.ProcessEnv;
  readonly serverPort?: string | undefined;
  readonly homeDir?: string | undefined;
  readonly generateWorkerKey?: () => string;
}

function hasLiveKitCredentials(env: NodeJS.ProcessEnv, homeDir: string): boolean {
  if (env.LIVEKIT_URL?.trim() && env.LIVEKIT_API_KEY?.trim() && env.LIVEKIT_API_SECRET?.trim()) {
    return true;
  }
  const cliConfigPath =
    env.LIVEKIT_CLI_CONFIG_PATH?.trim() || NodePath.join(homeDir, ".livekit", "cli-config.yaml");
  return NodeFS.existsSync(cliConfigPath);
}

function readFirstEnvironmentId(paths: ReadonlyArray<string>): string | null {
  for (const filePath of paths) {
    try {
      const value = NodeFS.readFileSync(filePath, "utf8").trim();
      if (value.length > 0) return value;
    } catch {
      // Try next candidate path.
    }
  }
  return null;
}

function environmentIdCandidatePaths(
  mode: NamedDevTalkMode,
  baseDir: string,
  explicitT3Home: boolean,
): ReadonlyArray<string> {
  if (!explicitT3Home && mode === "dev:desktop") {
    return [
      NodePath.join(baseDir, "dev", "userdata", "environment-id"),
      NodePath.join(baseDir, "userdata", "environment-id"),
    ];
  }
  if (!explicitT3Home && mode === "dev") {
    return [
      NodePath.join(baseDir, "dev", "environment-id"),
      NodePath.join(baseDir, "dev", "userdata", "environment-id"),
      NodePath.join(baseDir, "userdata", "environment-id"),
    ];
  }
  return [
    NodePath.join(baseDir, "userdata", "environment-id"),
    NodePath.join(baseDir, "dev", "userdata", "environment-id"),
  ];
}

function resolveSocketDir(
  baseDir: string,
  explicitT3Home: boolean,
  env: NodeJS.ProcessEnv,
): string {
  const configured = env.T3_DEV_NAMED_TALK_SOCKET_DIR?.trim();
  if (configured && NodePath.isAbsolute(configured)) {
    return configured;
  }
  const preferred = !explicitT3Home
    ? NodePath.join(baseDir, "dev", "named-talk-sockets")
    : NodePath.join(baseDir, "named-talk-sockets");
  if (preferred.length <= MAX_UNIX_SOCKET_DIR_LENGTH) {
    return preferred;
  }
  const suffix = NodeCrypto.createHash("sha256").update(preferred).digest("hex").slice(0, 12);
  return NodePath.join(NodeOS.tmpdir(), `t3-nt-${suffix}`);
}

export function resolveNamedDevTalkConfig(
  input: ResolveNamedDevTalkConfigInput,
): NamedDevTalkConfig | null {
  if (input.mode === "dev:web") return null;
  if (input.env.T3_DEV_NAMED_TALK_AUTO?.trim() === "0") return null;

  const workerCwd = NodePath.join(input.repoRoot, "apps", "livekit-agent");
  const workerEntryPath = NodePath.join(workerCwd, "src", "cli.ts");
  if (!NodeFS.existsSync(workerEntryPath)) return null;

  const homeDir = input.homeDir ?? NodeOS.homedir();
  if (!hasLiveKitCredentials(input.env, homeDir)) return null;

  const environmentId =
    input.env.T3_DEV_NAMED_TALK_ENVIRONMENT_ID?.trim() ||
    readFirstEnvironmentId(
      environmentIdCandidatePaths(input.mode, input.baseDir, input.explicitT3Home),
    );
  if (!environmentId) return null;

  const configuredKey = input.env.T3_DEV_NAMED_TALK_WORKER_KEY?.trim() ?? "";
  const workerKey = VALID_WORKER_KEY_PATTERN.test(configuredKey)
    ? configuredKey
    : (input.generateWorkerKey ?? (() => NodeCrypto.randomBytes(32).toString("hex")))();

  const socketDir = resolveSocketDir(input.baseDir, input.explicitT3Home, input.env);
  const speechMode = "gemini-live" as const;
  const logDir = !input.explicitT3Home
    ? NodePath.join(input.baseDir, "dev", "logs")
    : NodePath.join(input.baseDir, "logs");
  const logFilePath = NodePath.join(logDir, "livekit-agent-dev.log");

  const serverEnvPatch: Record<string, string> = {
    T3_DEV_NAMED_TALK_SOCKET_DIR: socketDir,
    T3_DEV_NAMED_TALK_WORKER_KEY: workerKey,
    T3_DEV_NAMED_TALK_SPEECH_MODE: speechMode,
  };

  const workerEnv: NodeJS.ProcessEnv = {
    ...input.env,
    T3_SPEECH_PROVIDER: speechMode,
    SUPERBOT_ALLOW_METERED_SPEECH: "1",
    T3_DEV_NAMED_TALK_SOCKET_DIR: socketDir,
    T3_DEV_NAMED_TALK_WORKER_KEY: workerKey,
    T3_DEV_NAMED_TALK_ENVIRONMENT_ID: environmentId,
  };
  delete workerEnv.T3_AUTH_TOKEN;
  delete workerEnv.ELECTRON_RUN_AS_NODE;

  const trimmedPort = input.serverPort?.trim();
  if (trimmedPort && /^\d+$/.test(trimmedPort)) {
    workerEnv.T3_BASE_URL = `http://127.0.0.1:${trimmedPort}`;
  }

  return {
    socketDir,
    workerKey,
    speechMode,
    environmentId,
    workerEntryPath,
    workerCwd,
    logFilePath,
    serverEnvPatch,
    workerEnv,
  };
}

export interface SupervisedNamedTalkWorker {
  readonly stop: () => Promise<void>;
}

export interface SuperviseNamedTalkWorkerOptions {
  readonly onRestart?: (details: {
    readonly code: number | null;
    readonly signal: NodeJS.Signals | null;
    readonly delayMs: number;
  }) => void;
  readonly spawn?: typeof NodeChildProcess.spawn;
  readonly initialBackoffMs?: number;
  readonly maxBackoffMs?: number;
}

export function startSupervisedNamedTalkWorker(
  config: NamedDevTalkConfig,
  options?: SuperviseNamedTalkWorkerOptions,
): SupervisedNamedTalkWorker {
  NodeFS.mkdirSync(config.socketDir, { recursive: true, mode: 0o700 });
  NodeFS.chmodSync(config.socketDir, 0o700);
  NodeFS.mkdirSync(NodePath.dirname(config.logFilePath), { recursive: true });
  const logFd = NodeFS.openSync(config.logFilePath, "a");

  const spawnFn = options?.spawn ?? NodeChildProcess.spawn;
  const initialBackoffMs = options?.initialBackoffMs ?? INITIAL_RESTART_BACKOFF_MS;
  const maxBackoffMs = options?.maxBackoffMs ?? MAX_RESTART_BACKOFF_MS;

  let stopped = false;
  let backoffMs = initialBackoffMs;
  let currentChild: NodeChildProcess.ChildProcess | null = null;
  let restartTimer: ReturnType<typeof setTimeout> | null = null;

  const writeSupervisorLog = (message: string) => {
    try {
      NodeFS.writeSync(
        logFd,
        `${JSON.stringify({ ts: new Date().toISOString(), supervisor: message })}\n`,
      );
    } catch {
      // Ignore log write errors if fd closed during shutdown.
    }
  };

  const launch = () => {
    if (stopped) return;
    const startedAt = Date.now();
    writeSupervisorLog("starting t3-superbot-local worker");
    const child = spawnFn(process.execPath, [config.workerEntryPath, "serve"], {
      cwd: config.workerCwd,
      env: config.workerEnv,
      stdio: ["ignore", logFd, logFd],
    });
    currentChild = child;

    const scheduleRestart = (code: number | null, signal: NodeJS.Signals | null) => {
      if (currentChild === child) {
        currentChild = null;
      }
      if (stopped) return;
      const uptimeMs = Date.now() - startedAt;
      if (uptimeMs >= HEALTHY_UPTIME_RESET_MS) {
        backoffMs = initialBackoffMs;
      }
      const delayMs = backoffMs;
      backoffMs = Math.min(maxBackoffMs, backoffMs * 2);
      writeSupervisorLog(
        `worker exited (code=${String(code)}, signal=${String(signal)}); restarting in ${String(delayMs)}ms`,
      );
      options?.onRestart?.({ code, signal, delayMs });
      // oxlint-disable-next-line effecttsgo/global-timers -- Plain Node dev supervisor restart timer.
      restartTimer = setTimeout(() => {
        restartTimer = null;
        launch();
      }, delayMs);
    };

    child.once("exit", (code, signal) => scheduleRestart(code, signal));
    child.once("error", () => scheduleRestart(1, null));
  };

  launch();

  return {
    stop: async () => {
      if (stopped) return;
      stopped = true;
      if (restartTimer !== null) {
        clearTimeout(restartTimer);
        restartTimer = null;
      }
      const child = currentChild;
      currentChild = null;
      writeSupervisorLog("stopping t3-superbot-local worker");
      if (child && child.exitCode === null && child.signalCode === null) {
        await new Promise<void>((resolve) => {
          let settled = false;
          const finish = () => {
            if (settled) return;
            settled = true;
            clearTimeout(killTimer);
            resolve();
          };
          child.once("exit", finish);
          // oxlint-disable-next-line effecttsgo/global-timers -- Plain Node dev supervisor shutdown timeout.
          const killTimer = setTimeout(() => {
            try {
              child.kill("SIGKILL");
            } catch {
              // Process already exited.
            }
            finish();
          }, SHUTDOWN_KILL_TIMEOUT_MS);
          try {
            child.kill("SIGTERM");
          } catch {
            finish();
          }
        });
      }
      try {
        NodeFS.closeSync(logFd);
      } catch {
        // Ignore close errors.
      }
    },
  };
}
