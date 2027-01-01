import * as NodeTls from "node:tls";
import * as NodeNet from "node:net";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Unix socket directory permissions.
import * as NodeFSP from "node:fs/promises";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Unix socket path.
import * as NodePath from "node:path";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Worker proof and room correlation.
import * as NodeCrypto from "node:crypto";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { AgentDispatchClient, RoomServiceClient } from "livekit-server-sdk";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthSessionId,
  EnvironmentId,
  IsoDateTime,
  isValidGeminiLiveApiKey,
  isValidGeminiLiveVoice,
  type GeminiLiveVoiceSetting,
  type ModelSelection,
  type ThreadId,
} from "@t3tools/contracts";
import { RecentSpeech } from "@t3tools/shared/voiceEcho";
import { DESKTOP_RENDERER_ORIGINS } from "../httpCors.ts";
import { LIVEKIT_VOICE_INPUT_TRACK, mintLiveKitAccessToken } from "./LiveKitToken.ts";
import { nowMapContentKey, type NowMapPayload } from "./NowMap.ts";

const NAMED_TALK_AGENT = "t3-superbot-local";
const NAMED_TALK_PROTOCOL = "t3-dev-talk-v1";
export const NAMED_TALK_IDLE_TIMEOUT_MS = 180_000;
export const NAMED_TALK_MAX_LIFETIME_MS = 1_800_000;
export const DESKTOP_BOOTSTRAP_SUBJECT = "desktop-bootstrap";
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "::1", "localhost"]);
const LOOPBACK_REMOTE_ADDRESSES = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);
const FORWARDED_PROXY_HEADERS = [
  "forwarded",
  "via",
  "x-forwarded-for",
  "x-forwarded-host",
  "x-forwarded-proto",
  "x-forwarded-port",
  "x-real-ip",
  "cf-connecting-ip",
  "cf-ray",
  "tailscale-user-login",
] as const;

const NAMED_TALK_SPEECH_MODES = ["fixture", "google-split", "gemini-live"] as const;
export type NamedTalkSpeechMode = (typeof NAMED_TALK_SPEECH_MODES)[number];

export interface DevNamedTalkEnvironmentConfig {
  readonly mode?: "web" | "desktop" | undefined;
  readonly devUrl: URL | undefined;
  readonly host: string | undefined;
  readonly tailscaleServeEnabled: boolean;
}

export interface DevNamedTalkAdmissionConfig extends DevNamedTalkEnvironmentConfig {
  readonly devAllowedOrigins?: ReadonlyArray<string> | undefined;
}

export interface DevNamedTalkAdmissionRequest {
  readonly remoteAddress: string;
  readonly peerAddress: string;
  readonly headers: Readonly<Record<string, string | undefined>>;
}

export interface DevNamedTalkAdmissionSession {
  readonly subject: string;
}

export type DevNamedTalkAdmissionFailureReason =
  | "environment-not-allowed"
  | "non-loopback-peer"
  | "forwarded-request"
  | "untrusted-host"
  | "untrusted-origin"
  | "non-desktop-principal";

export type DevNamedTalkAdmissionResult =
  | { readonly allowed: true }
  | { readonly allowed: false; readonly reason: DevNamedTalkAdmissionFailureReason };

function normalizeHostname(hostname: string): string {
  return hostname
    .trim()
    .toLowerCase()
    .replace(/^\[(.*)\]$/, "$1");
}

export function isLoopbackHostname(hostname: string): boolean {
  return LOOPBACK_HOSTS.has(normalizeHostname(hostname));
}

function getHeaderCaseInsensitive(
  headers: Readonly<Record<string, string | undefined>>,
  name: string,
): string | undefined {
  const direct = headers[name];
  if (direct !== undefined) return direct;
  const target = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === target) {
      return value;
    }
  }
  return undefined;
}

function parseLoopbackHostHeader(rawHost: string | undefined): URL | null {
  const host = rawHost?.trim() ?? "";
  if (host === "" || /[\s,@/\\?#]/.test(host)) {
    return null;
  }
  try {
    const parsed = new URL(`http://${host}`);
    if (
      parsed.username !== "" ||
      parsed.password !== "" ||
      parsed.pathname !== "/" ||
      parsed.search !== "" ||
      parsed.hash !== "" ||
      !isLoopbackHostname(parsed.hostname)
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function isTrustedLoopbackDevOrigin(origin: string): boolean {
  if ((DESKTOP_RENDERER_ORIGINS as ReadonlyArray<string>).includes(origin)) {
    return true;
  }
  try {
    const parsed = new URL(origin);
    return (
      (parsed.protocol === "http:" || parsed.protocol === "https:") &&
      isLoopbackHostname(parsed.hostname) &&
      parsed.origin === origin
    );
  } catch {
    return false;
  }
}

export function isDevNamedTalkNetworkExposed(config: {
  readonly host: string | undefined;
  readonly tailscaleServeEnabled: boolean;
}): boolean {
  return !LOOPBACK_HOSTS.has(config.host ?? "") || config.tailscaleServeEnabled;
}

function isPrivateVoiceAddress(ip: string): boolean {
  return NodeNet.isIPv4(ip) && /^(?:10\.|192\.168\.|172\.(?:1[6-9]|2[0-9]|3[01])\.)/.test(ip);
}

export const readNamedTalkWorker = Effect.gen(function* () {
  const clusterThread = (yield* Config.String("T3_CLUSTER_VOICE_THREAD_ID").pipe(
    Config.withDefault(""),
  )).trim();
  const clusterBind = (yield* Config.String("T3_CLUSTER_VOICE_BIND_IP").pipe(
    Config.withDefault(""),
  )).trim();
  const directory = (yield* Config.String("T3_DEV_NAMED_TALK_SOCKET_DIR").pipe(
    Config.withDefault(""),
  )).trim();
  const key = yield* Config.Redacted("T3_DEV_NAMED_TALK_WORKER_KEY").pipe(Config.option);
  const workerKey = Option.isSome(key) ? Redacted.value(key.value).trim() : "";
  const speechMode = (yield* Config.String("T3_DEV_NAMED_TALK_SPEECH_MODE").pipe(
    Config.withDefault(""),
  )).trim();
  const standaloneId = (yield* Config.String("T3_STANDALONE_NAMED_TALK_ENVIRONMENT_ID").pipe(
    Config.withDefault(""),
  )).trim();
  return {
    directory,
    clusterBind,
    clusterThread,
    workerKey,
    speechMode,
    configured:
      clusterBind !== "" ||
      directory !== "" ||
      workerKey !== "" ||
      speechMode !== "" ||
      standaloneId !== "",
    standaloneEnvironmentId:
      (clusterBind === "" || (clusterThread !== "" && isPrivateVoiceAddress(clusterBind))) &&
      directory.startsWith("/") &&
      /^[a-f0-9]{64}$/.test(workerKey) &&
      speechMode === "gemini-live" &&
      standaloneId !== ""
        ? standaloneId
        : undefined,
  };
});

export function isStandaloneNamedTalkEnvironment(
  config: DevNamedTalkEnvironmentConfig,
  environmentId: EnvironmentId,
  standaloneEnvironmentId: string | undefined,
): boolean {
  return (
    config.mode === "web" &&
    config.devUrl === undefined &&
    standaloneEnvironmentId === environmentId
  );
}

export function isDevNamedTalkEnvironment(config: DevNamedTalkEnvironmentConfig): boolean {
  if (config.devUrl === undefined) {
    return false;
  }
  if (!isDevNamedTalkNetworkExposed(config)) {
    return true;
  }
  return config.mode === "desktop";
}

export function isLoopbackRemoteAddress(address: string): boolean {
  return LOOPBACK_REMOTE_ADDRESSES.has(address);
}

/**
 * Authorizes a `/ws/voice-realtime` upgrade for Dev Named Talk before upgrading the socket or
 * dispatching a LiveKit worker. When the desktop server is network-exposed (e.g. `Network access`
 * on `0.0.0.0` or Tailscale Serve enabled), only direct unproxied loopback connections holding a
 * server-verified `desktop-bootstrap` session from a trusted desktop/dev origin are admitted.
 */
export function authorizeDevNamedTalkRequest(input: {
  readonly config: DevNamedTalkAdmissionConfig;
  readonly session: DevNamedTalkAdmissionSession;
  readonly request: DevNamedTalkAdmissionRequest;
}): DevNamedTalkAdmissionResult {
  if (!isDevNamedTalkEnvironment(input.config)) {
    return { allowed: false, reason: "environment-not-allowed" };
  }
  if (
    !isLoopbackRemoteAddress(input.request.remoteAddress) ||
    !isLoopbackRemoteAddress(input.request.peerAddress)
  ) {
    return { allowed: false, reason: "non-loopback-peer" };
  }
  for (const header of FORWARDED_PROXY_HEADERS) {
    const value = getHeaderCaseInsensitive(input.request.headers, header);
    if (value !== undefined && value.trim() !== "") {
      return { allowed: false, reason: "forwarded-request" };
    }
  }
  const parsedHost = parseLoopbackHostHeader(
    getHeaderCaseInsensitive(input.request.headers, "host"),
  );
  if (parsedHost === null) {
    return { allowed: false, reason: "untrusted-host" };
  }

  const rawOrigin = getHeaderCaseInsensitive(input.request.headers, "origin");
  if (rawOrigin !== undefined) {
    const origin = rawOrigin.trim();
    if (origin === "" || origin.toLowerCase() === "null") {
      return { allowed: false, reason: "untrusted-origin" };
    }
    const trustedOrigins = new Set<string>([
      ...DESKTOP_RENDERER_ORIGINS,
      ...(input.config.devUrl && isTrustedLoopbackDevOrigin(input.config.devUrl.origin)
        ? [input.config.devUrl.origin]
        : []),
      ...(input.config.devAllowedOrigins ?? [])
        .map((entry) => entry.trim())
        .filter((entry) => entry !== "" && isTrustedLoopbackDevOrigin(entry)),
    ]);
    if (!trustedOrigins.has(origin)) {
      let originUrl: URL;
      try {
        originUrl = new URL(origin);
      } catch {
        return { allowed: false, reason: "untrusted-origin" };
      }
      const sameLoopbackServerOrigin =
        (originUrl.protocol === "http:" || originUrl.protocol === "https:") &&
        isLoopbackHostname(originUrl.hostname) &&
        originUrl.host.toLowerCase() === parsedHost.host.toLowerCase();
      if (
        !sameLoopbackServerOrigin &&
        (originUrl.origin === "null" || !trustedOrigins.has(originUrl.origin))
      ) {
        return { allowed: false, reason: "untrusted-origin" };
      }
    }
  }

  if (
    input.session.subject === CLOUD_CONNECT_NAMED_TALK_SUBJECT ||
    (isDevNamedTalkNetworkExposed(input.config) &&
      input.session.subject !== DESKTOP_BOOTSTRAP_SUBJECT)
  ) {
    return { allowed: false, reason: "non-desktop-principal" };
  }

  return { allowed: true };
}

const CLOUD_CONNECT_NAMED_TALK_SUBJECT = "cloud-connect";
const CLOUDFLARE_RAY_PATTERN = /^[0-9a-f]{8,32}-[a-z]{3}$/i;
const DISALLOWED_CLOUD_FORWARDING_HEADERS = ["forwarded", "tailscale-user-login"] as const;

export interface CloudConnectNamedTalkIngressEvidence {
  readonly linkedOwnerId?: string | undefined;
  readonly linkActive: boolean;
  readonly confirmedOriginMatches: boolean;
  readonly connectorRunning: boolean;
  readonly connectorReadyConnections: number | null;
  readonly connectorHostname: string | null;
}

export interface CloudConnectNamedTalkAdmissionSession {
  readonly subject: string;
  readonly method: string;
  readonly scopes: ReadonlyArray<string>;
  readonly proofKeyThumbprint?: string;
  readonly webSocketTicket?: {
    readonly audience?: string;
    readonly tokenId?: string;
    readonly environmentId?: EnvironmentId;
  };
}

export type CloudConnectNamedTalkAdmissionFailureReason =
  | "environment-not-allowed"
  | "ingress-not-active"
  | "non-loopback-peer"
  | "unencrypted-ingress"
  | "untrusted-forwarding"
  | "untrusted-host"
  | "untrusted-origin"
  | "non-owner-principal"
  | "insufficient-scope"
  | "missing-dedicated-ticket"
  | "missing-proof-binding"
  | "environment-mismatch";

export type CloudConnectNamedTalkAdmissionResult =
  | { readonly allowed: true }
  | { readonly allowed: false; readonly reason: CloudConnectNamedTalkAdmissionFailureReason };

function parseHttpsHostnameHeader(rawHost: string | undefined): string | null {
  const host = rawHost?.trim() ?? "";
  if (host === "" || /[\s,@/\\?#]/.test(host)) {
    return null;
  }
  try {
    const parsed = new URL(`https://${host}`);
    if (
      parsed.username !== "" ||
      parsed.password !== "" ||
      parsed.pathname !== "/" ||
      parsed.search !== "" ||
      parsed.hash !== "" ||
      (parsed.port !== "" && parsed.port !== "443")
    ) {
      return null;
    }
    const normalized = normalizeHostname(parsed.hostname);
    return normalized === "" || isLoopbackHostname(normalized) ? null : normalized;
  } catch {
    return null;
  }
}

function normalizeCloudTunnelHostname(rawHostname: string | null | undefined): string | null {
  if (!rawHostname) return null;
  return parseHttpsHostnameHeader(rawHostname);
}

function isCloudflareHttpsVisitorHeaderValid(rawVisitor: string | undefined): boolean {
  if (rawVisitor === undefined || rawVisitor.trim() === "") {
    return true;
  }
  try {
    const parsed = JSON.parse(rawVisitor) as unknown;
    return (
      typeof parsed === "object" &&
      parsed !== null &&
      "scheme" in parsed &&
      (parsed as { readonly scheme?: unknown }).scheme === "https"
    );
  } catch {
    return false;
  }
}

/**
 * Admits off-LAN Named Talk through T3 Connect only with all of: an eligible environment, a
 * live verified Cloudflare Tunnel, a direct loopback `cloudflared` peer with matching HTTPS ingress
 * headers, and a DPoP-bound T3 Connect owner with read+operate scopes and a single-use ticket.
 */
export function authorizeCloudConnectNamedTalkRequest(input: {
  readonly config: DevNamedTalkAdmissionConfig;
  readonly standaloneEnvironmentId?: string | undefined;
  readonly environmentId: EnvironmentId;
  readonly ingress: CloudConnectNamedTalkIngressEvidence;
  readonly session: CloudConnectNamedTalkAdmissionSession;
  readonly request: DevNamedTalkAdmissionRequest;
}): CloudConnectNamedTalkAdmissionResult {
  if (
    !isDevNamedTalkEnvironment(input.config) &&
    !isStandaloneNamedTalkEnvironment(
      input.config,
      input.environmentId,
      input.standaloneEnvironmentId,
    )
  ) {
    return { allowed: false, reason: "environment-not-allowed" };
  }

  const expectedHostname = normalizeCloudTunnelHostname(input.ingress.connectorHostname);
  if (
    !input.ingress.linkActive ||
    !input.ingress.confirmedOriginMatches ||
    !input.ingress.connectorRunning ||
    input.ingress.connectorReadyConnections === null ||
    input.ingress.connectorReadyConnections <= 0 ||
    expectedHostname === null
  ) {
    return { allowed: false, reason: "ingress-not-active" };
  }

  if (
    !isLoopbackRemoteAddress(input.request.remoteAddress) ||
    !isLoopbackRemoteAddress(input.request.peerAddress)
  ) {
    return { allowed: false, reason: "non-loopback-peer" };
  }

  for (const header of DISALLOWED_CLOUD_FORWARDING_HEADERS) {
    const value = getHeaderCaseInsensitive(input.request.headers, header);
    if (value !== undefined && value.trim() !== "") {
      return { allowed: false, reason: "untrusted-forwarding" };
    }
  }

  const rawProto = getHeaderCaseInsensitive(input.request.headers, "x-forwarded-proto")?.trim();
  if (rawProto?.toLowerCase() !== "https") {
    return { allowed: false, reason: "unencrypted-ingress" };
  }
  if (
    !isCloudflareHttpsVisitorHeaderValid(
      getHeaderCaseInsensitive(input.request.headers, "cf-visitor"),
    )
  ) {
    return { allowed: false, reason: "unencrypted-ingress" };
  }

  const rawCfRay = getHeaderCaseInsensitive(input.request.headers, "cf-ray")?.trim() ?? "";
  const rawCfConnectingIp =
    getHeaderCaseInsensitive(input.request.headers, "cf-connecting-ip")?.trim() ?? "";
  if (
    !CLOUDFLARE_RAY_PATTERN.test(rawCfRay) ||
    rawCfConnectingIp === "" ||
    /[\s,]/.test(rawCfConnectingIp)
  ) {
    return { allowed: false, reason: "untrusted-forwarding" };
  }

  const requestHost = parseHttpsHostnameHeader(
    getHeaderCaseInsensitive(input.request.headers, "host"),
  );
  if (requestHost === null || requestHost !== expectedHostname) {
    return { allowed: false, reason: "untrusted-host" };
  }

  const rawForwardedHost = getHeaderCaseInsensitive(input.request.headers, "x-forwarded-host");
  if (rawForwardedHost !== undefined && rawForwardedHost.trim() !== "") {
    const forwardedHost = parseHttpsHostnameHeader(rawForwardedHost);
    if (forwardedHost === null || forwardedHost !== expectedHostname) {
      return { allowed: false, reason: "untrusted-host" };
    }
  }

  const rawOrigin = getHeaderCaseInsensitive(input.request.headers, "origin");
  if (rawOrigin !== undefined) {
    const origin = rawOrigin.trim();
    if (origin === "" || origin.toLowerCase() === "null") {
      return { allowed: false, reason: "untrusted-origin" };
    }
    let originUrl: URL;
    try {
      originUrl = new URL(origin);
    } catch {
      return { allowed: false, reason: "untrusted-origin" };
    }
    if (
      originUrl.protocol !== "https:" ||
      originUrl.origin !== origin ||
      normalizeHostname(originUrl.hostname) !== expectedHostname ||
      (originUrl.port !== "" && originUrl.port !== "443")
    ) {
      return { allowed: false, reason: "untrusted-origin" };
    }
  }

  if (
    input.session.subject !== CLOUD_CONNECT_NAMED_TALK_SUBJECT ||
    input.session.method !== "dpop-access-token"
  ) {
    return { allowed: false, reason: "non-owner-principal" };
  }

  if (
    !input.session.scopes.includes(AuthOrchestrationReadScope) ||
    !input.session.scopes.includes(AuthOrchestrationOperateScope)
  ) {
    return { allowed: false, reason: "insufficient-scope" };
  }

  if (!input.session.proofKeyThumbprint) {
    return { allowed: false, reason: "missing-proof-binding" };
  }

  if (
    input.session.webSocketTicket?.audience !== "voice-named-talk" ||
    !input.session.webSocketTicket?.tokenId
  ) {
    return { allowed: false, reason: "missing-dedicated-ticket" };
  }

  if (input.session.webSocketTicket?.environmentId !== input.environmentId) {
    return { allowed: false, reason: "environment-mismatch" };
  }

  return { allowed: true };
}

export const PAIRED_NAMED_TALK_SUBJECT = "one-time-token";
export const DEV_NAMED_TALK_PAIRED_GRANT_PREFIX = "dev-named-talk-paired-grant-";
export const DEV_NAMED_TALK_INGRESS_ATTESTATION_HEADER = "x-t3-named-talk-ingress";

const PAIRED_NAMED_TALK_ALLOWED_SCOPES = new Set<string>([
  AuthOrchestrationReadScope,
  AuthOrchestrationOperateScope,
]);
const SHA256_HEX_PATTERN = /^[0-9a-f]{64}$/i;

export function devNamedTalkPairedGrantSecretKey(sessionId: AuthSessionId): string {
  return `${DEV_NAMED_TALK_PAIRED_GRANT_PREFIX}${sessionId}`;
}

export const DevNamedTalkPairedGrantSchema = Schema.Struct({
  version: Schema.Literal(1),
  environmentId: EnvironmentId,
  sessionId: AuthSessionId,
  proofKeyThumbprint: Schema.NonEmptyString,
  allowedHost: Schema.NonEmptyString,
  ingressMode: Schema.Literals(["cloud-connect-tunnel", "attested-https-proxy"]),
  ingressAttestationSha256: Schema.optionalKey(Schema.NonEmptyString),
  expiresAt: IsoDateTime,
  revokedAt: Schema.optionalKey(Schema.NullOr(IsoDateTime)),
});
export type DevNamedTalkPairedGrant = typeof DevNamedTalkPairedGrantSchema.Type;

const decodeDevNamedTalkPairedGrantJson = Schema.decodeUnknownOption(
  Schema.fromJsonString(DevNamedTalkPairedGrantSchema),
);

export function decodeDevNamedTalkPairedGrant(raw: string): DevNamedTalkPairedGrant | null {
  const parsed = decodeDevNamedTalkPairedGrantJson(raw);
  return parsed._tag === "Some" ? parsed.value : null;
}

export function hasStrictPairedNamedTalkScopes(scopes: ReadonlyArray<string>): boolean {
  return (
    scopes.includes(AuthOrchestrationReadScope) &&
    scopes.includes(AuthOrchestrationOperateScope) &&
    scopes.every((scope) => PAIRED_NAMED_TALK_ALLOWED_SCOPES.has(scope))
  );
}

function matchesIngressAttestationSha256(
  headerValue: string | undefined,
  expectedSha256Hex: string | undefined,
): boolean {
  if (!expectedSha256Hex || !SHA256_HEX_PATTERN.test(expectedSha256Hex)) {
    return false;
  }
  const candidate = headerValue?.trim() ?? "";
  if (candidate === "") {
    return false;
  }
  const actualDigest = NodeCrypto.createHash("sha256").update(candidate).digest();
  const expectedDigest = Buffer.from(expectedSha256Hex, "hex");
  return (
    actualDigest.length === expectedDigest.length &&
    NodeCrypto.timingSafeEqual(actualDigest, expectedDigest)
  );
}

export interface PairedDeviceNamedTalkAdmissionSession {
  readonly sessionId: AuthSessionId;
  readonly subject: string;
  readonly method: string;
  readonly scopes: ReadonlyArray<string>;
  readonly proofKeyThumbprint?: string;
  readonly webSocketTicket?: {
    readonly audience?: string;
    readonly tokenId?: string;
    readonly environmentId?: EnvironmentId;
  };
}

export type PairedDeviceNamedTalkAdmissionFailureReason =
  | "environment-not-allowed"
  | "non-paired-principal"
  | "insufficient-scope"
  | "broad-scopes-not-allowed"
  | "grant-missing"
  | "grant-invalid"
  | "grant-revoked"
  | "grant-expired"
  | "grant-environment-mismatch"
  | "grant-session-mismatch"
  | "ingress-not-active"
  | "non-loopback-peer"
  | "unencrypted-ingress"
  | "untrusted-forwarding"
  | "untrusted-host"
  | "untrusted-origin"
  | "unattested-ingress"
  | "missing-proof-binding"
  | "proof-key-mismatch"
  | "missing-dedicated-ticket"
  | "environment-mismatch";

export type PairedDeviceNamedTalkMintResult =
  | {
      readonly allowed: true;
      readonly expectedThumbprint: string;
      readonly ingressMode: DevNamedTalkPairedGrant["ingressMode"];
    }
  | {
      readonly allowed: false;
      readonly reason: PairedDeviceNamedTalkAdmissionFailureReason;
    };

export type PairedDeviceNamedTalkAdmissionResult =
  | {
      readonly allowed: true;
      readonly ingressMode: DevNamedTalkPairedGrant["ingressMode"];
    }
  | {
      readonly allowed: false;
      readonly reason: PairedDeviceNamedTalkAdmissionFailureReason;
    };

function evaluatePairedDeviceNamedTalkBase(input: {
  readonly config: DevNamedTalkAdmissionConfig;
  readonly environmentId: EnvironmentId;
  readonly nowMs: number;
  readonly grant: DevNamedTalkPairedGrant | null;
  readonly ingress: CloudConnectNamedTalkIngressEvidence;
  readonly session: PairedDeviceNamedTalkAdmissionSession;
  readonly request: DevNamedTalkAdmissionRequest;
}): PairedDeviceNamedTalkMintResult {
  if (!isDevNamedTalkEnvironment(input.config)) {
    return { allowed: false, reason: "environment-not-allowed" };
  }

  if (
    input.session.subject !== PAIRED_NAMED_TALK_SUBJECT ||
    (input.session.method !== "bearer-access-token" && input.session.method !== "dpop-access-token")
  ) {
    return { allowed: false, reason: "non-paired-principal" };
  }

  if (
    !input.session.scopes.includes(AuthOrchestrationReadScope) ||
    !input.session.scopes.includes(AuthOrchestrationOperateScope)
  ) {
    return { allowed: false, reason: "insufficient-scope" };
  }

  if (!hasStrictPairedNamedTalkScopes(input.session.scopes)) {
    return { allowed: false, reason: "broad-scopes-not-allowed" };
  }

  const grant = input.grant;
  if (grant === null) {
    return { allowed: false, reason: "grant-missing" };
  }

  if (grant.environmentId !== input.environmentId) {
    return { allowed: false, reason: "grant-environment-mismatch" };
  }

  if (grant.sessionId !== input.session.sessionId) {
    return { allowed: false, reason: "grant-session-mismatch" };
  }

  if (grant.revokedAt !== undefined && grant.revokedAt !== null) {
    return { allowed: false, reason: "grant-revoked" };
  }

  const expiresAtMs = Date.parse(grant.expiresAt);
  if (!Number.isFinite(expiresAtMs)) {
    return { allowed: false, reason: "grant-invalid" };
  }
  if (expiresAtMs <= input.nowMs) {
    return { allowed: false, reason: "grant-expired" };
  }

  const expectedThumbprint = grant.proofKeyThumbprint.trim();
  const allowedHost = parseHttpsHostnameHeader(grant.allowedHost);
  if (expectedThumbprint === "" || allowedHost === null) {
    return { allowed: false, reason: "grant-invalid" };
  }

  if (
    !isLoopbackRemoteAddress(input.request.remoteAddress) ||
    !isLoopbackRemoteAddress(input.request.peerAddress)
  ) {
    return { allowed: false, reason: "non-loopback-peer" };
  }

  for (const header of DISALLOWED_CLOUD_FORWARDING_HEADERS) {
    const value = getHeaderCaseInsensitive(input.request.headers, header);
    if (value !== undefined && value.trim() !== "") {
      return { allowed: false, reason: "untrusted-forwarding" };
    }
  }

  const rawProto = getHeaderCaseInsensitive(input.request.headers, "x-forwarded-proto")?.trim();
  if (rawProto?.toLowerCase() !== "https") {
    return { allowed: false, reason: "unencrypted-ingress" };
  }
  if (
    !isCloudflareHttpsVisitorHeaderValid(
      getHeaderCaseInsensitive(input.request.headers, "cf-visitor"),
    )
  ) {
    return { allowed: false, reason: "unencrypted-ingress" };
  }

  const requestHost = parseHttpsHostnameHeader(
    getHeaderCaseInsensitive(input.request.headers, "host"),
  );
  if (requestHost === null || requestHost !== allowedHost) {
    return { allowed: false, reason: "untrusted-host" };
  }

  const rawForwardedHost = getHeaderCaseInsensitive(input.request.headers, "x-forwarded-host");
  if (rawForwardedHost !== undefined && rawForwardedHost.trim() !== "") {
    const forwardedHost = parseHttpsHostnameHeader(rawForwardedHost);
    if (forwardedHost === null || forwardedHost !== allowedHost) {
      return { allowed: false, reason: "untrusted-host" };
    }
  }

  const rawOrigin = getHeaderCaseInsensitive(input.request.headers, "origin");
  if (rawOrigin !== undefined) {
    const origin = rawOrigin.trim();
    if (origin === "" || origin.toLowerCase() === "null") {
      return { allowed: false, reason: "untrusted-origin" };
    }
    let originUrl: URL;
    try {
      originUrl = new URL(origin);
    } catch {
      return { allowed: false, reason: "untrusted-origin" };
    }
    if (
      originUrl.protocol !== "https:" ||
      originUrl.origin !== origin ||
      normalizeHostname(originUrl.hostname) !== allowedHost ||
      (originUrl.port !== "" && originUrl.port !== "443")
    ) {
      return { allowed: false, reason: "untrusted-origin" };
    }
  }

  if (grant.ingressMode === "cloud-connect-tunnel") {
    const expectedConnectorHost = normalizeCloudTunnelHostname(input.ingress.connectorHostname);
    if (
      !input.ingress.linkActive ||
      !input.ingress.confirmedOriginMatches ||
      !input.ingress.connectorRunning ||
      input.ingress.connectorReadyConnections === null ||
      input.ingress.connectorReadyConnections <= 0 ||
      expectedConnectorHost !== allowedHost
    ) {
      return { allowed: false, reason: "ingress-not-active" };
    }
    const rawCfRay = getHeaderCaseInsensitive(input.request.headers, "cf-ray")?.trim() ?? "";
    const rawCfConnectingIp =
      getHeaderCaseInsensitive(input.request.headers, "cf-connecting-ip")?.trim() ?? "";
    if (
      !CLOUDFLARE_RAY_PATTERN.test(rawCfRay) ||
      rawCfConnectingIp === "" ||
      /[\s,]/.test(rawCfConnectingIp)
    ) {
      return { allowed: false, reason: "untrusted-forwarding" };
    }
  } else {
    if (
      !grant.ingressAttestationSha256 ||
      !SHA256_HEX_PATTERN.test(grant.ingressAttestationSha256)
    ) {
      return { allowed: false, reason: "grant-invalid" };
    }
    const attestationHeader = getHeaderCaseInsensitive(
      input.request.headers,
      DEV_NAMED_TALK_INGRESS_ATTESTATION_HEADER,
    );
    if (!matchesIngressAttestationSha256(attestationHeader, grant.ingressAttestationSha256)) {
      return { allowed: false, reason: "unattested-ingress" };
    }
  }

  return {
    allowed: true,
    expectedThumbprint,
    ingressMode: grant.ingressMode,
  };
}

/**
 * Authorizes an owner-granted paired device to mint a short-lived, proof-bound, single-use
 * `voice-named-talk` WebSocket ticket. Fails closed for generic bearer sessions, broad pairing
 * scopes, guests/read-only sessions, unattested/unencrypted ingress, or mismatched session/env.
 */
export function authorizePairedDeviceNamedTalkMint(input: {
  readonly config: DevNamedTalkAdmissionConfig;
  readonly environmentId: EnvironmentId;
  readonly nowMs: number;
  readonly grant: DevNamedTalkPairedGrant | null;
  readonly ingress: CloudConnectNamedTalkIngressEvidence;
  readonly session: PairedDeviceNamedTalkAdmissionSession;
  readonly request: DevNamedTalkAdmissionRequest;
}): PairedDeviceNamedTalkMintResult {
  const base = evaluatePairedDeviceNamedTalkBase(input);
  if (!base.allowed) {
    return base;
  }
  if (input.session.method === "dpop-access-token") {
    if (!input.session.proofKeyThumbprint) {
      return { allowed: false, reason: "missing-proof-binding" };
    }
    if (input.session.proofKeyThumbprint !== base.expectedThumbprint) {
      return { allowed: false, reason: "proof-key-mismatch" };
    }
  }
  return base;
}

/**
 * Authorizes an owner-granted paired device's `/ws/voice-realtime` upgrade for Named LiveKit Talk.
 * Requires the explicit active device-bound grant, narrow thread-only scopes, authenticated
 * encrypted ingress, matching device DPoP proof key thumbprint, and a dedicated single-use
 * `voice-named-talk` ticket bound to this exact environment.
 */
export function authorizePairedDeviceNamedTalkRequest(input: {
  readonly config: DevNamedTalkAdmissionConfig;
  readonly environmentId: EnvironmentId;
  readonly nowMs: number;
  readonly grant: DevNamedTalkPairedGrant | null;
  readonly ingress: CloudConnectNamedTalkIngressEvidence;
  readonly session: PairedDeviceNamedTalkAdmissionSession;
  readonly request: DevNamedTalkAdmissionRequest;
}): PairedDeviceNamedTalkAdmissionResult {
  const base = evaluatePairedDeviceNamedTalkBase(input);
  if (!base.allowed) {
    return base;
  }

  if (!input.session.proofKeyThumbprint) {
    return { allowed: false, reason: "missing-proof-binding" };
  }
  if (input.session.proofKeyThumbprint !== base.expectedThumbprint) {
    return { allowed: false, reason: "proof-key-mismatch" };
  }

  if (
    input.session.webSocketTicket?.audience !== "voice-named-talk" ||
    !input.session.webSocketTicket?.tokenId
  ) {
    return { allowed: false, reason: "missing-dedicated-ticket" };
  }

  if (input.session.webSocketTicket?.environmentId !== input.environmentId) {
    return { allowed: false, reason: "environment-mismatch" };
  }

  return { allowed: true, ingressMode: base.ingressMode };
}

const DEV_NAMED_TALK_PAIRING_OPTIN_PREFIX = "dev-named-talk-pairing-optin-";
const DEV_NAMED_TALK_PREAPPROVAL_PREFIX = "dev-named-talk-preapproval-";
const DEV_NAMED_TALK_PENDING_ENROLLMENT_PREFIX = "dev-named-talk-pending-";
export const DEV_NAMED_TALK_PROXY_INGRESS_SECRET_KEY = "dev-named-talk-proxy-ingress";

export const DEV_NAMED_TALK_PAIRED_GRANT_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const DEV_NAMED_TALK_PREAPPROVAL_TTL_MS = 5 * 60 * 1000;
export const DEV_NAMED_TALK_PENDING_ENROLLMENT_TTL_MS = 10 * 60 * 1000;

export function devNamedTalkPairingOptInSecretKey(pairingLinkId: string): string {
  return `${DEV_NAMED_TALK_PAIRING_OPTIN_PREFIX}${pairingLinkId}`;
}

export function devNamedTalkPreApprovalSecretKey(sessionId: AuthSessionId): string {
  return `${DEV_NAMED_TALK_PREAPPROVAL_PREFIX}${sessionId}`;
}

export function devNamedTalkPendingEnrollmentSecretKey(sessionId: AuthSessionId): string {
  return `${DEV_NAMED_TALK_PENDING_ENROLLMENT_PREFIX}${sessionId}`;
}

export const DevNamedTalkProxyIngressConfigSchema = Schema.Struct({
  version: Schema.Literal(1),
  allowedHosts: Schema.NonEmptyArray(Schema.NonEmptyString),
  ingressAttestationSha256: Schema.NonEmptyString,
});
export type DevNamedTalkProxyIngressConfig = typeof DevNamedTalkProxyIngressConfigSchema.Type;

export const DevNamedTalkPairingOptInSchema = Schema.Struct({
  version: Schema.Literal(1),
  environmentId: EnvironmentId,
  pairingLinkId: Schema.NonEmptyString,
  expiresAt: IsoDateTime,
});
export type DevNamedTalkPairingOptIn = typeof DevNamedTalkPairingOptInSchema.Type;

export const DevNamedTalkPreApprovalSchema = Schema.Struct({
  version: Schema.Literal(1),
  environmentId: EnvironmentId,
  sessionId: AuthSessionId,
  expiresAt: IsoDateTime,
});
export type DevNamedTalkPreApproval = typeof DevNamedTalkPreApprovalSchema.Type;

export const DevNamedTalkPendingEnrollmentSchema = Schema.Struct({
  version: Schema.Literal(1),
  enrollmentId: Schema.NonEmptyString,
  verificationCode: Schema.NonEmptyString,
  environmentId: EnvironmentId,
  sessionId: AuthSessionId,
  proofKeyThumbprint: Schema.NonEmptyString,
  allowedHost: Schema.NonEmptyString,
  ingressMode: Schema.Literals(["cloud-connect-tunnel", "attested-https-proxy"]),
  ingressAttestationSha256: Schema.optionalKey(Schema.NonEmptyString),
  createdAt: IsoDateTime,
  expiresAt: IsoDateTime,
  isKeyRotation: Schema.Boolean,
  previousProofKeyThumbprint: Schema.optionalKey(Schema.NonEmptyString),
});
export type DevNamedTalkPendingEnrollment = typeof DevNamedTalkPendingEnrollmentSchema.Type;

const decodeDevNamedTalkProxyIngressConfigJson = Schema.decodeUnknownOption(
  Schema.fromJsonString(DevNamedTalkProxyIngressConfigSchema),
);
const decodeDevNamedTalkPairingOptInJson = Schema.decodeUnknownOption(
  Schema.fromJsonString(DevNamedTalkPairingOptInSchema),
);
const decodeDevNamedTalkPreApprovalJson = Schema.decodeUnknownOption(
  Schema.fromJsonString(DevNamedTalkPreApprovalSchema),
);
const decodeDevNamedTalkPendingEnrollmentJson = Schema.decodeUnknownOption(
  Schema.fromJsonString(DevNamedTalkPendingEnrollmentSchema),
);

export function decodeDevNamedTalkProxyIngressConfig(
  raw: string,
): DevNamedTalkProxyIngressConfig | null {
  const parsed = decodeDevNamedTalkProxyIngressConfigJson(raw);
  return parsed._tag === "Some" ? parsed.value : null;
}

export function decodeDevNamedTalkPairingOptIn(raw: string): DevNamedTalkPairingOptIn | null {
  const parsed = decodeDevNamedTalkPairingOptInJson(raw);
  return parsed._tag === "Some" ? parsed.value : null;
}

export function decodeDevNamedTalkPreApproval(raw: string): DevNamedTalkPreApproval | null {
  const parsed = decodeDevNamedTalkPreApprovalJson(raw);
  return parsed._tag === "Some" ? parsed.value : null;
}

export function decodeDevNamedTalkPendingEnrollment(
  raw: string,
): DevNamedTalkPendingEnrollment | null {
  const parsed = decodeDevNamedTalkPendingEnrollmentJson(raw);
  return parsed._tag === "Some" ? parsed.value : null;
}

export function generateNamedTalkEnrollmentId(): string {
  return NodeCrypto.randomUUID();
}

const VERIFICATION_CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";

/**
 * Derives a short human-comparable verification code (`XXXX-XXXX`) bound to the exact
 * environment, paired session, server-verified device key thumbprint, and enrollment attempt.
 * Never exposes the raw key or thumbprint.
 */
export function deriveNamedTalkVerificationCode(input: {
  readonly environmentId: EnvironmentId;
  readonly sessionId: AuthSessionId;
  readonly proofKeyThumbprint: string;
  readonly enrollmentId: string;
}): string {
  const digest = NodeCrypto.createHash("sha256")
    .update(
      [
        "t3-named-talk-enrollment-v1",
        input.environmentId,
        input.sessionId,
        input.proofKeyThumbprint,
        input.enrollmentId,
      ].join("\0"),
    )
    .digest();
  let chars = "";
  for (let i = 0; i < 8; i += 1) {
    chars += VERIFICATION_CODE_ALPHABET[digest[i]! % VERIFICATION_CODE_ALPHABET.length];
  }
  return `${chars.slice(0, 4)}-${chars.slice(4, 8)}`;
}

export type PairedDeviceNamedTalkEnrollmentAdmissionResult =
  | {
      readonly allowed: true;
      readonly ingressMode: DevNamedTalkPairedGrant["ingressMode"];
      readonly allowedHost: string;
      readonly ingressAttestationSha256?: string;
    }
  | {
      readonly allowed: false;
      readonly reason: PairedDeviceNamedTalkAdmissionFailureReason;
    };

/**
 * Authorizes an incoming paired-device Named Talk enrollment request before verifying the live
 * DPoP proof of possession. Requires Dev Named Talk enabled, a narrow-scope paired session
 * (`orchestration:read` + `orchestration:operate` only), direct loopback peer, encrypted HTTPS
 * ingress, and either an active CloudLink tunnel or a server-configured attested HTTPS proxy.
 */
export function authorizePairedDeviceNamedTalkEnrollmentRequest(input: {
  readonly config: DevNamedTalkAdmissionConfig;
  readonly ingress: CloudConnectNamedTalkIngressEvidence;
  readonly proxyIngress: DevNamedTalkProxyIngressConfig | null;
  readonly session: PairedDeviceNamedTalkAdmissionSession;
  readonly request: DevNamedTalkAdmissionRequest;
}): PairedDeviceNamedTalkEnrollmentAdmissionResult {
  if (!isDevNamedTalkEnvironment(input.config)) {
    return { allowed: false, reason: "environment-not-allowed" };
  }

  if (
    input.session.subject !== PAIRED_NAMED_TALK_SUBJECT ||
    (input.session.method !== "bearer-access-token" && input.session.method !== "dpop-access-token")
  ) {
    return { allowed: false, reason: "non-paired-principal" };
  }

  if (
    !input.session.scopes.includes(AuthOrchestrationReadScope) ||
    !input.session.scopes.includes(AuthOrchestrationOperateScope)
  ) {
    return { allowed: false, reason: "insufficient-scope" };
  }

  if (!hasStrictPairedNamedTalkScopes(input.session.scopes)) {
    return { allowed: false, reason: "broad-scopes-not-allowed" };
  }

  if (
    !isLoopbackRemoteAddress(input.request.remoteAddress) ||
    !isLoopbackRemoteAddress(input.request.peerAddress)
  ) {
    return { allowed: false, reason: "non-loopback-peer" };
  }

  for (const header of DISALLOWED_CLOUD_FORWARDING_HEADERS) {
    const value = getHeaderCaseInsensitive(input.request.headers, header);
    if (value !== undefined && value.trim() !== "") {
      return { allowed: false, reason: "untrusted-forwarding" };
    }
  }

  const rawProto = getHeaderCaseInsensitive(input.request.headers, "x-forwarded-proto")?.trim();
  if (rawProto?.toLowerCase() !== "https") {
    return { allowed: false, reason: "unencrypted-ingress" };
  }
  if (
    !isCloudflareHttpsVisitorHeaderValid(
      getHeaderCaseInsensitive(input.request.headers, "cf-visitor"),
    )
  ) {
    return { allowed: false, reason: "unencrypted-ingress" };
  }

  const requestHost = parseHttpsHostnameHeader(
    getHeaderCaseInsensitive(input.request.headers, "host"),
  );
  if (requestHost === null) {
    return { allowed: false, reason: "untrusted-host" };
  }

  const rawForwardedHost = getHeaderCaseInsensitive(input.request.headers, "x-forwarded-host");
  if (rawForwardedHost !== undefined && rawForwardedHost.trim() !== "") {
    const forwardedHost = parseHttpsHostnameHeader(rawForwardedHost);
    if (forwardedHost === null || forwardedHost !== requestHost) {
      return { allowed: false, reason: "untrusted-host" };
    }
  }

  const rawOrigin = getHeaderCaseInsensitive(input.request.headers, "origin");
  if (rawOrigin !== undefined) {
    const origin = rawOrigin.trim();
    if (origin === "" || origin.toLowerCase() === "null") {
      return { allowed: false, reason: "untrusted-origin" };
    }
    let originUrl: URL;
    try {
      originUrl = new URL(origin);
    } catch {
      return { allowed: false, reason: "untrusted-origin" };
    }
    if (
      originUrl.protocol !== "https:" ||
      originUrl.origin !== origin ||
      normalizeHostname(originUrl.hostname) !== requestHost ||
      (originUrl.port !== "" && originUrl.port !== "443")
    ) {
      return { allowed: false, reason: "untrusted-origin" };
    }
  }

  const expectedConnectorHost = normalizeCloudTunnelHostname(input.ingress.connectorHostname);
  if (
    input.ingress.linkActive &&
    input.ingress.confirmedOriginMatches &&
    input.ingress.connectorRunning &&
    input.ingress.connectorReadyConnections !== null &&
    input.ingress.connectorReadyConnections > 0 &&
    expectedConnectorHost !== null &&
    expectedConnectorHost === requestHost
  ) {
    const rawCfRay = getHeaderCaseInsensitive(input.request.headers, "cf-ray")?.trim() ?? "";
    const rawCfConnectingIp =
      getHeaderCaseInsensitive(input.request.headers, "cf-connecting-ip")?.trim() ?? "";
    if (
      !CLOUDFLARE_RAY_PATTERN.test(rawCfRay) ||
      rawCfConnectingIp === "" ||
      /[\s,]/.test(rawCfConnectingIp)
    ) {
      return { allowed: false, reason: "untrusted-forwarding" };
    }
    return {
      allowed: true,
      ingressMode: "cloud-connect-tunnel",
      allowedHost: requestHost,
    };
  }

  if (input.proxyIngress !== null) {
    const normalizedAllowedHosts = input.proxyIngress.allowedHosts
      .map((host) => parseHttpsHostnameHeader(host))
      .filter((host): host is string => host !== null);
    if (!normalizedAllowedHosts.includes(requestHost)) {
      return { allowed: false, reason: "untrusted-host" };
    }
    const attestationHeader = getHeaderCaseInsensitive(
      input.request.headers,
      DEV_NAMED_TALK_INGRESS_ATTESTATION_HEADER,
    );
    if (
      !matchesIngressAttestationSha256(
        attestationHeader,
        input.proxyIngress.ingressAttestationSha256,
      )
    ) {
      return { allowed: false, reason: "unattested-ingress" };
    }
    return {
      allowed: true,
      ingressMode: "attested-https-proxy",
      allowedHost: requestHost,
      ingressAttestationSha256: input.proxyIngress.ingressAttestationSha256,
    };
  }

  return { allowed: false, reason: "unattested-ingress" };
}

/**
 * Authorizes a local trusted desktop owner to opt pairing links into Named Talk enrollment or
 * list/approve/revoke paired devices' Named Talk grants. Always rejects remote/proxied requests,
 * `cloud-connect` sessions, and paired `one-time-token` sessions.
 */
export function authorizeLocalOwnerNamedTalkManagementRequest(input: {
  readonly config: DevNamedTalkAdmissionConfig;
  readonly session: DevNamedTalkAdmissionSession;
  readonly request: DevNamedTalkAdmissionRequest;
}): DevNamedTalkAdmissionResult {
  if (input.session.subject === PAIRED_NAMED_TALK_SUBJECT) {
    return { allowed: false, reason: "non-desktop-principal" };
  }
  return authorizeDevNamedTalkRequest(input);
}

export function createSingleUseTicketGuard(options?: {
  readonly ttlMs?: number;
  readonly maxEntries?: number;
}) {
  const ttlMs = options?.ttlMs ?? 10 * 60 * 1000;
  const maxEntries = options?.maxEntries ?? 4096;
  const consumed = new Map<string, number>();

  return {
    consume(ticket: string, nowMs: number): boolean {
      for (const [digest, expiresAt] of consumed) {
        if (expiresAt <= nowMs) {
          consumed.delete(digest);
        }
      }
      const digest = NodeCrypto.createHash("sha256").update(ticket).digest("hex");
      if (consumed.has(digest)) {
        return false;
      }
      if (consumed.size >= maxEntries) {
        const oldestKey = consumed.keys().next().value;
        if (oldestKey !== undefined) {
          consumed.delete(oldestKey);
        }
      }
      consumed.set(digest, nowMs + ttlMs);
      return true;
    },
  };
}

export function parseNamedTalkSpeechMode(raw: string): NamedTalkSpeechMode | null {
  const normalized = raw.trim().toLowerCase();
  if (normalized === "fixture" || normalized === "google-split" || normalized === "gemini-live") {
    return normalized;
  }
  return null;
}

export class NamedTalkStartupError extends Schema.TaggedError<NamedTalkStartupError>()(
  "NamedTalkStartupError",
  {
    stage: Schema.Literals(["config", "named-dispatch", "named-worker-auth"]),
    reason: Schema.Literals([
      "config",
      "concurrent-session",
      "dispatch-failed",
      "worker-auth",
      "speech-mode-mismatch",
    ]),
  },
) {}

export interface NamedTalkInput {
  readonly sharedOwnerId?: string | undefined;
  readonly onHandoff?: () => void;
  readonly clusterBind?: string | undefined;
  readonly directory: string;
  readonly workerKey: string;
  readonly environmentId: string;
  readonly threadId: ThreadId;
  readonly modelSelection: ModelSelection;
  readonly title: string;
  readonly expectedSpeechMode?: NamedTalkSpeechMode | undefined;
  readonly url: string;
  readonly apiKey: string;
  readonly apiSecret: string;
  readonly geminiApiKey?: string | undefined;
  readonly geminiVoice?: GeminiLiveVoiceSetting | undefined;
  readonly signal: AbortSignal;
  readonly nowSeconds: () => Promise<number>;
  /** Zero disables the idle timeout. */
  readonly idleTimeoutMs?: number;
  /** Zero disables the max-lifetime timeout. */
  readonly maxLifetimeMs?: number;
  /**
   * The `talkSessionId` of a previous session on this server that the caller is replacing after a
   * dropped connection. When it is still leased, it is stopped instead of refusing the new one.
   */
  readonly resumeTalkSessionId?: string | undefined;
  readonly isBusy?: () => Promise<boolean> | boolean;
  readonly onRun: () => void;
  readonly onAcknowledgment: () => void;
  /** Final transcript lines: the user's heard turn and the reply text spoken back. */
  readonly onTranscript?: (entry: NamedTalkTranscriptEntry) => void;
  readonly submit: (
    operation: string,
    text: string,
    onRun: (runId: string, messageId: string) => void,
    signal: AbortSignal,
    onText?: (delta: { runId: string; messageId: string; sequence: number; text: string }) => void,
    completedResultOnly?: boolean,
    onAccepted?: () => void,
    onProgress?: (progress: { runId: string; sequence: number; milestone: string }) => void,
  ) => Promise<{ text: string; status: string }>;
  readonly ended: () => void;
  readonly audit: (event: string, details: Record<string, string>) => void;
  /** Stops a task the worker named from the latest `now` map. Rejects when it cannot. */
  readonly interruptTask?: (task: {
    readonly threadId: string;
    readonly runId: string;
    readonly turnId: string;
  }) => Promise<void>;
  /** An exchange the worker answered itself, without a thread turn. */
  readonly onLocalTurn?: (exchange: NamedTalkLocalTurn) => void;
}

const NAMED_TALK_LOCAL_ROUTES = ["answer", "command", "recall"] as const;

export interface NamedTalkLocalTurn {
  readonly turnId: string;
  readonly route: (typeof NAMED_TALK_LOCAL_ROUTES)[number];
  readonly text: string;
  readonly answer: string;
}

export interface NamedTalkTranscriptEntry {
  readonly role: "user" | "assistant";
  readonly id: string;
  readonly text: string;
}

/** Zero means disabled; anything else is clamped to at least one millisecond. */
const isFrameId = (value: unknown): value is string =>
  typeof value === "string" && /^[a-zA-Z0-9:_-]{1,128}$/.test(value);

export function resolveNamedTalkTimeoutMs(value: number): number {
  return value === 0 ? 0 : Math.max(1, value);
}

export function makeNamedTalkOpener(
  clients = (url: string, key: string, secret: string) =>
    ({
      dispatch: new AgentDispatchClient(url, key, secret, { requestTimeout: 5 }),
      rooms: new RoomServiceClient(url, key, secret, { requestTimeout: 5 }),
    }) as {
      dispatch: Pick<AgentDispatchClient, "createDispatch">;
      rooms: Pick<RoomServiceClient, "deleteRoom">;
    },
  defaults?: {
    readonly idleTimeoutMs?: number;
    readonly maxLifetimeMs?: number;
  },
) {
  type Lease = {
    stop: () => Promise<void>;
    interrupt: () => void;
    setVoice?: (voice: GeminiLiveVoiceSetting) => void;
    speechMode: NamedTalkSpeechMode;
    publishNowMap?: (map: NowMapPayload, builtAt: number) => void;
    talkSessionId?: string;
    inputTrack: string;
    outputTrack: string;
    token: string;
  };
  let handoff: ((next: NamedTalkInput) => Promise<Lease>) | undefined;
  let leased = false;
  let active: { readonly id: string; readonly preempt: () => Promise<void> } | undefined;
  return async function openNamedTalk(initial: NamedTalkInput): Promise<Lease> {
    let input = initial;
    if (handoff) return handoff(input);
    if (input.clusterBind && (!input.sharedOwnerId || !isPrivateVoiceAddress(input.clusterBind))) {
      throw new NamedTalkStartupError({ stage: "config", reason: "config" });
    }
    if (input.sharedOwnerId && input.resumeTalkSessionId !== undefined) {
      throw new NamedTalkStartupError({ stage: "named-dispatch", reason: "concurrent-session" });
    }
    if (
      leased &&
      active !== undefined &&
      !input.sharedOwnerId &&
      input.resumeTalkSessionId !== undefined &&
      input.resumeTalkSessionId === active.id
    ) {
      input.audit("resume-preempt", { previousTalkSessionId: active.id });
      await active.preempt();
    }
    if (leased) {
      throw new NamedTalkStartupError({ stage: "named-dispatch", reason: "concurrent-session" });
    }
    const expectedSpeechMode: NamedTalkSpeechMode = input.expectedSpeechMode ?? "gemini-live";
    const geminiApiKey = input.geminiApiKey?.trim() ?? "";
    const initialGeminiVoice = input.geminiVoice?.trim() ?? "";
    if (
      !/^[a-f0-9]{64}$/.test(input.workerKey) ||
      !NodePath.isAbsolute(input.directory) ||
      (!input.clusterBind &&
        expectedSpeechMode === "gemini-live" &&
        !isValidGeminiLiveApiKey(geminiApiKey)) ||
      (initialGeminiVoice !== "" && !isValidGeminiLiveVoice(initialGeminiVoice))
    ) {
      throw new NamedTalkStartupError({ stage: "config", reason: "config" });
    }
    const idleTimeoutMs = resolveNamedTalkTimeoutMs(
      input.idleTimeoutMs ?? defaults?.idleTimeoutMs ?? NAMED_TALK_IDLE_TIMEOUT_MS,
    );
    const maxLifetimeMs = resolveNamedTalkTimeoutMs(
      input.maxLifetimeMs ?? defaults?.maxLifetimeMs ?? NAMED_TALK_MAX_LIFETIME_MS,
    );
    leased = true;
    const correlationId = NodeCrypto.randomUUID();
    const room = `t3-talk-${correlationId}`;
    const socketPath = NodePath.join(input.directory, correlationId);
    const browserIdentity = `talk-${correlationId}`;
    let connection: NodeNet.Socket | undefined;
    let network: ReturnType<typeof clients> | undefined;
    let dispatched = false;
    let stage: NamedTalkStartupError["stage"] = "config";
    let failureReason: NamedTalkStartupError["reason"] | undefined;
    let ready = false;
    let speechMode: NamedTalkSpeechMode = expectedSpeechMode;
    let stopped = false;
    let endedNotified = false;
    let closing: Promise<void> | undefined;
    let turn: AbortController | undefined;
    let idleTimer: ReturnType<typeof setTimeout> | undefined;
    let maxLifetimeTimer: ReturnType<typeof setTimeout> | undefined;
    let ordinal = 0;
    const heard = new Set<string>();
    const spoken = new RecentSpeech();
    let nowVersion = 0;
    let lastNowContent: string | undefined;
    let nowTasks: NowMapPayload["tasks"] = [];
    const candidates = new Set<NodeNet.Socket>();
    const workerReady = Promise.withResolvers<void>();
    void workerReady.promise.catch(() => undefined);
    const send = (event: object) => connection?.write(JSON.stringify(event) + "\n");
    const audit = (event: string, details: Record<string, string> = {}) =>
      input.audit(event, {
        ...details,
        correlationId,
        room,
        environmentId: input.environmentId,
        threadId: input.threadId,
      });
    const notifyEnded = () => {
      if (endedNotified) return;
      endedNotified = true;
      input.ended();
    };
    const clearTimers = () => {
      if (idleTimer !== undefined) {
        clearTimeout(idleTimer);
        idleTimer = undefined;
      }
      if (maxLifetimeTimer !== undefined) {
        clearTimeout(maxLifetimeTimer);
        maxLifetimeTimer = undefined;
      }
    };
    const disarmIdleTimer = () => {
      if (idleTimer !== undefined) {
        clearTimeout(idleTimer);
        idleTimer = undefined;
      }
    };
    const armIdleTimer = () => {
      disarmIdleTimer();
      if (stopped || !ready || turn || idleTimeoutMs === 0) return;
      // oxlint-disable-next-line effecttsgo/global-timers -- Plain async Node net server session idle timer.
      idleTimer = setTimeout(() => {
        idleTimer = undefined;
        if (stopped || turn) return;
        const finalizeIdleTimeout = () => {
          if (stopped || turn) return;
          audit("idle-timeout", { idleTimeoutMs: String(idleTimeoutMs) });
          void stop().finally(notifyEnded);
        };
        if (!input.isBusy) {
          finalizeIdleTimeout();
          return;
        }
        void Promise.resolve(input.isBusy())
          .then((busy) => {
            if (stopped || turn) return;
            if (busy) {
              audit("idle-timeout-deferred", { reason: "thread-busy" });
              armIdleTimer();
              return;
            }
            finalizeIdleTimeout();
          })
          .catch(() => {
            finalizeIdleTimeout();
          });
      }, idleTimeoutMs);
    };
    const armMaxLifetimeTimer = () => {
      if (maxLifetimeTimer !== undefined || stopped || maxLifetimeMs === 0) return;
      // oxlint-disable-next-line effecttsgo/global-timers -- Plain async Node net server session max-lifetime timer.
      maxLifetimeTimer = setTimeout(() => {
        maxLifetimeTimer = undefined;
        if (stopped) return;
        audit("max-lifetime-timeout", { maxLifetimeMs: String(maxLifetimeMs) });
        void stop().finally(notifyEnded);
      }, maxLifetimeMs);
    };
    const interrupt = () => {
      turn?.abort();
      send({ type: "interrupt" });
      if (!turn) armIdleTimer();
    };
    const publishNowMap = (map: NowMapPayload, builtAt: number) => {
      if (stopped || !ready) return;
      const content = nowMapContentKey(map);
      if (content === lastNowContent) return;
      lastNowContent = content;
      nowTasks = map.tasks;
      send({ type: "now", version: ++nowVersion, builtAt, ...map });
    };
    const setVoice = (voice: GeminiLiveVoiceSetting) => {
      if (stopped || !ready) return;
      if (voice !== "" && !isValidGeminiLiveVoice(voice)) return;
      send({ type: "voice", voice });
      audit("voice-changed", { geminiVoice: voice || "default" });
    };
    const accept = (socket: NodeNet.Socket) => {
      if (stopped || connection || candidates.size >= 4) return void socket.destroy();
      candidates.add(socket);
      socket.on("error", () => socket.destroy());
      socket.on("close", () => {
        candidates.delete(socket);
        if (connection !== socket) return;
        turn?.abort();
        workerReady.reject(new Error("Named Talk worker disconnected."));
        if (ready && !stopped) {
          void stop().finally(notifyEnded);
        }
      });
      let buffer = "";
      socket.setEncoding("utf8").on("data", (chunk: string) => {
        buffer += chunk;
        if (buffer.length > 16384) return void socket.destroy();
        let boundary: number;
        while ((boundary = buffer.indexOf("\n")) >= 0) {
          const line = buffer.slice(0, boundary);
          buffer = buffer.slice(boundary + 1);
          try {
            const frame = JSON.parse(line);
            if (!connection) {
              if (
                frame.type !== "claim" ||
                frame.room !== room ||
                frame.protocol !== NAMED_TALK_PROTOCOL ||
                frame.environmentId !== input.environmentId ||
                frame.threadId !== input.threadId ||
                typeof frame.key !== "string" ||
                !/^[a-f0-9]{64}$/.test(frame.key) ||
                !NodeCrypto.timingSafeEqual(Buffer.from(frame.key), Buffer.from(input.workerKey))
              ) {
                audit("worker-auth-rejected");
                return void socket.destroy();
              }
              connection = socket;
              audit("worker-authenticated");
              send({
                type: "grant",
                browserIdentity,
                environmentId: input.environmentId,
                threadId: input.threadId,
                modelSelection: input.modelSelection,
                title: input.title,
                ...(!input.clusterBind && expectedSpeechMode === "gemini-live"
                  ? { geminiApiKey }
                  : {}),
                ...(expectedSpeechMode === "gemini-live" && initialGeminiVoice !== ""
                  ? { geminiVoice: initialGeminiVoice }
                  : {}),
              });
              continue;
            }
            if (socket !== connection) return void socket.destroy();
            if (!ready && frame.type === "ready") {
              const announcedMode: NamedTalkSpeechMode | null =
                typeof frame.speechMode === "string"
                  ? parseNamedTalkSpeechMode(frame.speechMode)
                  : null;
              if (announcedMode === null || announcedMode !== expectedSpeechMode) {
                failureReason = "speech-mode-mismatch";
                audit("worker-speech-mode-rejected", {
                  expectedSpeechMode,
                  actualSpeechMode: announcedMode ?? "invalid",
                });
                workerReady.reject(new Error("Named Talk worker speech mode rejected."));
                return void socket.destroy();
              }
              speechMode = announcedMode;
              ready = true;
              armMaxLifetimeTimer();
              armIdleTimer();
              workerReady.resolve();
              continue;
            }
            if (frame.type === "interrupt") {
              turn?.abort();
              if (!turn) armIdleTimer();
              continue;
            }
            if (
              ready &&
              frame.type === "command" &&
              frame.action === "interrupt-task" &&
              isFrameId(frame.turnId) &&
              isFrameId(frame.threadId) &&
              isFrameId(frame.runId)
            ) {
              const commandTurnId: string = frame.turnId;
              const known = nowTasks.some(
                (task) => task.threadId === frame.threadId && task.runId === frame.runId,
              );
              audit("task-command", {
                action: "interrupt-task",
                taskThreadId: frame.threadId,
                runId: frame.runId,
                known: String(known),
              });
              if (!known || !input.interruptTask) {
                send({ type: "command-result", turnId: commandTurnId, ok: false });
                continue;
              }
              void input
                .interruptTask({
                  threadId: frame.threadId,
                  runId: frame.runId,
                  turnId: commandTurnId,
                })
                .then(
                  () => true,
                  () => false,
                )
                .then((ok) => {
                  if (!stopped) send({ type: "command-result", turnId: commandTurnId, ok });
                });
              continue;
            }
            if (
              ready &&
              frame.type === "local-turn" &&
              isFrameId(frame.turnId) &&
              (NAMED_TALK_LOCAL_ROUTES as ReadonlyArray<unknown>).includes(frame.route) &&
              typeof frame.text === "string" &&
              frame.text.length <= 4000 &&
              typeof frame.answer === "string" &&
              frame.answer.length <= 4000
            ) {
              const exchange: NamedTalkLocalTurn = {
                turnId: frame.turnId,
                route: frame.route,
                text: frame.text,
                answer: frame.answer,
              };
              input.onTranscript?.({ role: "user", id: exchange.turnId, text: exchange.text });
              if (exchange.answer !== "") {
                spoken.note(exchange.answer);
                input.onTranscript?.({
                  role: "assistant",
                  id: `${exchange.turnId}-answer`,
                  text: exchange.answer,
                });
              }
              input.onLocalTurn?.(exchange);
              audit("local-turn", { route: exchange.route });
              if (!turn) armIdleTimer();
              continue;
            }
            if (
              frame.type !== "turn" ||
              !ready ||
              typeof frame.text !== "string" ||
              frame.text.length > 4000
            ) {
              return void socket.destroy();
            }
            const turnId = frame.turnId;
            if (speechMode === "gemini-live") {
              if (
                typeof turnId !== "string" ||
                !/^[a-zA-Z0-9:_-]{1,128}$/.test(turnId) ||
                heard.has(turnId) ||
                heard.size >= 4096
              )
                return void socket.destroy();
              heard.add(turnId);
            }
            // Superbot's own reply leaking back through the mic must not become a new turn.
            if (spoken.isEcho(frame.text)) {
              audit("echo-suppressed", { textLength: String(frame.text.length) });
              send({ type: "result", status: "ignored", turnId, text: "" });
              continue;
            }
            if (turn) return void socket.destroy();
            if (frame.effort === "light" || frame.effort === "heavy") {
              audit("turn-effort", { effort: frame.effort });
            }
            input.onTranscript?.({
              role: "user",
              id: typeof turnId === "string" ? turnId : `${correlationId}-${ordinal + 1}`,
              text: frame.text,
            });
            let boundRunId: string | undefined;
            const operation = `${correlationId}-${++ordinal}`;
            const active = new AbortController();
            turn = active;
            disarmIdleTimer();
            let announced = false;
            void input
              .submit(
                operation,
                frame.text,
                (runId, messageId) => {
                  boundRunId = runId;
                  audit("run", { runId, messageId, operation });
                  if (!active.signal.aborted && speechMode === "fixture") input.onRun();
                  if (!stopped) send({ type: "run", runId, messageId, turnId });
                },
                active.signal,
                speechMode === "google-split"
                  ? (delta) => {
                      if (stopped || active.signal.aborted) return;
                      if (!announced) {
                        announced = true;
                        input.onRun();
                      }
                      send({ type: "delta", ...delta });
                    }
                  : undefined,
                speechMode === "gemini-live",
                speechMode === "gemini-live"
                  ? () => {
                      if (stopped || active.signal.aborted) return;
                      input.onAcknowledgment();
                      send({ type: "accepted", turnId });
                      audit("utterance-accepted", { operation });
                    }
                  : undefined,
                speechMode === "gemini-live"
                  ? (progress) => {
                      if (stopped || active.signal.aborted || progress.runId !== boundRunId) return;
                      send({
                        type: "progress",
                        runId: progress.runId,
                        turnId,
                        sequence: progress.sequence,
                        milestone: progress.milestone,
                      });
                    }
                  : undefined,
              )
              .then(
                (result) => {
                  if (stopped) return;
                  if (
                    speechMode === "gemini-live" &&
                    !active.signal.aborted &&
                    result.status === "completed" &&
                    result.text
                  ) {
                    input.onRun();
                    spoken.note(result.text);
                    input.onTranscript?.({
                      role: "assistant",
                      id: boundRunId ?? operation,
                      text: result.text,
                    });
                  }
                  send({
                    type: "result",
                    ...result,
                    runId: boundRunId,
                    turnId,
                    text: active.signal.aborted ? "" : result.text,
                  });
                },
                () => {
                  if (!stopped) send({ type: "rejected" });
                },
              )
              .finally(() => {
                turn = undefined;
                if (!stopped) armIdleTimer();
              });
          } catch {
            socket.destroy();
            return;
          }
        }
      });
    };
    let server: NodeNet.Server | undefined;
    const stop = () =>
      (closing ??= (async () => {
        stopped = true;
        clearTimers();
        turn?.abort();
        for (const socket of candidates) socket.destroy();
        if (server?.listening) await new Promise<void>((resolve) => server?.close(() => resolve()));
        if (!input.clusterBind) await NodeFSP.unlink(socketPath).catch(() => undefined);
        handoff = undefined;
        if (dispatched) {
          try {
            await network?.rooms.deleteRoom(room);
            audit("closed");
          } catch {
            audit("cleanup-failed");
          }
        }
        if (active?.id === correlationId) active = undefined;
        leased = false;
      })());
    active = { id: correlationId, preempt: () => stop().finally(notifyEnded) };
    const deadline = AbortSignal.any([input.signal, AbortSignal.timeout(10000)]);
    const onAbort = () => workerReady.reject(new Error("Named Talk worker unavailable."));
    deadline.addEventListener("abort", onAbort, { once: true });
    try {
      if (input.clusterBind) {
        const [ca, cert, key] = await Promise.all(
          ["ca.crt", "tls.crt", "tls.key"].map((name) =>
            NodeFSP.readFile(NodePath.join(input.directory, name)),
          ),
        );
        if (!ca || !cert || !key) throw new Error("Missing cluster TLS identity");
        const remote = NodeTls.createServer(
          {
            ca,
            cert,
            key,
            requestCert: true,
            rejectUnauthorized: true,
            minVersion: "TLSv1.3",
            handshakeTimeout: 5000,
          },
          (socket) => {
            if (
              !socket.authorized ||
              NodeTls.checkServerIdentity("kilne-voice-worker", socket.getPeerCertificate())
            )
              return void socket.destroy();
            accept(socket);
          },
        );
        server = remote;
        remote.maxConnections = 4;
        await new Promise<void>((resolve, reject) => {
          remote.once("error", reject);
          remote.listen({ port: 9443, host: initial.clusterBind!, exclusive: true }, resolve);
        });
      } else {
        await NodeFSP.mkdir(input.directory, { mode: 0o700 }).catch(
          (error: NodeJS.ErrnoException) => {
            if (error.code !== "EEXIST") throw error;
          },
        );
        const directory = await NodeFSP.lstat(input.directory);
        if (
          !directory.isDirectory() ||
          directory.uid !== process.getuid?.() ||
          (directory.mode & 0o777) !== 0o700 ||
          socketPath.length >= 104
        ) {
          throw new Error("Named Talk requires a short private worker directory.");
        }
        deadline.throwIfAborted();
        const local = NodeNet.createServer(accept);
        server = local;
        await new Promise<void>((resolve, reject) => {
          local.once("error", reject);
          local.listen(socketPath, resolve);
        });
        await NodeFSP.chmod(socketPath, 0o600);
      }
      deadline.throwIfAborted();
      const endpoint = new URL(input.url);
      endpoint.protocol = endpoint.protocol === "wss:" ? "https:" : "http:";
      network = clients(endpoint.origin, input.apiKey, input.apiSecret);
      stage = "named-dispatch";
      dispatched = true;
      const dispatch = await network.dispatch.createDispatch(
        room,
        input.clusterBind ? "kilne-cluster-" + input.environmentId : NAMED_TALK_AGENT,
        {
          metadata: JSON.stringify({
            protocol: NAMED_TALK_PROTOCOL,
            correlationId,
            environmentId: input.environmentId,
            threadId: input.threadId,
          }),
        },
      );
      audit("dispatched", {
        agent: input.clusterBind ? "kilne-cluster-" + input.environmentId : NAMED_TALK_AGENT,
        dispatchId: dispatch.id,
      });
      stage = "named-worker-auth";
      deadline.throwIfAborted();
      await workerReady.promise;
      if (connection?.destroyed) throw new Error("Named Talk worker unavailable.");
      audit("ready", { speechMode });
      let generation = correlationId;
      const issue = async (next: NamedTalkInput): Promise<Lease> => {
        const expected = generation;
        const nowSeconds = await next.nowSeconds();
        next.signal.throwIfAborted();
        if (stopped || generation !== expected)
          throw new NamedTalkStartupError({
            stage: "named-dispatch",
            reason: "concurrent-session",
          });
        const previous = input;
        input = next;
        // LiveKit admits one publisher per identity. Rotate the control lease separately.
        if (previous !== next) generation = NodeCrypto.randomUUID();
        const ticket = generation;
        if (previous !== next) (previous.onHandoff ?? previous.ended)();
        return {
          stop: () => (ticket === generation ? stop() : Promise.resolve()),
          interrupt: () => {
            if (ticket === generation) interrupt();
          },
          setVoice: (voice) => {
            if (ticket === generation) setVoice(voice);
          },
          publishNowMap: (map, builtAt) => {
            if (ticket === generation) publishNowMap(map, builtAt);
          },
          speechMode,
          talkSessionId: ticket,
          inputTrack: LIVEKIT_VOICE_INPUT_TRACK,
          outputTrack: "roomio_audio",
          token: mintLiveKitAccessToken({
            apiKey: initial.apiKey,
            apiSecret: initial.apiSecret,
            room,
            identity: browserIdentity,
            nowSeconds,
            ttlSeconds: 60,
          }),
        };
      };
      const lease = await issue(input);
      if (input.sharedOwnerId)
        handoff = async (next) => {
          if (
            next.sharedOwnerId !== input.sharedOwnerId ||
            next.environmentId !== input.environmentId ||
            next.threadId !== input.threadId ||
            next.url !== input.url ||
            next.clusterBind !== input.clusterBind ||
            (next.resumeTalkSessionId !== undefined && next.resumeTalkSessionId !== generation)
          ) {
            throw new NamedTalkStartupError({
              stage: "named-dispatch",
              reason: "concurrent-session",
            });
          }
          return issue(next);
        };
      return lease;
    } catch {
      const reason: NamedTalkStartupError["reason"] =
        failureReason ??
        (stage === "config"
          ? "config"
          : stage === "named-dispatch"
            ? "dispatch-failed"
            : "worker-auth");
      audit("startup-failed", { stage, reason });
      await stop();
      throw new NamedTalkStartupError({ stage, reason });
    } finally {
      deadline.removeEventListener("abort", onAbort);
    }
  };
}
