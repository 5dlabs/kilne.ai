// oxlint-disable effecttsgo/node-builtin-import -- Dev loopback Tailscale HTTP/socket proxy with native Node sockets and CLI probes.
// Dev-only loopback hop behind Tailscale Serve for the three Named Talk paths. It admits only the
// node owner's tailscaled-forwarded HTTPS requests, drops forwarding headers, and adds the
// attestation of the server's operator-configured proxy ingress; the server still checks
// session, DPoP and grant.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeHttp from "node:http";
import type * as NodeStream from "node:stream";

type IncomingHttpHeaders = NodeHttp.IncomingHttpHeaders;
type Duplex = NodeStream.Duplex;

export const TAILSCALE_TALK_ENROLL_PATH = "/api/auth/named-talk/enroll";
export const TAILSCALE_TALK_MINT_PATH = "/api/auth/websocket-ticket/voice-named-talk";
export const TAILSCALE_TALK_SOCKET_PATH = "/ws/voice-realtime";
export const TAILSCALE_TALK_PATHS = [
  TAILSCALE_TALK_ENROLL_PATH,
  TAILSCALE_TALK_MINT_PATH,
  TAILSCALE_TALK_SOCKET_PATH,
] as const;
/** Serve must use 443: the server's Named Talk host, Origin and DPoP URL checks assume it. */
const TAILSCALE_TALK_SERVE_PORT = 443;
export const DEFAULT_TAILSCALE_TALK_INGRESS_PORT = 13775;
export const TAILSCALE_TALK_ATTESTATION_SECRET_KEY = "dev-named-talk-tailscale-ingress-attestation";

const ATTESTATION_HEADER = "x-t3-named-talk-ingress";
const MAX_BODY_BYTES = 4_096;
const MAX_SOCKET_PATH_LENGTH = 12_000;
const LOOPBACK_REMOTE_ADDRESSES = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);
const MAGIC_DNS_NAME = /^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+ts\.net$/;
const REQUEST_HEADERS = [
  "authorization",
  "dpop",
  "accept",
  "content-type",
  "origin",
  "user-agent",
  "sec-websocket-key",
  "sec-websocket-version",
  "sec-websocket-protocol",
] as const;
const RESPONSE_HEADERS = [
  "content-type",
  "content-length",
  "cache-control",
  "www-authenticate",
  "dpop-nonce",
  "retry-after",
] as const;
const UPGRADE_RESPONSE_HEADERS = ["sec-websocket-accept", "sec-websocket-protocol"] as const;

export interface TailscaleTalkIngressOptions {
  /** This node's MagicDNS name, without the trailing dot. */
  readonly publicHost: string;
  /** Login of the tailnet user that owns this node; only that user's devices may Talk. */
  readonly ownerLogin: string;
  readonly attestation: string;
  readonly upstreamPort: number;
}

export interface TailscaleSelfIdentity {
  readonly magicDnsName: string;
  readonly ownerLogin: string;
}

export const tailscaleTalkAttestationSha256 = (attestation: string): string =>
  NodeCrypto.createHash("sha256").update(attestation).digest("hex");

export function normalizeMagicDnsName(raw: string | null | undefined): string | null {
  const name = (raw ?? "").trim().toLowerCase().replace(/\.$/, "");
  return MAGIC_DNS_NAME.test(name) ? name : null;
}

/**
 * Reads this node's MagicDNS name and owner from `tailscale status --json`. Tagged nodes have no
 * human owner, so they are refused rather than letting any tailnet member Talk.
 */
export function parseTailscaleSelfIdentity(status: unknown): TailscaleSelfIdentity | null {
  if (typeof status !== "object" || status === null) return null;
  const record = status as {
    readonly Self?: {
      readonly DNSName?: unknown;
      readonly UserID?: unknown;
      readonly Tags?: unknown;
    };
    readonly User?: Record<string, { readonly LoginName?: unknown } | undefined>;
  };
  const self = record.Self;
  if (!self || (Array.isArray(self.Tags) && self.Tags.length > 0)) return null;
  const magicDnsName = normalizeMagicDnsName(
    typeof self.DNSName === "string" ? self.DNSName : undefined,
  );
  // Tailscale user IDs exceed 2^53, so JSON.parse rounds them; compare keys after the same rounding.
  const userId = typeof self.UserID === "number" ? self.UserID : Number(self.UserID);
  const owners = Object.entries(record.User ?? {}).filter(
    ([key]) => Number.isFinite(userId) && Number(key) === userId,
  );
  const login = owners.length === 1 ? owners[0]?.[1]?.LoginName : undefined;
  if (magicDnsName === null || typeof login !== "string" || login.trim() === "") return null;
  return { magicDnsName, ownerLogin: login.trim() };
}

export type TailscaleTalkIngressDecision =
  | { readonly ok: true; readonly pathname: string }
  | { readonly ok: false; readonly status: 400 | 401 | 403 | 404; readonly reason: string };

const header = (headers: IncomingHttpHeaders, name: string): string | undefined => {
  const value = headers[name];
  return typeof value === "string" ? value : undefined;
};

export function evaluateTailscaleTalkIngressRequest(
  request: {
    readonly method: string | undefined;
    readonly url: string | undefined;
    readonly headers: IncomingHttpHeaders;
    readonly remoteAddress: string | undefined;
    readonly upgrade: boolean;
  },
  options: Pick<TailscaleTalkIngressOptions, "publicHost" | "ownerLogin">,
): TailscaleTalkIngressDecision {
  if (!LOOPBACK_REMOTE_ADDRESSES.has(request.remoteAddress ?? "")) {
    return { ok: false, status: 403, reason: "non-loopback-peer" };
  }
  // tailscaled sets Host to the name the client dialed; 443 carries no port.
  if (header(request.headers, "host")?.toLowerCase() !== options.publicHost) {
    return { ok: false, status: 404, reason: "untrusted-host" };
  }
  if (header(request.headers, "x-forwarded-proto") !== "https") {
    return { ok: false, status: 403, reason: "unencrypted-ingress" };
  }
  // Serve replaces any client-supplied Tailscale-User-* header with the verified peer identity.
  if (header(request.headers, "tailscale-user-login") !== options.ownerLogin) {
    return { ok: false, status: 403, reason: "non-owner-peer" };
  }
  const rawUrl = request.url ?? "";
  if (!rawUrl.startsWith("/") || rawUrl.startsWith("//")) {
    return { ok: false, status: 400, reason: "invalid-path" };
  }
  if (request.upgrade) {
    if (request.method !== "GET" || rawUrl.length > MAX_SOCKET_PATH_LENGTH) {
      return { ok: false, status: 400, reason: "invalid-upgrade" };
    }
    const url = new URL(rawUrl, "http://ingress.invalid");
    const names = [...url.searchParams.keys()];
    if (
      url.pathname !== TAILSCALE_TALK_SOCKET_PATH ||
      names.length !== 2 ||
      new Set(names).size !== 2 ||
      !url.searchParams.get("wsTicket") ||
      !url.searchParams.get("dpop")
    ) {
      return { ok: false, status: 400, reason: "invalid-upgrade" };
    }
    return { ok: true, pathname: url.pathname };
  }
  if (
    request.method !== "POST" ||
    (rawUrl !== TAILSCALE_TALK_ENROLL_PATH && rawUrl !== TAILSCALE_TALK_MINT_PATH)
  ) {
    return { ok: false, status: 404, reason: "unknown-route" };
  }
  if (!header(request.headers, "authorization") || !header(request.headers, "dpop")) {
    return { ok: false, status: 401, reason: "missing-credentials" };
  }
  return { ok: true, pathname: rawUrl };
}

/** Only allow-listed client headers pass; every forwarding and Tailscale header is dropped. */
export function buildTailscaleTalkUpstreamHeaders(
  headers: IncomingHttpHeaders,
  options: Pick<TailscaleTalkIngressOptions, "publicHost" | "attestation">,
): Record<string, string> {
  const upstream: Record<string, string> = {
    host: options.publicHost,
    "x-forwarded-host": options.publicHost,
    "x-forwarded-proto": "https",
    [ATTESTATION_HEADER]: options.attestation,
  };
  for (const name of REQUEST_HEADERS) {
    const value = header(headers, name);
    if (value !== undefined) upstream[name] = value;
  }
  return upstream;
}

const pickHeaders = (headers: IncomingHttpHeaders, names: ReadonlyArray<string>) =>
  Object.fromEntries(
    names.flatMap((name) => {
      const value = headers[name];
      return value === undefined ? [] : [[name, value]];
    }),
  );

function refuse(res: NodeHttp.ServerResponse, status: number) {
  res.writeHead(status, { "cache-control": "no-store", connection: "close" });
  res.end();
}

function refuseUpgrade(socket: Duplex, status: number) {
  const text = status === 401 ? "Unauthorized" : status === 403 ? "Forbidden" : "Bad Request";
  socket.end(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
}

export function createTailscaleTalkIngressServer(
  options: TailscaleTalkIngressOptions,
  onRefused?: (reason: string) => void,
): NodeHttp.Server {
  const server = NodeHttp.createServer(
    { requestTimeout: 15_000, headersTimeout: 8_000, maxHeaderSize: 16_384 },
    (req: NodeHttp.IncomingMessage, res: NodeHttp.ServerResponse) => {
      const decision = evaluateTailscaleTalkIngressRequest(
        {
          method: req.method,
          url: req.url,
          headers: req.headers,
          remoteAddress: req.socket.remoteAddress,
          upgrade: false,
        },
        options,
      );
      if (!decision.ok) {
        onRefused?.(decision.reason);
        return refuse(res, decision.status);
      }
      const chunks: Array<Buffer> = [];
      let bytes = 0;
      let refused = false;
      req.on("error", () => res.destroy());
      req.on("data", (chunk: Buffer) => {
        if (refused) return;
        bytes += chunk.length;
        if (bytes > MAX_BODY_BYTES) {
          refused = true;
          refuse(res, 413);
        } else chunks.push(chunk);
      });
      req.on("end", () => {
        if (refused) return;
        const body = Buffer.concat(chunks);
        const upstream = NodeHttp.request(
          {
            host: "127.0.0.1",
            port: options.upstreamPort,
            method: "POST",
            path: decision.pathname,
            headers: {
              ...buildTailscaleTalkUpstreamHeaders(req.headers, options),
              "content-length": String(body.byteLength),
            },
            timeout: 12_000,
          },
          (reply) => {
            res.writeHead(reply.statusCode ?? 502, pickHeaders(reply.headers, RESPONSE_HEADERS));
            reply.pipe(res);
          },
        );
        upstream.on("timeout", () => upstream.destroy());
        upstream.on("error", () => (res.headersSent ? res.destroy() : refuse(res, 502)));
        res.on("close", () => upstream.destroy());
        upstream.end(body);
      });
    },
  );
  server.maxConnections = 32;
  server.on("upgrade", (req: NodeHttp.IncomingMessage, socket: Duplex, head: Buffer) => {
    socket.on("error", () => {});
    const decision = evaluateTailscaleTalkIngressRequest(
      {
        method: req.method,
        url: req.url,
        headers: req.headers,
        remoteAddress: req.socket.remoteAddress,
        upgrade: true,
      },
      options,
    );
    if (!decision.ok) {
      onRefused?.(decision.reason);
      return refuseUpgrade(socket, decision.status === 404 ? 400 : decision.status);
    }
    const upstream = NodeHttp.request({
      host: "127.0.0.1",
      port: options.upstreamPort,
      method: "GET",
      path: req.url,
      headers: {
        ...buildTailscaleTalkUpstreamHeaders(req.headers, options),
        connection: "Upgrade",
        upgrade: "websocket",
      },
      timeout: 12_000,
    });
    upstream.on("upgrade", (reply, peer: Duplex, upstreamHead: Buffer) => {
      if (socket.destroyed) return void peer.destroy();
      upstream.setTimeout(0);
      const lines = [
        "HTTP/1.1 101 Switching Protocols",
        "Upgrade: websocket",
        "Connection: Upgrade",
      ];
      for (const name of UPGRADE_RESPONSE_HEADERS) {
        const value = reply.headers[name];
        if (typeof value === "string") lines.push(`${name}: ${value}`);
      }
      socket.write(`${lines.join("\r\n")}\r\n\r\n`);
      if (upstreamHead.length > 0) socket.write(upstreamHead);
      if (head.length > 0) peer.write(head);
      peer.on("error", () => socket.destroy());
      socket.on("close", () => peer.destroy());
      peer.on("close", () => socket.destroy());
      peer.pipe(socket);
      socket.pipe(peer);
    });
    upstream.on("response", (reply) => {
      reply.resume();
      const status = reply.statusCode ?? 502;
      socket.end(
        `HTTP/1.1 ${status} ${reply.statusMessage ?? ""}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`,
      );
    });
    upstream.on("timeout", () => upstream.destroy());
    upstream.on("error", () => refuseUpgrade(socket, 400));
    upstream.end();
  });
  return server;
}

export const tailscaleTalkServeArgs = (path: string, ingressPort: number): Array<string> => [
  "serve",
  "--bg",
  `--https=${TAILSCALE_TALK_SERVE_PORT}`,
  `--set-path=${path}`,
  `http://127.0.0.1:${ingressPort}${path}`,
];

export const tailscaleTalkServeOffArgs = (path: string): Array<string> => [
  "serve",
  `--https=${TAILSCALE_TALK_SERVE_PORT}`,
  `--set-path=${path}`,
  "off",
];

export type TalkServeHandlerState = "missing" | "ours" | "conflict";

/** Classifies each Talk path in `tailscale serve status --json` for this node's 443 listener. */
export function readTalkServeHandlerStates(
  serveStatus: unknown,
  publicHost: string,
  ingressPort: number,
): Record<(typeof TAILSCALE_TALK_PATHS)[number], TalkServeHandlerState> {
  const web =
    typeof serveStatus === "object" && serveStatus !== null
      ? (serveStatus as { readonly Web?: Record<string, { readonly Handlers?: unknown }> }).Web
      : undefined;
  const handlers = (web?.[`${publicHost}:${TAILSCALE_TALK_SERVE_PORT}`]?.Handlers ?? {}) as Record<
    string,
    { readonly Proxy?: unknown } | undefined
  >;
  const classify = (path: string): TalkServeHandlerState => {
    const handler = handlers[path];
    if (handler === undefined) return "missing";
    return handler.Proxy === `http://127.0.0.1:${ingressPort}${path}` ? "ours" : "conflict";
  };
  return {
    [TAILSCALE_TALK_ENROLL_PATH]: classify(TAILSCALE_TALK_ENROLL_PATH),
    [TAILSCALE_TALK_MINT_PATH]: classify(TAILSCALE_TALK_MINT_PATH),
    [TAILSCALE_TALK_SOCKET_PATH]: classify(TAILSCALE_TALK_SOCKET_PATH),
  };
}

export function runTailscale(
  args: ReadonlyArray<string>,
  executable = process.env.T3_TAILSCALE_BIN?.trim() || "tailscale",
): Promise<string> {
  return new Promise((resolve, reject) => {
    NodeChildProcess.execFile(
      executable,
      [...args],
      { timeout: 20_000, maxBuffer: 4 * 1024 * 1024 },
      (error, stdout) => (error ? reject(error) : resolve(stdout)),
    );
  });
}

export async function runTailscaleJson(args: ReadonlyArray<string>): Promise<unknown> {
  return JSON.parse(await runTailscale(args)) as unknown;
}
