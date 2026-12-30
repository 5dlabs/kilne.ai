// oxlint-disable effecttsgo/node-builtin-import -- Exercises the loopback Node HTTP and Net ingress server directly.
import * as NodeHttp from "node:http";
import * as NodeNet from "node:net";

import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthSessionId,
  EnvironmentId,
} from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";

import {
  authorizePairedDeviceNamedTalkEnrollmentRequest,
  authorizePairedDeviceNamedTalkMint,
  PAIRED_NAMED_TALK_SUBJECT,
} from "./NamedLiveKitTalk.ts";
import {
  buildTailscaleTalkUpstreamHeaders,
  createTailscaleTalkIngressServer,
  evaluateTailscaleTalkIngressRequest,
  normalizeMagicDnsName,
  parseTailscaleSelfIdentity,
  readTalkServeHandlerStates,
  TAILSCALE_TALK_ENROLL_PATH,
  TAILSCALE_TALK_MINT_PATH,
  TAILSCALE_TALK_SOCKET_PATH,
  tailscaleTalkAttestationSha256,
  tailscaleTalkServeArgs,
  tailscaleTalkServeOffArgs,
} from "./tailscaleTalkIngress.ts";

const publicHost = "edges-mac-mini.tailf51ee.ts.net";
const ownerLogin = "owner@github";
const attestation = "a".repeat(64);
const options = { publicHost, ownerLogin, attestation };

// What tailscaled hands the loopback hop for a 443 request from the owner's phone.
const servedHeaders: Readonly<Record<string, string | undefined>> = {
  host: publicHost,
  authorization: "Bearer paired-access-token",
  dpop: "proof.jwt",
  "content-type": "application/json",
  "tailscale-user-login": ownerLogin,
  "tailscale-user-name": "Owner",
  "tailscale-headers-info": "https://tailscale.com/s/serve-headers",
  "x-forwarded-for": "100.64.0.9",
  "x-forwarded-host": publicHost,
  "x-forwarded-proto": "https",
};

const enrollRequest = {
  method: "POST",
  url: TAILSCALE_TALK_ENROLL_PATH,
  headers: servedHeaders,
  remoteAddress: "127.0.0.1",
  upgrade: false,
};

it("reads the node MagicDNS name and human owner from tailscale status", () => {
  const status = {
    Self: { DNSName: `${publicHost}.`, UserID: 42 },
    User: { "42": { LoginName: ownerLogin } },
  };
  expect(parseTailscaleSelfIdentity(status)).toEqual({ magicDnsName: publicHost, ownerLogin });
  expect(
    parseTailscaleSelfIdentity({ ...status, Self: { ...status.Self, Tags: ["tag:srv"] } }),
  ).toBeNull();
  expect(parseTailscaleSelfIdentity({ Self: status.Self, User: {} })).toBeNull();
  expect(
    parseTailscaleSelfIdentity({
      Self: { DNSName: "host.example.com.", UserID: 42 },
      User: status.User,
    }),
  ).toBeNull();
  // Real IDs exceed Number.MAX_SAFE_INTEGER and are rounded by JSON.parse.
  const bigId = JSON.parse(
    `{"Self":{"DNSName":"${publicHost}.","UserID":62682278580032359},"User":{"62682278580032359":{"LoginName":"${ownerLogin}"}}}`,
  ) as unknown;
  expect(parseTailscaleSelfIdentity(bigId)).toEqual({ magicDnsName: publicHost, ownerLogin });
  expect(normalizeMagicDnsName("Edges-Mac-Mini.tailf51ee.ts.net.")).toBe(publicHost);
  expect(normalizeMagicDnsName("evil.ts.net.example.com")).toBeNull();
});

it("admits only the owner's Talk requests that tailscaled forwarded over HTTPS", () => {
  expect(evaluateTailscaleTalkIngressRequest(enrollRequest, options)).toEqual({
    ok: true,
    pathname: TAILSCALE_TALK_ENROLL_PATH,
  });
  expect(
    evaluateTailscaleTalkIngressRequest(
      { ...enrollRequest, url: TAILSCALE_TALK_MINT_PATH },
      options,
    ).ok,
  ).toBe(true);
  const refused = (
    patch: Partial<typeof enrollRequest>,
    headers: NodeHttp.IncomingHttpHeaders = {},
  ) =>
    evaluateTailscaleTalkIngressRequest(
      { ...enrollRequest, ...patch, headers: { ...servedHeaders, ...headers } },
      options,
    );
  expect(refused({ remoteAddress: "100.64.0.9" })).toMatchObject({ reason: "non-loopback-peer" });
  expect(refused({}, { host: `${publicHost}:8443` })).toMatchObject({ reason: "untrusted-host" });
  expect(refused({}, { host: "other.tailf51ee.ts.net" })).toMatchObject({
    reason: "untrusted-host",
  });
  expect(refused({}, { "x-forwarded-proto": "http" })).toMatchObject({
    reason: "unencrypted-ingress",
  });
  expect(refused({}, { "tailscale-user-login": "guest@github" })).toMatchObject({
    reason: "non-owner-peer",
  });
  expect(refused({}, { "tailscale-user-login": undefined })).toMatchObject({
    reason: "non-owner-peer",
  });
  expect(refused({ url: "/api/auth/session" })).toMatchObject({ reason: "unknown-route" });
  expect(refused({ url: `${TAILSCALE_TALK_ENROLL_PATH}?x=1` })).toMatchObject({
    reason: "unknown-route",
  });
  expect(refused({ method: "GET" })).toMatchObject({ reason: "unknown-route" });
  expect(refused({}, { dpop: undefined })).toMatchObject({ status: 401 });

  const socket = { ...enrollRequest, method: "GET", upgrade: true };
  expect(
    evaluateTailscaleTalkIngressRequest(
      { ...socket, url: `${TAILSCALE_TALK_SOCKET_PATH}?wsTicket=t&dpop=p` },
      options,
    ).ok,
  ).toBe(true);
  for (const url of [
    `${TAILSCALE_TALK_SOCKET_PATH}?wsTicket=t`,
    `${TAILSCALE_TALK_SOCKET_PATH}?wsTicket=t&dpop=p&extra=1`,
    `${TAILSCALE_TALK_SOCKET_PATH}?wsTicket=t&wsTicket=u`,
    "/ws?wsTicket=t&dpop=p",
  ]) {
    expect(evaluateTailscaleTalkIngressRequest({ ...socket, url }, options).ok).toBe(false);
  }
});

it("forwards only allow-listed headers plus the attestation, so the server admits the proxy", () => {
  const upstream = buildTailscaleTalkUpstreamHeaders(servedHeaders, options);
  expect(upstream).toEqual({
    host: publicHost,
    "x-forwarded-host": publicHost,
    "x-forwarded-proto": "https",
    "x-t3-named-talk-ingress": attestation,
    authorization: "Bearer paired-access-token",
    dpop: "proof.jwt",
    "content-type": "application/json",
  });

  const environmentId = EnvironmentId.make("env-tailscale-talk");
  const sessionId = AuthSessionId.make("session-tailscale-phone");
  const config = {
    mode: "desktop" as const,
    devUrl: new URL("http://127.0.0.1:5733"),
    host: "0.0.0.0",
    tailscaleServeEnabled: false,
  };
  const ingress = {
    linkActive: false,
    confirmedOriginMatches: false,
    connectorRunning: false,
    connectorReadyConnections: null,
    connectorHostname: null,
  };
  const session = {
    sessionId,
    subject: PAIRED_NAMED_TALK_SUBJECT,
    method: "bearer-access-token",
    scopes: [AuthOrchestrationReadScope, AuthOrchestrationOperateScope],
  };
  const proxyIngress = {
    version: 1 as const,
    allowedHosts: [publicHost] as [string],
    ingressAttestationSha256: tailscaleTalkAttestationSha256(attestation),
  };
  const serverRequest = { remoteAddress: "127.0.0.1", peerAddress: "127.0.0.1", headers: upstream };
  expect(
    authorizePairedDeviceNamedTalkEnrollmentRequest({
      config,
      ingress,
      proxyIngress,
      session,
      request: serverRequest,
    }),
  ).toEqual({
    allowed: true,
    ingressMode: "attested-https-proxy",
    allowedHost: publicHost,
    ingressAttestationSha256: proxyIngress.ingressAttestationSha256,
  });
  expect(
    authorizePairedDeviceNamedTalkMint({
      config,
      environmentId,
      nowMs: Date.parse("2026-12-05T00:00:00.000Z"),
      grant: {
        version: 1,
        environmentId,
        sessionId,
        proofKeyThumbprint: "jkt-phone",
        allowedHost: publicHost,
        ingressMode: "attested-https-proxy",
        ingressAttestationSha256: proxyIngress.ingressAttestationSha256,
        expiresAt: "2026-12-30T00:00:00.000Z",
      },
      ingress,
      session,
      request: serverRequest,
    }),
  ).toMatchObject({ allowed: true, ingressMode: "attested-https-proxy" });
  // Without the hop, tailscaled's own headers are refused by the server.
  expect(
    authorizePairedDeviceNamedTalkEnrollmentRequest({
      config,
      ingress,
      proxyIngress,
      session,
      request: { ...serverRequest, headers: servedHeaders },
    }),
  ).toMatchObject({ allowed: false });
});

it("adds Talk path handlers on 443 and never claims another handler", () => {
  expect(tailscaleTalkServeArgs(TAILSCALE_TALK_MINT_PATH, 13775)).toEqual([
    "serve",
    "--bg",
    "--https=443",
    `--set-path=${TAILSCALE_TALK_MINT_PATH}`,
    `http://127.0.0.1:13775${TAILSCALE_TALK_MINT_PATH}`,
  ]);
  expect(tailscaleTalkServeOffArgs(TAILSCALE_TALK_SOCKET_PATH)).toEqual([
    "serve",
    "--https=443",
    `--set-path=${TAILSCALE_TALK_SOCKET_PATH}`,
    "off",
  ]);
  const status = {
    TCP: { "443": { HTTPS: true } },
    Web: {
      [`${publicHost}:443`]: {
        Handlers: {
          "/": { Proxy: "http://127.0.0.1:5733" },
          [TAILSCALE_TALK_ENROLL_PATH]: {
            Proxy: `http://127.0.0.1:13775${TAILSCALE_TALK_ENROLL_PATH}`,
          },
          [TAILSCALE_TALK_MINT_PATH]: { Proxy: "http://127.0.0.1:9999/elsewhere" },
        },
      },
    },
  };
  expect(readTalkServeHandlerStates(status, publicHost, 13775)).toEqual({
    [TAILSCALE_TALK_ENROLL_PATH]: "ours",
    [TAILSCALE_TALK_MINT_PATH]: "conflict",
    [TAILSCALE_TALK_SOCKET_PATH]: "missing",
  });
  expect(readTalkServeHandlerStates({}, publicHost, 13775)[TAILSCALE_TALK_SOCKET_PATH]).toBe(
    "missing",
  );
});

it("relays admitted HTTP and WebSocket Talk traffic and drops refused requests", async () => {
  const seen: Array<{
    url: string | undefined;
    headers: NodeHttp.IncomingHttpHeaders;
    body: string;
  }> = [];
  const upstream = NodeHttp.createServer((req, res) => {
    let body = "";
    req.on("data", (chunk: Buffer) => (body += chunk.toString()));
    req.on("end", () => {
      seen.push({ url: req.url, headers: req.headers, body });
      res.writeHead(200, { "content-type": "application/json", "set-cookie": "leak=1" });
      res.end('{"ok":true}');
    });
  });
  upstream.on("upgrade", (req, socket) => {
    seen.push({ url: req.url, headers: req.headers, body: "" });
    socket.write(
      "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nsec-websocket-accept: abc\r\n\r\n",
    );
    socket.on("data", (chunk: Buffer) => socket.write(`echo:${chunk.toString()}`));
  });
  upstream.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => upstream.once("listening", resolve));
  const ingress = createTailscaleTalkIngressServer({
    ...options,
    upstreamPort: (upstream.address() as NodeNet.AddressInfo).port,
  });
  ingress.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => ingress.once("listening", resolve));
  const port = (ingress.address() as NodeNet.AddressInfo).port;
  try {
    const post = (headers: NodeHttp.IncomingHttpHeaders) =>
      new Promise<{
        status: number | undefined;
        headers: NodeHttp.IncomingHttpHeaders;
        body: string;
      }>((resolve, reject) => {
        const req = NodeHttp.request(
          { host: "127.0.0.1", port, method: "POST", path: TAILSCALE_TALK_ENROLL_PATH, headers },
          (res) => {
            let body = "";
            res.on("data", (chunk: Buffer) => (body += chunk.toString()));
            res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body }));
          },
        );
        req.on("error", reject);
        req.end('{"proof":"x"}');
      });
    const admitted = await post(servedHeaders);
    expect(admitted.status).toBe(200);
    expect(admitted.body).toBe('{"ok":true}');
    expect(admitted.headers["set-cookie"]).toBeUndefined();
    expect(seen[0]?.headers["x-t3-named-talk-ingress"]).toBe(attestation);
    expect(seen[0]?.headers["tailscale-user-login"]).toBeUndefined();
    expect(seen[0]?.headers["x-forwarded-for"]).toBeUndefined();
    expect(seen[0]?.body).toBe('{"proof":"x"}');

    const stranger = await post({ ...servedHeaders, "tailscale-user-login": "guest@github" });
    expect(stranger.status).toBe(403);
    expect(seen).toHaveLength(1);

    const socket = NodeNet.connect(port, "127.0.0.1");
    await new Promise<void>((resolve) => socket.once("connect", resolve));
    socket.write(
      [
        `GET ${TAILSCALE_TALK_SOCKET_PATH}?wsTicket=t&dpop=p HTTP/1.1`,
        `Host: ${publicHost}`,
        "Upgrade: websocket",
        "Connection: Upgrade",
        "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==",
        "Sec-WebSocket-Version: 13",
        "X-Forwarded-Proto: https",
        `Tailscale-User-Login: ${ownerLogin}`,
        "",
        "",
      ].join("\r\n"),
    );
    let received = "";
    const echoed = Promise.withResolvers<void>();
    socket.on("data", (chunk: Buffer) => {
      received += chunk.toString();
      if (received.includes("\r\n\r\n") && !received.includes("echo:")) socket.write("ping");
      if (received.includes("echo:ping")) echoed.resolve();
    });
    await echoed.promise;
    expect(received.startsWith("HTTP/1.1 101")).toBe(true);
    expect(received).toContain("sec-websocket-accept: abc");
    expect(seen[1]?.headers["x-t3-named-talk-ingress"]).toBe(attestation);
    expect(seen[1]?.headers.host).toBe(publicHost);
    socket.destroy();
  } finally {
    ingress.close();
    ingress.closeAllConnections();
    upstream.close();
    upstream.closeAllConnections();
  }
});
