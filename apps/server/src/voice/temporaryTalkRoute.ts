// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-date, effecttsgo/global-timers, effecttsgo/global-fetch -- Manages Node HTTP/WebSocket proxy sockets, connector child process, and expiry timers outside Effect.
// Node owns the actual socket and child handles so expiry can close them even without an active
// request fiber. The public-side probe never carries credentials.
// Dev-only temporary ingress. The normal server still authenticates pairing, sessions and Talk.
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeDnsPromises from "node:dns/promises";
import * as NodeHttp from "node:http";
import * as NodeHttps from "node:https";
import type * as NodeStream from "node:stream";

const QUICK_HOST = /^[a-z0-9-]+\.trycloudflare\.com$/;
const TALK = "/ws/voice-realtime";
const MINT = "/api/auth/websocket-ticket/voice-named-talk";
const ENROLL = "/api/auth/named-talk/enroll";
const OAUTH = "/oauth/token";
const ATTESTATION_HEADER = "x-t3-named-talk-ingress";
const MAX_START_MS = 35_000;
const PUBLIC_DNS_SERVERS = ["1.1.1.1", "1.0.0.1"];
const DNS_POLL_MS = 500;
const PROBE_RETRY_MS = 750;
const PROBE_ATTEMPT_TIMEOUT_MS = 3_500;
const HTTP_ROUTES = new Map([
  ["GET /.well-known/t3/environment", 0],
  ["GET /api/auth/session", 0],
  ["POST " + OAUTH, 8_192],
  ["POST /api/auth/websocket-ticket/rpc", 4_096],
  ["POST " + MINT, 4_096],
  ["POST " + ENROLL, 4_096],
]);
const HEADER_NAMES = [
  "authorization",
  "dpop",
  "accept",
  "content-type",
  "origin",
  "sec-websocket-key",
  "sec-websocket-version",
  "sec-websocket-protocol",
];
const RPC_QUERY = new Set([
  "wsTicket",
  "dpop",
  "clientSurface",
  "clientAppVersion",
  "clientDeviceType",
  "clientOs",
  "clientWebDeployment",
  "clientBrowser",
  "clientOsMajorVersion",
  "clientDeviceModel",
  "connectionMethod",
  "clientOwner",
  "clientDevice",
  "frameParts",
  "orchestrationProtocol",
  "clientCapabilities",
]);
const RESPONSE_HEADERS = [
  "content-type",
  "content-length",
  "www-authenticate",
  "dpop-nonce",
  "retry-after",
];
const digested = (value: string) => NodeCrypto.createHash("sha256").update(value).digest("hex");

export interface TemporaryTalkIngress {
  readonly version: 1;
  readonly allowedHosts: readonly [string];
  readonly ingressAttestationSha256: string;
}
interface Route {
  readonly id: string;
  readonly ownerSessionId: string;
  readonly expiresAt: number;
  readonly close: () => void;
  origin?: string;
  ingress?: TemporaryTalkIngress | undefined;
  credentialDigest?: string | undefined;
}

export function parseQuickTalkOrigin(output: string): string | undefined {
  const match = output.match(/https:\/\/([a-z0-9-]+\.trycloudflare\.com)(?=[\s|]|$)/);
  return match?.[1] && QUICK_HOST.test(match[1]) ? `https://${match[1]}` : undefined;
}

export function temporaryTalkAcceptsBootstrap(
  rawType: string | undefined,
  body: string,
  credentialDigest: string | undefined,
): boolean {
  if (credentialDigest === undefined || !/^[a-f0-9]{64}$/.test(credentialDigest)) return false;
  try {
    const contentType = rawType?.split(";")[0]?.trim().toLowerCase();
    const data: unknown =
      contentType === "application/json"
        ? JSON.parse(body)
        : contentType === "application/x-www-form-urlencoded"
          ? (() => {
              const params = new URLSearchParams(body);
              if (new Set(params.keys()).size !== [...params.keys()].length) return null;
              return Object.fromEntries(params);
            })()
          : null;
    if (!data || typeof data !== "object") return false;
    const record = data as Record<string, unknown>;
    return (
      record.grant_type === "urn:ietf:params:oauth:grant-type:token-exchange" &&
      record.subject_token_type === "urn:t3:params:oauth:token-type:environment-bootstrap" &&
      typeof record.subject_token === "string" &&
      NodeCrypto.timingSafeEqual(
        Buffer.from(digested(record.subject_token), "hex"),
        Buffer.from(credentialDigest, "hex"),
      )
    );
  } catch {
    return false;
  }
}

function reject(res: NodeHttp.ServerResponse, status = 404) {
  res.writeHead(status, { "cache-control": "no-store", connection: "close" });
  res.end();
}

export interface ResolvedProbeAddress {
  readonly address: string;
  readonly family: 4 | 6;
}

function waitAbortable(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

async function defaultResolvePublicHost(
  hostname: string,
  signal: AbortSignal,
): Promise<readonly ResolvedProbeAddress[]> {
  const resolver = new NodeDnsPromises.Resolver();
  resolver.setServers(PUBLIC_DNS_SERVERS);
  const cancel = () => resolver.cancel();
  signal.addEventListener("abort", cancel, { once: true });
  try {
    try {
      const ipv4 = await resolver.resolve4(hostname);
      if (ipv4.length > 0) return ipv4.map((address) => ({ address, family: 4 as const }));
    } catch (error) {
      const code = (error as NodeJS.ErrnoException | undefined)?.code;
      if (code !== "ENODATA") throw error;
    }
    const ipv6 = await resolver.resolve6(hostname);
    return ipv6.map((address) => ({ address, family: 6 as const }));
  } finally {
    signal.removeEventListener("abort", cancel);
  }
}

export async function waitForPublicDns(
  hostname: string,
  signal: AbortSignal,
  resolveHost: (
    hostname: string,
    signal: AbortSignal,
  ) => Promise<readonly ResolvedProbeAddress[]> = defaultResolvePublicHost,
  pollMs = DNS_POLL_MS,
): Promise<readonly ResolvedProbeAddress[] | undefined> {
  let transportErrors = 0;
  while (!signal.aborted) {
    try {
      const addresses = await resolveHost(hostname, signal);
      if (addresses.length > 0) return addresses;
    } catch (error) {
      if (signal.aborted) return undefined;
      const code = (error as NodeJS.ErrnoException | undefined)?.code;
      if (code === "ECANCELLED") return undefined;
      if (code !== "ENOTFOUND" && code !== "ENODATA") {
        transportErrors += 1;
        if (transportErrors >= 2) return undefined;
      }
    }
    await waitAbortable(pollMs, signal);
  }
  return undefined;
}

async function probeWithFetch(
  origin: string,
  path: string,
  nonce: string,
  signal: AbortSignal,
): Promise<boolean> {
  const response = await fetch(origin + path, { signal, redirect: "error" });
  if (!response.ok || Number(response.headers.get("content-length") ?? 0) > 128) {
    await response.body?.cancel();
    return false;
  }
  const reader = response.body?.getReader();
  if (!reader) return false;
  let value = "";
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      value += Buffer.from(next.value).toString("utf8");
      if (value.length > 128) return false;
    }
    return value === nonce;
  } finally {
    await reader.cancel().catch(() => {});
  }
}

function probeWithResolvedAddress(
  origin: string,
  path: string,
  nonce: string,
  resolved: ResolvedProbeAddress,
  signal: AbortSignal,
): Promise<boolean> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve(false);
      return;
    }
    const url = new URL(path, origin);
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      resolve(ok);
    };
    const req = NodeHttps.request(
      {
        protocol: "https:",
        hostname: url.hostname,
        port: url.port ? Number(url.port) : 443,
        path: url.pathname + url.search,
        method: "GET",
        servername: url.hostname,
        headers: { host: url.hostname },
        signal,
        lookup: (_hostname, options, callback) => {
          if (typeof options === "object" && options !== null && options.all) {
            callback(null, [{ address: resolved.address, family: resolved.family }]);
          } else {
            callback(null, resolved.address, resolved.family);
          }
        },
      },
      (res) => {
        const contentLength = Number(res.headers["content-length"] ?? 0);
        if (res.statusCode !== 200 || contentLength > 128) {
          res.resume();
          finish(false);
          return;
        }
        let value = "";
        res.on("data", (chunk: Buffer) => {
          value += chunk.toString("utf8");
          if (value.length > 128) {
            res.destroy();
            finish(false);
          }
        });
        res.on("end", () => finish(value === nonce));
        res.on("error", () => finish(false));
      },
    );
    req.on("error", () => finish(false));
    req.end();
  });
}

export function makeTemporaryTalkRoutes(now = () => Date.now()) {
  let route: Route | undefined;
  const isLive = (candidate: Route) => route === candidate && now() < candidate.expiresAt;

  return {
    activeIngress(): TemporaryTalkIngress | null {
      return route && isLive(route) ? (route.ingress ?? null) : null;
    },
    activeRoute(ownerSessionId: string) {
      if (
        !route ||
        !isLive(route) ||
        !route.credentialDigest ||
        route.ownerSessionId !== ownerSessionId ||
        !route.origin
      )
        return undefined;
      return { id: route.id, origin: route.origin, expiresAt: route.expiresAt };
    },
    bindPairing(id: string, credential: string) {
      if (
        !route ||
        route.id !== id ||
        !isLive(route) ||
        !route.ingress ||
        route.credentialDigest !== undefined
      )
        return false;
      route.credentialDigest = digested(credential);
      return true;
    },
    stop(id: string, ownerSessionId: string) {
      if (route?.id !== id || route.ownerSessionId !== ownerSessionId) return false;
      route.close();
      return true;
    },
    close() {
      route?.close();
    },
    async start(input: {
      readonly executable: string;
      readonly upstreamPort: number;
      readonly durationMinutes: 15 | 30 | 60 | 120 | 240;
      readonly ownerSessionId: string;
      readonly signal: AbortSignal;
      readonly platform?: NodeJS.Platform;
      readonly verifyOrigin?: (
        origin: string,
        path: string,
        nonce: string,
        signal: AbortSignal,
      ) => Promise<boolean>;
    }) {
      if (route) throw new Error("A temporary Talk route is already running.");
      if (input.signal.aborted || input.upstreamPort < 1 || input.upstreamPort > 65535) {
        throw new Error("The local Talk route is unavailable.");
      }

      const id = NodeCrypto.randomUUID();
      const expiresAt = now() + input.durationMinutes * 60_000;
      const probeNonce = NodeCrypto.randomBytes(32).toString("hex");
      const probePath = `/.well-known/t3/talk-route/${NodeCrypto.randomUUID()}`;
      const attestation = NodeCrypto.randomBytes(32).toString("hex");
      const sockets = new Set<NodeStream.Duplex>();
      const probeController = new AbortController();
      let host: string | undefined;
      let connector: ReturnType<typeof NodeChildProcess.spawn> | undefined;
      let expiryTimer: ReturnType<typeof setTimeout> | undefined;
      let killTimer: ReturnType<typeof setTimeout> | undefined;
      let rejectStartup: ((error: Error) => void) | undefined;
      let closed = false;
      const close = () => {
        if (closed) return;
        closed = true;
        candidate.ingress = undefined;
        candidate.credentialDigest = undefined;
        rejectStartup?.(new Error("The temporary Talk route closed before it was ready."));
        probeController.abort();
        if (expiryTimer) clearTimeout(expiryTimer);
        input.signal.removeEventListener("abort", close);
        for (const socket of sockets) socket.destroy();
        server.close();
        const child = connector;
        if (child && child.exitCode === null && child.signalCode === null) {
          child.kill("SIGTERM");
          killTimer = setTimeout(() => child.kill("SIGKILL"), 1_500);
          killTimer.unref();
        } else if (route === candidate) {
          route = undefined;
        }
      };
      const candidate: Route = { id, ownerSessionId: input.ownerSessionId, expiresAt, close };
      const acceptsHost = (req: NodeHttp.IncomingMessage) =>
        isLive(candidate) && !closed && host !== undefined && req.headers.host === host;
      const requestHeaders = (req: NodeHttp.IncomingMessage, path: string) => {
        const headers: Record<string, string> = {
          host: host!,
          "x-forwarded-host": host!,
          "x-forwarded-proto": "https",
        };
        for (const name of HEADER_NAMES) {
          const value = req.headers[name];
          if (typeof value === "string") headers[name] = value;
        }
        if (path === TALK || path === ENROLL || path === MINT)
          headers[ATTESTATION_HEADER] = attestation;
        return headers;
      };
      const server = NodeHttp.createServer(
        { requestTimeout: 12_000, headersTimeout: 8_000, maxHeaderSize: 16_384 },
        (req, res) => {
          const path = req.url ?? "";
          if (!acceptsHost(req)) return reject(res);
          if (req.method === "GET" && path === probePath) {
            res.writeHead(200, { "cache-control": "no-store", "content-type": "text/plain" });
            res.end(probeNonce);
            return;
          }
          const cap = HTTP_ROUTES.get(`${req.method} ${path}`);
          if (!candidate.ingress || cap === undefined) return reject(res);
          if (
            path !== OAUTH &&
            path !== "/.well-known/t3/environment" &&
            typeof req.headers.authorization !== "string"
          )
            return reject(res, 401);
          if ((path === MINT || path === ENROLL) && typeof req.headers.dpop !== "string") {
            return reject(res, 401);
          }
          const chunks: Buffer[] = [];
          let bytes = 0;
          let refused = false;
          req.on("error", () => {
            res.destroy();
          });
          req.on("data", (chunk: Buffer) => {
            if (refused) return;
            bytes += chunk.length;
            if (bytes > cap) {
              refused = true;
              reject(res, 413);
            } else chunks.push(chunk);
          });
          req.on("end", () => {
            if (refused || !acceptsHost(req)) {
              if (!refused) reject(res);
              return;
            }
            const body = Buffer.concat(chunks);
            if (
              path === OAUTH &&
              !temporaryTalkAcceptsBootstrap(
                req.headers["content-type"],
                body.toString("utf8"),
                candidate.credentialDigest,
              )
            ) {
              return reject(res, 401);
            }
            const headers = requestHeaders(req, path);
            if (req.method === "POST") headers["content-length"] = String(body.byteLength);
            const upstream = NodeHttp.request(
              {
                host: "127.0.0.1",
                port: input.upstreamPort,
                method: req.method,
                path,
                headers,
                timeout: 10_000,
              },
              (reply) => {
                const result: Record<string, string> = { "cache-control": "no-store" };
                for (const name of RESPONSE_HEADERS) {
                  const value = reply.headers[name];
                  if (typeof value === "string") result[name] = value;
                }
                res.writeHead(reply.statusCode ?? 502, result);
                reply.on("error", () => res.destroy());
                reply.pipe(res);
              },
            );
            upstream.on("timeout", () => upstream.destroy());
            upstream.on("error", () => (res.headersSent ? res.destroy() : reject(res, 502)));
            res.on("close", () => upstream.destroy());
            upstream.end(body);
          });
        },
      );
      server.maxConnections = 20;
      const track = (socket: NodeStream.Duplex) => {
        sockets.add(socket);
        socket.once("close", () => sockets.delete(socket));
      };
      server.on("connection", track);
      server.on("upgrade", (req, socket, head) => {
        socket.on("error", () => {});
        const rejectUpgrade = () =>
          socket.end("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
        const path = req.url ?? "";
        if (
          !candidate.ingress ||
          !acceptsHost(req) ||
          req.method !== "GET" ||
          path.length > 12_000 ||
          !/^\/(ws(?:\/voice-realtime)?)\?/.test(path)
        )
          return rejectUpgrade();
        const url = new URL(path, candidate.origin);
        const names = [...url.searchParams.keys()];
        if (
          !url.searchParams.get("wsTicket") ||
          new Set(names).size !== names.length ||
          (url.pathname === TALK
            ? names.length !== 2 || !url.searchParams.get("dpop")
            : names.some((name) => !RPC_QUERY.has(name)))
        )
          return rejectUpgrade();
        const upstream = NodeHttp.request({
          host: "127.0.0.1",
          port: input.upstreamPort,
          path,
          headers: {
            ...requestHeaders(req, url.pathname),
            connection: "Upgrade",
            upgrade: "websocket",
          },
          timeout: 10_000,
        });
        upstream.on("upgrade", (reply, peer, pre) => {
          if (!isLive(candidate) || closed || socket.destroyed) {
            peer.destroy();
            socket.destroy();
            return;
          }
          track(peer);
          const headers = [
            "upgrade",
            "connection",
            "sec-websocket-accept",
            "sec-websocket-protocol",
          ].flatMap((key) =>
            typeof reply.headers[key] === "string" ? [`${key}: ${reply.headers[key]}\r\n`] : [],
          );
          socket.write(`HTTP/1.1 101 Switching Protocols\r\n${headers.join("")}\r\n`);
          if (pre.length) socket.write(pre);
          if (head.length) peer.write(head);
          socket.on("close", () => peer.destroy());
          peer.on("close", () => socket.destroy());
          peer.on("error", () => socket.destroy());
          socket.pipe(peer);
          peer.pipe(socket);
        });
        socket.once("close", () => upstream.destroy());
        upstream.on("timeout", () => upstream.destroy());
        upstream.on("error", () => socket.destroy());
        upstream.on("response", (reply) => {
          reply.resume();
          rejectUpgrade();
        });
        upstream.end();
      });

      route = candidate;
      input.signal.addEventListener("abort", close, { once: true });
      expiryTimer = setTimeout(close, expiresAt - now());
      expiryTimer.unref();
      const startup = setTimeout(close, MAX_START_MS);
      try {
        const origin = await new Promise<string>((resolve, rejectStartupPromise) => {
          rejectStartup = rejectStartupPromise;
          server.on("error", close);
          server.listen(0, "127.0.0.1", () => {
            const address = server.address();
            if (closed || !address || typeof address === "string") return close();
            // A private, empty config avoids importing an operator's unrelated persistent tunnel.
            const platform = input.platform ?? HostProcess.Platform.defaultValue();
            const devNull = platform === "win32" ? "NUL" : "/dev/null";
            connector = NodeChildProcess.spawn(
              input.executable,
              [
                "tunnel",
                "--config",
                devNull,
                "--no-autoupdate",
                "--url",
                `http://127.0.0.1:${address.port}`,
              ],
              {
                stdio: ["ignore", "pipe", "pipe"],
                windowsHide: true,
                env: Object.fromEntries(
                  ["PATH", "HOME", "USERPROFILE", "SystemRoot", "TMPDIR", "TMP", "TEMP"].flatMap(
                    (key) => (process.env[key] === undefined ? [] : [[key, process.env[key]]]),
                  ),
                ),
              },
            );
            let output = "";
            const read = (chunk: Buffer) => {
              if (host || closed) return;
              output = (output + chunk.toString()).slice(-4096);
              const found = parseQuickTalkOrigin(output);
              if (!found) return;
              host = new URL(found).hostname;
              resolve(found);
            };
            connector.stdout?.on("data", read);
            connector.stderr?.on("data", read);
            connector.once("error", close);
            connector.once("close", () => {
              if (killTimer) clearTimeout(killTimer);
              close();
              if (route === candidate) route = undefined;
            });
          });
        });
        let verified = false;
        if (input.verifyOrigin) {
          for (
            let i = 0;
            i < 8 && !verified && isLive(candidate) && !probeController.signal.aborted;
            i++
          ) {
            verified = await input
              .verifyOrigin(
                origin,
                probePath,
                probeNonce,
                AbortSignal.any([
                  probeController.signal,
                  AbortSignal.timeout(PROBE_ATTEMPT_TIMEOUT_MS),
                ]),
              )
              .catch(() => false);
            if (!verified && !probeController.signal.aborted) {
              await waitAbortable(PROBE_RETRY_MS, probeController.signal);
            }
          }
        } else {
          // Wait for Cloudflare's public DNS before touching the OS resolver, otherwise a
          // premature NXDOMAIN can poison macOS mDNSResponder's 60s negative cache.
          const resolvedAddresses = await waitForPublicDns(
            new URL(origin).hostname,
            probeController.signal,
          );
          if (!resolvedAddresses && isLive(candidate) && !probeController.signal.aborted) {
            await waitAbortable(2_000, probeController.signal);
          }
          while (!verified && isLive(candidate) && !probeController.signal.aborted) {
            const attemptSignal = AbortSignal.any([
              probeController.signal,
              AbortSignal.timeout(PROBE_ATTEMPT_TIMEOUT_MS),
            ]);
            verified = await probeWithFetch(origin, probePath, probeNonce, attemptSignal).catch(
              () => false,
            );
            if (
              !verified &&
              resolvedAddresses &&
              resolvedAddresses.length > 0 &&
              isLive(candidate) &&
              !probeController.signal.aborted
            ) {
              const fallbackSignal = AbortSignal.any([
                probeController.signal,
                AbortSignal.timeout(PROBE_ATTEMPT_TIMEOUT_MS),
              ]);
              verified = await probeWithResolvedAddress(
                origin,
                probePath,
                probeNonce,
                resolvedAddresses[0]!,
                fallbackSignal,
              ).catch(() => false);
            }
            if (!verified && !probeController.signal.aborted) {
              await waitAbortable(PROBE_RETRY_MS, probeController.signal);
            }
          }
        }
        if (!verified || closed || !isLive(candidate))
          throw new Error("The temporary HTTPS Talk route did not verify.");
        candidate.origin = origin;
        candidate.ingress = {
          version: 1,
          allowedHosts: [new URL(origin).hostname],
          ingressAttestationSha256: digested(attestation),
        };
        return { id, origin, expiresAt };
      } catch (error) {
        close();
        throw error;
      } finally {
        rejectStartup = undefined;
        input.signal.removeEventListener("abort", close);
        clearTimeout(startup);
      }
    },
  };
}

export const temporaryTalkRoutes = makeTemporaryTalkRoutes();
