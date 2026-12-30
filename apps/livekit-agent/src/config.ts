import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import YAML from "yaml";
import { registerRedactedSecret } from "./diagnostics.ts";

export const DEFAULT_AGENT_NAME = "t3-superbot-local";
export const DEFAULT_T3_BASE_URL = "http://127.0.0.1:13773";
export const DEFAULT_LIVEKIT_PROJECT = "cto";

export type SpeechProviderKind = "fixture" | "google-split" | "gemini-live";

export interface LiveKitCredentials {
  readonly wsUrl: string;
  readonly apiKey: string;
  readonly apiSecret: string;
  readonly projectName: string;
  readonly source: "env" | "livekit-cli-config";
}

export interface SpeechProviderConfig {
  readonly provider: SpeechProviderKind;
  readonly allowMeteredSpeech: boolean;
  readonly fixtureFrameIntervalMs: number;
}

export interface T3AdapterConfig {
  readonly baseUrl: string;
  readonly authToken: string;
  readonly authorizedThreadIds: ReadonlySet<string>;
  readonly clientMode: "native" | "fixture";
}

export interface WorkerRuntimeConfig {
  readonly agentName: string;
  readonly livekit: LiveKitCredentials;
  readonly t3: T3AdapterConfig;
  readonly speech: SpeechProviderConfig;
  readonly defaultThreadId?: string | undefined;
}

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

export function assertLoopbackT3BaseUrl(rawUrl: string): string {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error(`Invalid T3 base URL: "${rawUrl}"`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`T3 base URL must use http:// or https://, received "${parsed.protocol}"`);
  }
  const hostname = parsed.hostname.toLowerCase();
  if (!LOOPBACK_HOSTS.has(hostname)) {
    throw new Error(
      `Refusing non-loopback T3 endpoint "${hostname}". T3 must remain local on loopback (127.0.0.1 / localhost / ::1).`,
    );
  }
  return parsed.origin;
}

export function parseAuthorizedThreadIds(raw: string | undefined): ReadonlySet<string> {
  if (!raw) return new Set();
  const ids = raw
    .split(/[\s,]+/)
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
  return new Set(ids);
}

export function assertAuthorizedThreadId(
  threadId: string | undefined,
  authorizedThreadIds: ReadonlySet<string>,
): string {
  const trimmed = threadId?.trim();
  if (!trimmed) {
    throw new Error("Missing target T3 threadId.");
  }
  if (authorizedThreadIds.size === 0) {
    throw new Error(
      `Thread "${trimmed}" is not authorized: T3_AUTHORIZED_THREAD_IDS allowlist is empty (fail-closed).`,
    );
  }
  if (!authorizedThreadIds.has(trimmed)) {
    throw new Error(`Thread "${trimmed}" is not in the worker's authorized thread allowlist.`);
  }
  return trimmed;
}

interface LiveKitCliProjectEntry {
  readonly name?: unknown;
  readonly url?: unknown;
  readonly api_key?: unknown;
  readonly api_secret?: unknown;
}

interface LiveKitCliConfigFile {
  readonly default_project?: unknown;
  readonly projects?: ReadonlyArray<LiveKitCliProjectEntry>;
}

export function loadLiveKitCredentials(env: NodeJS.ProcessEnv = process.env): LiveKitCredentials {
  const envUrl = env.LIVEKIT_URL?.trim();
  const envKey = env.LIVEKIT_API_KEY?.trim();
  const envSecret = env.LIVEKIT_API_SECRET?.trim();
  const requestedProject = env.LIVEKIT_PROJECT?.trim() || DEFAULT_LIVEKIT_PROJECT;

  if (envUrl && envKey && envSecret) {
    registerRedactedSecret(envKey);
    registerRedactedSecret(envSecret);
    return {
      wsUrl: envUrl,
      apiKey: envKey,
      apiSecret: envSecret,
      projectName: requestedProject,
      source: "env",
    };
  }

  const cliConfigPath =
    env.LIVEKIT_CLI_CONFIG_PATH?.trim() ||
    NodePath.join(NodeOS.homedir(), ".livekit", "cli-config.yaml");
  if (!NodeFS.existsSync(cliConfigPath)) {
    throw new Error(
      "Missing LiveKit credentials: set LIVEKIT_URL, LIVEKIT_API_KEY, and LIVEKIT_API_SECRET or provide a LiveKit CLI config.",
    );
  }

  const parsed = YAML.parse(
    NodeFS.readFileSync(cliConfigPath, "utf8"),
  ) as LiveKitCliConfigFile | null;
  const projects = Array.isArray(parsed?.projects) ? parsed.projects : [];
  const project =
    projects.find((entry) => entry.name === requestedProject) ??
    projects.find((entry) => entry.name === parsed?.default_project);

  const wsUrl = typeof project?.url === "string" ? project.url.trim() : "";
  const apiKey = typeof project?.api_key === "string" ? project.api_key.trim() : "";
  const apiSecret = typeof project?.api_secret === "string" ? project.api_secret.trim() : "";
  const projectName = typeof project?.name === "string" ? project.name.trim() : requestedProject;

  if (!wsUrl || !apiKey || !apiSecret) {
    throw new Error(
      `LiveKit project "${requestedProject}" in local CLI config is missing url, api_key, or api_secret.`,
    );
  }

  registerRedactedSecret(apiKey);
  registerRedactedSecret(apiSecret);

  return {
    wsUrl,
    apiKey,
    apiSecret,
    projectName,
    source: "livekit-cli-config",
  };
}

export function isNamedDevTalkEnv(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(
    env.T3_DEV_NAMED_TALK_SOCKET_DIR?.trim() ||
    env.T3_DEV_NAMED_TALK_WORKER_KEY?.trim() ||
    env.T3_DEV_NAMED_TALK_ENVIRONMENT_ID?.trim(),
  );
}

export function resolveSpeechProviderConfig(
  env: NodeJS.ProcessEnv = process.env,
  overrideProvider?: SpeechProviderKind | undefined,
  overrideFrameIntervalMs?: number | undefined,
): SpeechProviderConfig {
  const rawProvider = (overrideProvider ?? env.T3_SPEECH_PROVIDER ?? "fixture")
    .trim()
    .toLowerCase();
  if (
    rawProvider !== "fixture" &&
    rawProvider !== "google-split" &&
    rawProvider !== "gemini-live"
  ) {
    throw new Error(
      `Unsupported speech provider "${rawProvider}". Supported providers: "fixture", "google-split", "gemini-live".`,
    );
  }

  const namedDevTalk = isNamedDevTalkEnv(env);
  const namedWorkerKey = env.T3_DEV_NAMED_TALK_WORKER_KEY?.trim() ?? "";
  if (namedWorkerKey) {
    registerRedactedSecret(namedWorkerKey);
  }

  if (namedDevTalk && rawProvider !== "gemini-live") {
    throw new Error(
      `Named Dev Talk only supports T3_SPEECH_PROVIDER="gemini-live" (got "${rawProvider}"). Fallback to Chirp (google-split) or fixtures is disabled.`,
    );
  }

  const allowMeteredSpeech = env.SUPERBOT_ALLOW_METERED_SPEECH === "1";
  const namedSocketDir = env.T3_DEV_NAMED_TALK_SOCKET_DIR?.trim() ?? "";
  const namedEnvironmentId = env.T3_DEV_NAMED_TALK_ENVIRONMENT_ID?.trim() ?? "";
  if (
    (rawProvider === "google-split" || rawProvider === "gemini-live") &&
    (!allowMeteredSpeech ||
      !namedSocketDir.startsWith("/") ||
      !namedEnvironmentId ||
      !/^[a-f0-9]{64}$/.test(namedWorkerKey) ||
      Boolean(env.T3_AUTH_TOKEN?.trim()))
  ) {
    throw new Error("Google speech requires an explicitly authorized named Dev Talk worker.");
  }

  const parsedFrameInterval =
    overrideFrameIntervalMs ?? Number.parseInt(env.SUPERBOT_FIXTURE_FRAME_INTERVAL_MS ?? "10", 10);
  const fixtureFrameIntervalMs =
    Number.isFinite(parsedFrameInterval) && parsedFrameInterval >= 0 ? parsedFrameInterval : 10;

  return {
    provider: rawProvider,
    allowMeteredSpeech,
    fixtureFrameIntervalMs,
  };
}

export function loadT3AdapterConfig(env: NodeJS.ProcessEnv = process.env): T3AdapterConfig {
  const clientModeRaw = (env.T3_CLIENT_MODE ?? "native").trim().toLowerCase();
  if (clientModeRaw !== "native" && clientModeRaw !== "fixture") {
    throw new Error(
      `Unsupported T3_CLIENT_MODE "${clientModeRaw}". Expected "native" or "fixture".`,
    );
  }
  const baseUrl = assertLoopbackT3BaseUrl(env.T3_BASE_URL ?? DEFAULT_T3_BASE_URL);
  const authToken = env.T3_AUTH_TOKEN?.trim() ?? "";
  if (authToken) {
    registerRedactedSecret(authToken);
  }
  const authorizedThreadIds = parseAuthorizedThreadIds(env.T3_AUTHORIZED_THREAD_IDS);

  return {
    baseUrl,
    authToken,
    authorizedThreadIds,
    clientMode: clientModeRaw,
  };
}

export function loadWorkerRuntimeConfig(env: NodeJS.ProcessEnv = process.env): WorkerRuntimeConfig {
  const agentName = env.LIVEKIT_AGENT_NAME?.trim() || DEFAULT_AGENT_NAME;
  const livekit = loadLiveKitCredentials(env);
  const t3 = loadT3AdapterConfig(env);
  const speech = resolveSpeechProviderConfig(env);
  const defaultThreadId = env.T3_DEFAULT_THREAD_ID?.trim() || undefined;
  return {
    agentName,
    livekit,
    t3,
    speech,
    defaultThreadId,
  };
}
