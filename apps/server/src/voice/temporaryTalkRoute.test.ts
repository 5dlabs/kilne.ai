// oxlint-disable effecttsgo/node-builtin-import -- Drives real loopback Node HTTP/socket fixtures and temp dirs around the connector.
import * as NodeCrypto from "node:crypto";
import * as NodeEvents from "node:events";
import * as NodeFSP from "node:fs/promises";
import * as NodeHttp from "node:http";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import type * as NodeStream from "node:stream";
import { it, expect } from "vite-plus/test";
import {
  makeTemporaryTalkRoutes,
  parseQuickTalkOrigin,
  temporaryTalkAcceptsBootstrap,
  waitForPublicDns,
} from "./temporaryTalkRoute.ts";

const origin = "https://fixture-route.trycloudflare.com";
const host = new URL(origin).hostname;
const exchange = (code: string) =>
  JSON.stringify({
    grant_type: "urn:ietf:params:oauth:grant-type:token-exchange",
    subject_token_type: "urn:t3:params:oauth:token-type:environment-bootstrap",
    subject_token: code,
  });

it("parses only the expected HTTPS origin and binds bootstrap to the exact link", () => {
  expect(parseQuickTalkOrigin(`| ${origin} |`)).toBe(origin);
  expect(parseQuickTalkOrigin(`${origin}.invalid |`)).toBeUndefined();
  expect(parseQuickTalkOrigin(`${origin}/not-an-origin |`)).toBeUndefined();
  const digest = NodeCrypto.createHash("sha256").update("fixture-code").digest("hex");
  expect(temporaryTalkAcceptsBootstrap("application/json", exchange("fixture-code"), digest)).toBe(
    true,
  );
  expect(
    temporaryTalkAcceptsBootstrap("application/json", exchange("different-code"), digest),
  ).toBe(false);
  expect(
    temporaryTalkAcceptsBootstrap("application/json", exchange("fixture-code"), undefined),
  ).toBe(false);
});

it("probes before authorizing, keeps sessions scoped, and stops its own socket", async () => {
  const dir = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "t3-route-test-"));
  const fake = NodePath.join(dir, "fake-connector");
  const upstream = NodeHttp.createServer((incoming, outgoing) => {
    outgoing.setHeader("Content-Type", "application/json");
    outgoing.end(
      JSON.stringify({
        path: incoming.url,
        attested: !!incoming.headers["x-t3-named-talk-ingress"],
        forwarded: !!incoming.headers["x-forwarded-for"],
      }),
    );
  });
  upstream.on("upgrade", (_request, socket) => {
    socket.on("error", () => {});
    socket.on("end", () => socket.destroy());
    socket.write(
      "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n",
    );
  });
  let now = 1_000;
  const runtime = makeTemporaryTalkRoutes(() => now);
  const controller = new AbortController();
  const portFile = NodePath.join(dir, "origin");
  let local = "";
  const fetchLocal = (
    path: string,
    init: {
      method?: string;
      headers?: Record<string, string>;
      body?: string;
    } = {},
  ) =>
    new Promise<Response>((resolve, reject) => {
      const req = NodeHttp.request(
        local + path,
        {
          method: init.method ?? "GET",
          headers: {
            host,
            ...init.headers,
            ...(init.body ? { "content-length": Buffer.byteLength(init.body) } : {}),
          },
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on("data", (chunk: Buffer) => chunks.push(chunk));
          res.on("end", () =>
            resolve(new Response(Buffer.concat(chunks), { status: res.statusCode ?? 502 })),
          );
          res.on("error", reject);
        },
      );
      req.on("error", reject);
      req.end(init.body);
    });
  try {
    await NodeFSP.writeFile(
      fake,
      `#!/bin/sh
for x; do case "$x" in http://127.0.0.1:*) printf '%s' "$x" > '${portFile}';; esac; done
printf '%s\\n' '${origin} |'
exec /bin/sleep 45
`,
      { mode: 0o700 },
    );
    upstream.listen(0, "127.0.0.1");
    await NodeEvents.EventEmitter.once(upstream, "listening");
    const address = upstream.address();
    if (!address || typeof address === "string") throw Error("missing fixture port");
    const route = await runtime.start({
      executable: fake,
      upstreamPort: address.port,
      durationMinutes: 15,
      ownerSessionId: "owner",
      signal: controller.signal,
      verifyOrigin: async (found, path, nonce) => {
        expect(runtime.activeIngress()).toBeNull();
        expect(found).toBe(origin);
        local = await NodeFSP.readFile(portFile, "utf8");
        // The test requests the loopback fixture only. No connector or Cloudflare network is used.
        return (await (await fetchLocal(path)).text()) === nonce;
      },
    });
    expect(route.origin).toBe(origin);
    expect(runtime.activeIngress()?.allowedHosts).toEqual([host]);
    const bound = (code: string) =>
      fetchLocal("/oauth/token", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: exchange(code),
      });
    expect((await bound("fixture-code")).status).toBe(401);
    expect(runtime.bindPairing(route.id, "fixture-code")).toBe(true);
    expect((await bound("wrong-code")).status).toBe(401);
    expect((await bound("fixture-code")).status).toBe(200);
    expect((await fetchLocal("/api/auth/pairing-token", { method: "POST" })).status).toBe(404);
    expect(
      (
        await fetchLocal("/api/auth/named-talk/enroll", {
          method: "POST",
          headers: { authorization: "Bearer fixture" },
        })
      ).status,
    ).toBe(401);
    const allowed = await fetchLocal("/api/auth/named-talk/enroll", {
      method: "POST",
      headers: {
        authorization: "DPoP fixture",
        dpop: "fixture-proof",
        "x-forwarded-for": "1.2.3.4",
      },
    });
    expect(await allowed.json()).toEqual({
      path: "/api/auth/named-talk/enroll",
      attested: true,
      forwarded: false,
    });
    const rpc = await new Promise<NodeStream.Duplex>((resolve, reject) => {
      const req = NodeHttp.request(
        local + "/ws?wsTicket=fixture&clientSurface=mobile&dpop=fixture-proof",
        {
          headers: {
            host,
            Connection: "Upgrade",
            Upgrade: "websocket",
            "Sec-WebSocket-Key": "Zml4dHVyZS1rZXktMTIzNA==",
            "Sec-WebSocket-Version": "13",
          },
        },
      );
      req.once("upgrade", (_response, socket) => resolve(socket));
      req.once("response", (response) => {
        response.resume();
        reject(new Error(`Unexpected fixture upgrade status ${response.statusCode}`));
      });
      req.once("error", reject);
      req.end();
    });
    const rpcClosed = NodeEvents.EventEmitter.once(rpc, "close");
    expect(runtime.stop(route.id, "another-owner")).toBe(false);
    expect(runtime.activeRoute("owner")).toEqual(route);
    now = route.expiresAt;
    // The wall-clock gate refuses requests even before the process cleanup timer fires.
    expect(runtime.activeRoute("owner")).toBeUndefined();
    expect(runtime.activeIngress()).toBeNull();
    expect((await fetchLocal("/.well-known/t3/environment")).status).toBe(404);
    expect(runtime.stop(route.id, "owner")).toBe(true);
    await rpcClosed;
    expect(runtime.activeIngress()).toBeNull();
    await expect(fetchLocal("/.well-known/t3/environment")).rejects.toThrow();
  } finally {
    controller.abort();
    runtime.close();
    upstream.closeAllConnections();
    upstream.close();
    await NodeFSP.rm(dir, { recursive: true, force: true });
  }
});

it("waits through ENOTFOUND/ENODATA on public DNS, falls back on transport errors, and respects abort", async () => {
  let attempts = 0;
  const resolved = await waitForPublicDns(
    host,
    new AbortController().signal,
    async () => {
      attempts += 1;
      if (attempts === 1) throw Object.assign(new Error("not found"), { code: "ENOTFOUND" });
      if (attempts === 2) throw Object.assign(new Error("no data"), { code: "ENODATA" });
      return [{ address: "104.16.230.132", family: 4 as const }];
    },
    1,
  );
  expect(attempts).toBe(3);
  expect(resolved).toEqual([{ address: "104.16.230.132", family: 4 }]);

  let transportAttempts = 0;
  const fallback = await waitForPublicDns(
    host,
    new AbortController().signal,
    async () => {
      transportAttempts += 1;
      throw Object.assign(new Error("timeout"), { code: "ETIMEOUT" });
    },
    1,
  );
  expect(transportAttempts).toBe(2);
  expect(fallback).toBeUndefined();

  const abortController = new AbortController();
  const pending = waitForPublicDns(
    host,
    abortController.signal,
    async () => {
      throw Object.assign(new Error("not found"), { code: "ENOTFOUND" });
    },
    5_000,
  );
  abortController.abort();
  expect(await pending).toBeUndefined();
});
