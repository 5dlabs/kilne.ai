import * as NodeCrypto from "node:crypto";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import { AgentServer, cli, initializeLogger, ServerOptions } from "@livekit/agents";
import { isNamedDevTalkEnv, loadWorkerRuntimeConfig } from "./config.ts";
import { geminiSpeechKey, googleSpeechCredentials } from "./googleSpeech.ts";
import { DiagnosticTrace } from "./diagnostics.ts";

const WORKER_ENTRY_PATH = NodeURL.fileURLToPath(new URL("./worker.ts", import.meta.url));
const CLI_ENTRY_PATH = NodeURL.fileURLToPath(import.meta.url);

export function validateWorkerStartup(env: NodeJS.ProcessEnv = process.env) {
  const config = loadWorkerRuntimeConfig(env);
  const namedDevTalk = isNamedDevTalkEnv(env);
  const cluster = Boolean(env.T3_CLUSTER_VOICE_HOST?.trim());
  if (
    cluster &&
    (!namedDevTalk ||
      !env.T3_CLUSTER_VOICE_THREAD_ID?.trim() ||
      config.agentName !== "kilne-cluster-" + env.T3_DEV_NAMED_TALK_ENVIRONMENT_ID?.trim())
  ) {
    throw new Error(
      "Cluster voice requires an environment-specific agent and a pinned Superbot thread.",
    );
  }
  if (config.speech.provider === "gemini-live" && (!namedDevTalk || cluster)) {
    geminiSpeechKey(env);
  }
  if (config.speech.provider === "google-split") {
    googleSpeechCredentials(env);
  }
  return {
    config,
    namedDevTalk,
    geminiKeySource:
      config.speech.provider === "gemini-live" && namedDevTalk && !cluster
        ? ("t3-settings-grant" as const)
        : ("env" as const),
  };
}

function ensureEnvForChildProcesses(config: ReturnType<typeof loadWorkerRuntimeConfig>): void {
  process.env.LIVEKIT_URL = config.livekit.wsUrl;
  process.env.LIVEKIT_API_KEY = config.livekit.apiKey;
  process.env.LIVEKIT_API_SECRET = config.livekit.apiSecret;
  process.env.LIVEKIT_AGENT_NAME = config.agentName;
}

async function runServeMode(): Promise<void> {
  const { config, namedDevTalk, geminiKeySource } = validateWorkerStartup(process.env);
  ensureEnvForChildProcesses(config);

  initializeLogger({
    pretty: false,
    level: process.env.LIVEKIT_LOG_LEVEL?.trim() || "info",
  });

  const diagnostics = new DiagnosticTrace({
    correlationId:
      process.env.SUPERBOT_CORRELATION_ID?.trim() ||
      `worker-${NodeCrypto.randomUUID().slice(0, 8)}`,
    writeToStdout: true,
  });

  diagnostics.record("worker_starting", {
    details: {
      agentName: config.agentName,
      livekitUrl: config.livekit.wsUrl,
      livekitProject: config.livekit.projectName,
      credentialSource: config.livekit.source,
      t3BaseUrl: config.t3.baseUrl,
      t3ClientMode: namedDevTalk ? "named-server-grant" : config.t3.clientMode,
      namedDevTalk,
      threadAuthorizationMode: namedDevTalk ? "server-session-grant" : "static-allowlist",
      authorizedThreadCount: config.t3.authorizedThreadIds.size,
      speechProvider: config.speech.provider,
      speechMetered: config.speech.provider !== "fixture",
      geminiKeySource,
    },
  });

  let shuttingDown = false;
  let activeServer: AgentServer | null = null;
  const handleSignal = (signal: string) => {
    shuttingDown = true;
    diagnostics.record("worker_closing", { details: { signal } });
    const closing = activeServer ? activeServer.close() : Promise.resolve();
    void closing.finally(() => {
      diagnostics.record("worker_closed", { details: { signal } });
      process.exit(0);
    });
  };
  process.once("SIGINT", () => handleSignal("SIGINT"));
  process.once("SIGTERM", () => handleSignal("SIGTERM"));

  let reconnectAttempt = 0;
  for (;;) {
    if (shuttingDown) return;
    const server = new AgentServer(
      new ServerOptions({
        agent: WORKER_ENTRY_PATH,
        agentName: config.agentName,
        wsURL: config.livekit.wsUrl,
        apiKey: config.livekit.apiKey,
        apiSecret: config.livekit.apiSecret,
        numIdleProcesses: 1,
        port: 0,
      }),
    );
    activeServer = server;

    (server.event as unknown as NodeJS.EventEmitter).on("worker_registered", (workerId: string) => {
      reconnectAttempt = 0;
      diagnostics.setContext({ workerId });
      diagnostics.record("worker_registered", {
        workerId,
        details: {
          agentName: config.agentName,
          livekitUrl: config.livekit.wsUrl,
          livekitProject: config.livekit.projectName,
          configuredSpeechProvider: config.speech.provider,
          geminiKeySource,
          mediaPlaybackActive: false,
        },
      });
    });

    try {
      await server.run();
      if (shuttingDown) return;
    } catch (error) {
      if (shuttingDown) return;
      reconnectAttempt += 1;
      const delayMs = Math.min(15_000, 3_000 * reconnectAttempt);
      diagnostics.record("worker_reconnecting", {
        details: {
          attempt: reconnectAttempt,
          delayMs,
          error: error instanceof Error ? error.message : String(error),
        },
      });
      try {
        await server.close();
      } catch {
        // Ignore close errors while recovering from a dropped LiveKit link.
      }
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
}

async function main(): Promise<void> {
  const mode = process.argv[2]?.trim();
  if (mode === "serve") {
    await runServeMode();
    return;
  }

  const { config } = validateWorkerStartup(process.env);
  ensureEnvForChildProcesses(config);

  cli.runApp(
    new ServerOptions({
      agent: WORKER_ENTRY_PATH,
      agentName: config.agentName,
      wsURL: config.livekit.wsUrl,
      apiKey: config.livekit.apiKey,
      apiSecret: config.livekit.apiSecret,
      numIdleProcesses: 1,
    }),
  );
}

const isMainModule =
  typeof process.argv[1] === "string" && NodePath.resolve(process.argv[1]) === CLI_ENTRY_PATH;

if (isMainModule) {
  void main().catch((error) => {
    process.stderr.write(
      `${JSON.stringify({
        stage: "error",
        error: error instanceof Error ? error.message : String(error),
      })}\n`,
    );
    process.exit(1);
  });
}
