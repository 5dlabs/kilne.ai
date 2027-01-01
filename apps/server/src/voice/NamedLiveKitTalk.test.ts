// oxlint-disable-next-line effecttsgo/node-builtin-import -- Test Unix socket harness.
import * as NodeCrypto from "node:crypto";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Test Unix socket harness.
import * as NodeFSP from "node:fs/promises";
import * as NodeNet from "node:net";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Test Unix socket path.
import * as NodePath from "node:path";
import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import { it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Stream from "effect/Stream";
import { describe, expect, vi } from "vite-plus/test";
import { AgentDispatchClient, RoomServiceClient } from "livekit-server-sdk";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthSessionId,
  AuthStandardClientScopes,
  EnvironmentId,
  ProjectId,
  ProviderInstanceId,
  RunId,
  ThreadId,
} from "@t3tools/contracts";
import { connectNamedTalkWorker } from "../../../livekit-agent/src/namedTalkClient.ts";
import {
  authorizeCloudConnectNamedTalkRequest,
  authorizeDevNamedTalkRequest,
  authorizePairedDeviceNamedTalkMint,
  authorizePairedDeviceNamedTalkRequest,
  createSingleUseTicketGuard,
  decodeDevNamedTalkPairedGrant,
  DESKTOP_BOOTSTRAP_SUBJECT,
  DEV_NAMED_TALK_INGRESS_ATTESTATION_HEADER,
  type DevNamedTalkPairedGrant,
  hasStrictPairedNamedTalkScopes,
  isDevNamedTalkEnvironment,
  isDevNamedTalkNetworkExposed,
  isLoopbackRemoteAddress,
  makeNamedTalkOpener,
  resolveNamedTalkTimeoutMs,
  NAMED_TALK_IDLE_TIMEOUT_MS,
  NAMED_TALK_MAX_LIFETIME_MS,
  NamedTalkStartupError,
  PAIRED_NAMED_TALK_SUBJECT,
  parseNamedTalkSpeechMode,
} from "./NamedLiveKitTalk.ts";
import { bindNamedTalkThreadWork, NAMED_TALK_TURN_TIMEOUT_MS } from "./NamedTalkThreadWork.ts";

describe("NamedLiveKitTalk runtime dependency and config regression", () => {
  it("resolves livekit-server-sdk and its @bufbuild/protobuf runtime dependency from apps/server", async () => {
    const protobuf = await import("@bufbuild/protobuf");
    expect(typeof protobuf.Message).toBe("function");
    expect(typeof AgentDispatchClient).toBe("function");
    expect(typeof RoomServiceClient).toBe("function");
    const dispatch = new AgentDispatchClient("https://example.livekit.cloud", "APIkey", "secret");
    const rooms = new RoomServiceClient("https://example.livekit.cloud", "APIkey", "secret");
    expect(typeof dispatch.createDispatch).toBe("function");
    expect(typeof rooms.deleteRoom).toBe("function");
  });

  it("allows loopback Dev sessions and LAN/Tailscale-exposed Dev Desktop, while rejecting production and network-exposed web Dev", () => {
    expect(
      isDevNamedTalkEnvironment({
        mode: "web",
        devUrl: new URL("http://127.0.0.1:5173"),
        host: "127.0.0.1",
        tailscaleServeEnabled: false,
      }),
    ).toBe(true);
    expect(
      isDevNamedTalkEnvironment({
        mode: "desktop",
        devUrl: new URL("http://localhost:5173"),
        host: "localhost",
        tailscaleServeEnabled: false,
      }),
    ).toBe(true);
    // Network access (0.0.0.0) and/or Tailscale Serve remain allowed for Dev Desktop so the
    // trusted local desktop app keeps Named Talk while LAN/remote callers fail closed at upgrade.
    expect(
      isDevNamedTalkEnvironment({
        mode: "desktop",
        devUrl: new URL("http://127.0.0.1:5733"),
        host: "0.0.0.0",
        tailscaleServeEnabled: false,
      }),
    ).toBe(true);
    expect(
      isDevNamedTalkEnvironment({
        mode: "desktop",
        devUrl: new URL("http://127.0.0.1:5733"),
        host: "0.0.0.0",
        tailscaleServeEnabled: true,
      }),
    ).toBe(true);
    expect(
      isDevNamedTalkEnvironment({
        mode: "desktop",
        devUrl: new URL("http://127.0.0.1:5733"),
        host: "127.0.0.1",
        tailscaleServeEnabled: true,
      }),
    ).toBe(true);
    // Production (no devUrl) and network-exposed web/unspecified servers stay closed.
    expect(
      isDevNamedTalkEnvironment({
        mode: "desktop",
        devUrl: undefined,
        host: "127.0.0.1",
        tailscaleServeEnabled: false,
      }),
    ).toBe(false);
    expect(
      isDevNamedTalkEnvironment({
        mode: "web",
        devUrl: new URL("http://127.0.0.1:5173"),
        host: "0.0.0.0",
        tailscaleServeEnabled: false,
      }),
    ).toBe(false);
    expect(
      isDevNamedTalkEnvironment({
        devUrl: new URL("http://127.0.0.1:5173"),
        host: "0.0.0.0",
        tailscaleServeEnabled: false,
      }),
    ).toBe(false);
    expect(
      isDevNamedTalkEnvironment({
        mode: "web",
        devUrl: new URL("http://127.0.0.1:5173"),
        host: "127.0.0.1",
        tailscaleServeEnabled: true,
      }),
    ).toBe(false);
    expect(isDevNamedTalkNetworkExposed({ host: "127.0.0.1", tailscaleServeEnabled: false })).toBe(
      false,
    );
    expect(isDevNamedTalkNetworkExposed({ host: "0.0.0.0", tailscaleServeEnabled: false })).toBe(
      true,
    );
    expect(isDevNamedTalkNetworkExposed({ host: "127.0.0.1", tailscaleServeEnabled: true })).toBe(
      true,
    );
    expect(isLoopbackRemoteAddress("127.0.0.1")).toBe(true);
    expect(isLoopbackRemoteAddress("::ffff:127.0.0.1")).toBe(true);
    expect(isLoopbackRemoteAddress("10.0.0.5")).toBe(false);
  });

  it("admits only direct loopback desktop-bootstrap requests from trusted origins when LAN/Tailscale is enabled", () => {
    const lanDesktopConfig = {
      mode: "desktop" as const,
      devUrl: new URL("http://127.0.0.1:5733/"),
      host: "0.0.0.0",
      tailscaleServeEnabled: false,
      devAllowedOrigins: ["http://192.168.1.50:5733"],
    };
    const validRequest = {
      remoteAddress: "127.0.0.1",
      peerAddress: "127.0.0.1",
      headers: {
        host: "127.0.0.1:13773",
        origin: "http://127.0.0.1:5733",
      },
    };
    const desktopSession = { subject: DESKTOP_BOOTSTRAP_SUBJECT };

    // Positive: LAN-bound Dev Desktop with desktop-bootstrap and trusted desktop/dev origins.
    for (const origin of [
      "http://127.0.0.1:5733",
      "t3code-dev://app",
      "t3code://app",
      "http://127.0.0.1:13773",
    ]) {
      expect(
        authorizeDevNamedTalkRequest({
          config: lanDesktopConfig,
          session: desktopSession,
          request: { ...validRequest, headers: { ...validRequest.headers, origin } },
        }),
      ).toEqual({ allowed: true });
    }
    expect(
      authorizeDevNamedTalkRequest({
        config: { ...lanDesktopConfig, tailscaleServeEnabled: true },
        session: desktopSession,
        request: validRequest,
      }),
    ).toEqual({ allowed: true });

    // Negative: non-loopback LAN peer/remote even with valid desktop-bootstrap session.
    expect(
      authorizeDevNamedTalkRequest({
        config: lanDesktopConfig,
        session: desktopSession,
        request: { ...validRequest, remoteAddress: "192.168.1.44" },
      }),
    ).toEqual({ allowed: false, reason: "non-loopback-peer" });
    expect(
      authorizeDevNamedTalkRequest({
        config: lanDesktopConfig,
        session: desktopSession,
        request: { ...validRequest, peerAddress: "10.0.0.9" },
      }),
    ).toEqual({ allowed: false, reason: "non-loopback-peer" });

    // Negative: proxy / tunnel forwarded headers even when TCP peer is loopback.
    for (const [header, value] of [
      ["x-forwarded-for", "192.168.1.44"],
      ["x-forwarded-host", "mac.tailnet.ts.net"],
      ["x-forwarded-proto", "https"],
      ["forwarded", "for=192.168.1.44;proto=https"],
      ["via", "1.1 tailscale"],
      ["cf-connecting-ip", "203.0.113.10"],
      ["tailscale-user-login", "jonathan@example.com"],
    ] as const) {
      expect(
        authorizeDevNamedTalkRequest({
          config: lanDesktopConfig,
          session: desktopSession,
          request: {
            ...validRequest,
            headers: { ...validRequest.headers, [header]: value },
          },
        }),
      ).toEqual({ allowed: false, reason: "forwarded-request" });
    }

    // Negative: non-loopback or missing Host header.
    for (const host of [undefined, "", "192.168.1.10:13773", "mac.tailnet.ts.net"]) {
      expect(
        authorizeDevNamedTalkRequest({
          config: lanDesktopConfig,
          session: desktopSession,
          request: {
            ...validRequest,
            headers: { ...validRequest.headers, host },
          },
        }),
      ).toEqual({ allowed: false, reason: "untrusted-host" });
    }

    // Negative: untrusted Origin (including LAN origins even if present in devAllowedOrigins).
    for (const origin of [
      "http://192.168.1.50:5733",
      "https://evil.example",
      "null",
      "",
      "http://127.0.0.1:9999",
    ]) {
      expect(
        authorizeDevNamedTalkRequest({
          config: lanDesktopConfig,
          session: desktopSession,
          request: {
            ...validRequest,
            headers: { ...validRequest.headers, origin },
          },
        }),
      ).toEqual({ allowed: false, reason: "untrusted-origin" });
    }

    // Negative: paired phone, T3 Connect, CLI, or arbitrary subjects on network-exposed desktop
    // fail closed even over loopback with spoofed client headers.
    for (const subject of [
      "one-time-token",
      "cloud-connect",
      "cli-issued-session",
      "reusable-dev-token-child",
      "fixture",
    ]) {
      expect(
        authorizeDevNamedTalkRequest({
          config: lanDesktopConfig,
          session: { subject },
          request: {
            ...validRequest,
            headers: {
              ...validRequest.headers,
              "x-desktop-bootstrap": "true",
              "x-t3-client": "desktop",
            },
          },
        }),
      ).toEqual({ allowed: false, reason: "non-desktop-principal" });
    }

    // Negative: production or network-exposed web server fail closed.
    expect(
      authorizeDevNamedTalkRequest({
        config: { ...lanDesktopConfig, devUrl: undefined },
        session: desktopSession,
        request: validRequest,
      }),
    ).toEqual({ allowed: false, reason: "environment-not-allowed" });
    expect(
      authorizeDevNamedTalkRequest({
        config: { ...lanDesktopConfig, mode: "web" },
        session: desktopSession,
        request: validRequest,
      }),
    ).toEqual({ allowed: false, reason: "environment-not-allowed" });

    // Negative: cloud-connect sessions are never admitted through the loopback dev shortcut even
    // when the server is loopback-bound (host: 127.0.0.1).
    expect(
      authorizeDevNamedTalkRequest({
        config: { ...lanDesktopConfig, host: "127.0.0.1" },
        session: { subject: "cloud-connect" },
        request: validRequest,
      }),
    ).toEqual({ allowed: false, reason: "non-desktop-principal" });
  });

  it("authorizes matched T3 Connect owner Named Talk over verified Cloudflare Tunnel ingress and fails closed on every negative case", () => {
    const environmentId = EnvironmentId.make("env-cloud-talk-unit");
    const tunnelHostname = "env-cloud-talk.connect.t3.codes";
    const devDesktopConfig = {
      mode: "desktop" as const,
      host: "0.0.0.0",
      port: 3773,
      devUrl: new URL("http://localhost:5733"),
      tailscaleServeEnabled: false,
    };
    const activeIngress = {
      linkActive: true,
      confirmedOriginMatches: true,
      connectorRunning: true,
      connectorReadyConnections: 4,
      connectorHostname: tunnelHostname,
    };
    const ownerSession = {
      subject: "cloud-connect",
      method: "dpop-access-token",
      scopes: [AuthOrchestrationReadScope, AuthOrchestrationOperateScope],
      proofKeyThumbprint: "jkt-owner-phone-1",
      webSocketTicket: {
        audience: "voice-named-talk",
        tokenId: "ticket-jti-1",
        environmentId,
      },
    };
    const validRequest = {
      remoteAddress: "127.0.0.1",
      peerAddress: "127.0.0.1",
      headers: {
        host: tunnelHostname,
        "x-forwarded-proto": "https",
        "cf-ray": "9a01b2c3d4e5f6a7-IAD",
        "cf-connecting-ip": "198.51.100.42",
        "cf-visitor": '{"scheme":"https"}',
      },
    };

    // Positive: matched owner without Origin (native iOS URLSessionWebSocketTask) and with matching Origin.
    expect(
      authorizeCloudConnectNamedTalkRequest({
        config: devDesktopConfig,
        environmentId,
        ingress: activeIngress,
        session: ownerSession,
        request: validRequest,
      }),
    ).toEqual({ allowed: true });
    expect(
      authorizeCloudConnectNamedTalkRequest({
        config: devDesktopConfig,
        environmentId,
        ingress: activeIngress,
        session: ownerSession,
        request: {
          ...validRequest,
          headers: { ...validRequest.headers, origin: `https://${tunnelHostname}` },
        },
      }),
    ).toEqual({ allowed: true });

    for (const standaloneEnvironmentId of [undefined, "another-environment"]) {
      expect(
        authorizeCloudConnectNamedTalkRequest({
          config: { ...devDesktopConfig, mode: "web", devUrl: undefined },
          standaloneEnvironmentId,
          environmentId,
          ingress: activeIngress,
          session: ownerSession,
          request: validRequest,
        }),
      ).toEqual({ allowed: false, reason: "environment-not-allowed" });
    }

    // A production desktop cannot opt into the standalone route.
    expect(
      authorizeCloudConnectNamedTalkRequest({
        config: { ...devDesktopConfig, devUrl: undefined },
        standaloneEnvironmentId: environmentId,
        environmentId,
        ingress: activeIngress,
        session: ownerSession,
        request: validRequest,
      }),
    ).toEqual({ allowed: false, reason: "environment-not-allowed" });

    // Negative: missing or inactive tunnel evidence fails closed.
    for (const ingress of [
      { ...activeIngress, linkActive: false },
      { ...activeIngress, confirmedOriginMatches: false },
      { ...activeIngress, connectorRunning: false },
      { ...activeIngress, connectorReadyConnections: 0 },
      { ...activeIngress, connectorReadyConnections: null },
      { ...activeIngress, connectorHostname: null },
      { ...activeIngress, connectorHostname: "127.0.0.1" },
    ]) {
      expect(
        authorizeCloudConnectNamedTalkRequest({
          config: devDesktopConfig,
          environmentId,
          ingress,
          session: ownerSession,
          request: validRequest,
        }),
      ).toEqual({ allowed: false, reason: "ingress-not-active" });
    }

    // Negative: non-loopback TCP peer cannot spoof Cloudflare headers.
    expect(
      authorizeCloudConnectNamedTalkRequest({
        config: devDesktopConfig,
        environmentId,
        ingress: activeIngress,
        session: ownerSession,
        request: { ...validRequest, remoteAddress: "192.168.1.99", peerAddress: "192.168.1.99" },
      }),
    ).toEqual({ allowed: false, reason: "non-loopback-peer" });

    // Negative: unencrypted ingress (http or invalid cf-visitor) fails closed.
    for (const headers of [
      { ...validRequest.headers, "x-forwarded-proto": "http" },
      { ...validRequest.headers, "x-forwarded-proto": "https, http" },
      { ...validRequest.headers, "cf-visitor": '{"scheme":"http"}' },
      { ...validRequest.headers, "cf-visitor": "not-json" },
    ]) {
      expect(
        authorizeCloudConnectNamedTalkRequest({
          config: devDesktopConfig,
          environmentId,
          ingress: activeIngress,
          session: ownerSession,
          request: { ...validRequest, headers },
        }),
      ).toEqual({ allowed: false, reason: "unencrypted-ingress" });
    }

    // Negative: untrusted forwarding (missing/malformed CF-Ray, Tailscale, Forwarded) fails closed.
    for (const headers of [
      { ...validRequest.headers, "tailscale-user-login": "user@example.com" },
      { ...validRequest.headers, forwarded: "for=198.51.100.42;proto=https" },
      { ...validRequest.headers, "cf-ray": "not-a-ray" },
      { ...validRequest.headers, "cf-connecting-ip": "" },
    ]) {
      expect(
        authorizeCloudConnectNamedTalkRequest({
          config: devDesktopConfig,
          environmentId,
          ingress: activeIngress,
          session: ownerSession,
          request: { ...validRequest, headers },
        }),
      ).toEqual({ allowed: false, reason: "untrusted-forwarding" });
    }

    // Negative: Host or X-Forwarded-Host mismatch fails closed.
    for (const headers of [
      { ...validRequest.headers, host: "other-env.connect.t3.codes" },
      { ...validRequest.headers, host: "127.0.0.1:3773" },
      { ...validRequest.headers, "x-forwarded-host": "evil.example" },
    ]) {
      expect(
        authorizeCloudConnectNamedTalkRequest({
          config: devDesktopConfig,
          environmentId,
          ingress: activeIngress,
          session: ownerSession,
          request: { ...validRequest, headers },
        }),
      ).toEqual({ allowed: false, reason: "untrusted-host" });
    }

    // Negative: untrusted Origin fails closed.
    for (const origin of ["https://evil.example", `http://${tunnelHostname}`, "null", ""]) {
      expect(
        authorizeCloudConnectNamedTalkRequest({
          config: devDesktopConfig,
          environmentId,
          ingress: activeIngress,
          session: ownerSession,
          request: { ...validRequest, headers: { ...validRequest.headers, origin } },
        }),
      ).toEqual({ allowed: false, reason: "untrusted-origin" });
    }

    // Negative: non-owner principal or non-DPoP method fails closed.
    for (const session of [
      { ...ownerSession, subject: "one-time-token" },
      { ...ownerSession, subject: DESKTOP_BOOTSTRAP_SUBJECT },
      { ...ownerSession, method: "bearer-access-token" },
    ]) {
      expect(
        authorizeCloudConnectNamedTalkRequest({
          config: devDesktopConfig,
          environmentId,
          ingress: activeIngress,
          session,
          request: validRequest,
        }),
      ).toEqual({ allowed: false, reason: "non-owner-principal" });
    }

    // Negative: read-only session fails closed.
    expect(
      authorizeCloudConnectNamedTalkRequest({
        config: devDesktopConfig,
        environmentId,
        ingress: activeIngress,
        session: { ...ownerSession, scopes: [AuthOrchestrationReadScope] },
        request: validRequest,
      }),
    ).toEqual({ allowed: false, reason: "insufficient-scope" });

    // Negative: missing proof key binding fails closed.
    const { proofKeyThumbprint: _omittedThumbprint, ...ownerSessionWithoutProof } = ownerSession;
    expect(
      authorizeCloudConnectNamedTalkRequest({
        config: devDesktopConfig,
        environmentId,
        ingress: activeIngress,
        session: ownerSessionWithoutProof,
        request: validRequest,
      }),
    ).toEqual({ allowed: false, reason: "missing-proof-binding" });

    // Negative: generic media/rpc ticket or missing tokenId fails closed.
    const { webSocketTicket: _omittedTicket, ...ownerSessionWithoutTicket } = ownerSession;
    for (const webSocketTicket of [
      undefined,
      { audience: "media", tokenId: "ticket-jti-1", environmentId },
      { audience: "rpc", tokenId: "ticket-jti-1", environmentId },
      { audience: "voice-named-talk", environmentId },
    ]) {
      expect(
        authorizeCloudConnectNamedTalkRequest({
          config: devDesktopConfig,
          environmentId,
          ingress: activeIngress,
          session:
            webSocketTicket === undefined
              ? ownerSessionWithoutTicket
              : { ...ownerSessionWithoutTicket, webSocketTicket },
          request: validRequest,
        }),
      ).toEqual({ allowed: false, reason: "missing-dedicated-ticket" });
    }

    // Negative: mismatched environmentId fails closed.
    expect(
      authorizeCloudConnectNamedTalkRequest({
        config: devDesktopConfig,
        environmentId,
        ingress: activeIngress,
        session: {
          ...ownerSession,
          webSocketTicket: {
            audience: "voice-named-talk",
            tokenId: "ticket-jti-1",
            environmentId: EnvironmentId.make("env-other"),
          },
        },
        request: validRequest,
      }),
    ).toEqual({ allowed: false, reason: "environment-mismatch" });
  });

  it("enforces single-use WebSocket ticket anti-replay with TTL pruning", () => {
    const guard = createSingleUseTicketGuard({ ttlMs: 1_000, maxEntries: 2 });
    expect(guard.consume("ticket-a", 100)).toBe(true);
    expect(guard.consume("ticket-a", 200)).toBe(false);
    expect(guard.consume("ticket-b", 200)).toBe(true);
    // Still rejects replay before TTL expiry.
    expect(guard.consume("ticket-a", 1_099)).toBe(false);
    // Expired entries are pruned once past TTL.
    expect(guard.consume("ticket-c", 1_201)).toBe(true);
  });

  it("parses only allowed named speech modes and rejects elevenlabs", () => {
    expect(parseNamedTalkSpeechMode("gemini-live")).toBe("gemini-live");
    expect(parseNamedTalkSpeechMode("google-split")).toBe("google-split");
    expect(parseNamedTalkSpeechMode("fixture")).toBe("fixture");
    expect(parseNamedTalkSpeechMode("elevenlabs")).toBeNull();
    expect(parseNamedTalkSpeechMode("")).toBeNull();
  });

  it("fails closed with config stage on invalid worker key, non-absolute socket directory, or missing/invalid Gemini Live API key", async () => {
    const open = makeNamedTalkOpener();
    const controller = new AbortController();
    const baseInvalid = {
      directory: "/tmp/t3-talk-invalid-check",
      workerKey: "d".repeat(64),
      environmentId: "env-test",
      threadId: ThreadId.make("thread-test"),
      modelSelection: {
        instanceId: ProviderInstanceId.make("antigravity"),
        model: "gemini-4-neon",
      },
      title: "Test thread",
      url: "wss://example.livekit.cloud",
      apiKey: "APIkey",
      apiSecret: "secret",
      geminiApiKey: `AIza${"f".repeat(35)}`,
      signal: controller.signal,
      nowSeconds: async () => 1,
      onRun: () => undefined,
      onAcknowledgment: () => undefined,
      submit: async () => ({ status: "completed", text: "" }),
      ended: () => undefined,
      audit: () => undefined,
    };
    await expect(
      open({ ...baseInvalid, directory: "relative/path", workerKey: "not-hex" }),
    ).rejects.toMatchObject(new NamedTalkStartupError({ stage: "config", reason: "config" }));
    await expect(open({ ...baseInvalid, geminiApiKey: undefined })).rejects.toMatchObject(
      new NamedTalkStartupError({ stage: "config", reason: "config" }),
    );
    await expect(
      open({ ...baseInvalid, geminiApiKey: "not-a-valid-gemini-key" }),
    ).rejects.toMatchObject(new NamedTalkStartupError({ stage: "config", reason: "config" }));
  });

  it.live(
    "defaults to gemini-live, delivers Gemini key only after worker auth without leaking in metadata or audit, rejects disallowed modes, denies concurrent attempts, supports rotation, and cleans up stale sockets",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const dir = yield* fs.makeTempDirectoryScoped({
          directory: "/tmp",
          prefix: "t3-talk-mode-",
        });
        yield* fs.chmod(dir, 0o700);
        const workerKey = "d".repeat(64);
        const environmentId = "env-gemini-strict";
        const geminiKeyV1 = `AIza${"1".repeat(35)}`;
        const geminiKeyV2 = `AQ.Ab8RN6${"2".repeat(44)}`;
        let announcedMode: "fixture" | "google-split" | "gemini-live" = "fixture";
        let lastMetadata: Record<string, unknown> | undefined;
        let lastRawMetadata = "";
        let lastRoom = "";
        let lastGrantedGeminiKey: string | undefined;
        const auditLog: Array<{ event: string; details: Record<string, string> }> = [];
        const open = makeNamedTalkOpener(() => ({
          dispatch: {
            createDispatch: async (room, _agent, options) => {
              lastRawMetadata = options?.metadata ?? "{}";
              const metadata = JSON.parse(lastRawMetadata) as Record<string, unknown>;
              lastMetadata = metadata;
              lastRoom = room;
              // Negative check: wrong worker key never receives grant or geminiApiKey.
              await expect(
                connectNamedTalkWorker(metadata, room, {
                  T3_DEV_NAMED_TALK_SOCKET_DIR: dir,
                  T3_DEV_NAMED_TALK_WORKER_KEY: "e".repeat(64),
                  T3_DEV_NAMED_TALK_ENVIRONMENT_ID: environmentId,
                }),
              ).rejects.toThrow("channel closed");
              const job = await connectNamedTalkWorker(metadata, room, {
                T3_DEV_NAMED_TALK_SOCKET_DIR: dir,
                T3_DEV_NAMED_TALK_WORKER_KEY: workerKey,
                T3_DEV_NAMED_TALK_ENVIRONMENT_ID: environmentId,
              });
              lastGrantedGeminiKey = job.geminiApiKey;
              job.ready(
                () => undefined,
                () => undefined,
                announcedMode,
              );
              return { id: "dispatch-mode-test" } as never;
            },
          },
          rooms: { deleteRoom: async () => undefined },
        }));
        yield* Effect.promise(async () => {
          const baseInput = {
            directory: dir,
            workerKey,
            environmentId,
            threadId: ThreadId.make("thread-any-dev"),
            modelSelection: {
              instanceId: ProviderInstanceId.make("antigravity"),
              model: "gemini-4-neon",
            },
            title: "Any Dev thread",
            url: "wss://example.livekit.cloud",
            apiKey: "APIkey",
            apiSecret: "secret",
            geminiApiKey: geminiKeyV1,
            signal: new AbortController().signal,
            nowSeconds: async () => 1,
            onRun: () => undefined,
            onAcknowledgment: () => undefined,
            submit: async () => ({ status: "completed", text: "" }),
            ended: () => undefined,
            audit: (event: string, details: Record<string, string>) => {
              auditLog.push({ event, details });
            },
          };

          // Defaults to gemini-live and immediately rejects fixture and Chirp (google-split).
          for (const disallowedMode of ["fixture", "google-split"] as const) {
            announcedMode = disallowedMode;
            await expect(open(baseInput)).rejects.toMatchObject(
              new NamedTalkStartupError({
                stage: "named-worker-auth",
                reason: "speech-mode-mismatch",
              }),
            );
          }

          // Accepts gemini-live, delivers key only over authenticated grant, and denies concurrent attempts.
          announcedMode = "gemini-live";
          const session = await open(baseInput);
          expect(session.speechMode).toBe("gemini-live");
          expect(lastGrantedGeminiKey).toBe(geminiKeyV1);
          expect(lastRawMetadata).not.toContain(geminiKeyV1);
          expect(JSON.stringify(auditLog)).not.toContain(geminiKeyV1);
          await expect(
            open({ ...baseInput, threadId: ThreadId.make("thread-concurrent") }),
          ).rejects.toMatchObject(
            new NamedTalkStartupError({
              stage: "named-dispatch",
              reason: "concurrent-session",
            }),
          );

          const staleMetadata = lastMetadata!;
          const staleRoom = lastRoom;
          await session.stop();

          // Stale attempt socket cannot be claimed after stop.
          await expect(
            connectNamedTalkWorker(staleMetadata, staleRoom, {
              T3_DEV_NAMED_TALK_SOCKET_DIR: dir,
              T3_DEV_NAMED_TALK_WORKER_KEY: workerKey,
              T3_DEV_NAMED_TALK_ENVIRONMENT_ID: environmentId,
            }),
          ).rejects.toThrow("channel closed");

          // After stop, a subsequent attempt with a rotated key delivers the new key immediately.
          const next = await open({
            ...baseInput,
            geminiApiKey: geminiKeyV2,
            threadId: ThreadId.make("thread-second-dev"),
            modelSelection: {
              instanceId: ProviderInstanceId.make("anthropic"),
              model: "claude-sonnet-4-6",
            },
          });
          expect(next.speechMode).toBe("gemini-live");
          expect(lastGrantedGeminiKey).toBe(geminiKeyV2);
          expect(lastRawMetadata).not.toContain(geminiKeyV2);
          expect(JSON.stringify(auditLog)).not.toContain(geminiKeyV2);
          await next.stop();
        });
      }).pipe(Effect.provide(NodeFileSystem.layer)),
  );

  it.live("delivers initial geminiVoice on grant and pushes live voice switches via setVoice", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const dir = yield* fs.makeTempDirectoryScoped({
        directory: "/tmp",
        prefix: "t3-talk-voice-",
      });
      yield* fs.chmod(dir, 0o700);
      const workerKey = "f".repeat(64);
      const environmentId = "env-gemini-voice-live";
      const geminiKey = `AIza${"9".repeat(35)}`;
      const voiceEvents: Array<string | undefined> = [];
      let voiceChangeWaiter = Promise.withResolvers<void>();
      let activeWorkerJob: Awaited<ReturnType<typeof connectNamedTalkWorker>> | undefined;
      const open = makeNamedTalkOpener(() => ({
        dispatch: {
          createDispatch: async (room, _agent, options) => {
            const metadata = JSON.parse(options?.metadata ?? "{}") as Record<string, unknown>;
            const job = await connectNamedTalkWorker(metadata, room, {
              T3_DEV_NAMED_TALK_SOCKET_DIR: dir,
              T3_DEV_NAMED_TALK_WORKER_KEY: workerKey,
              T3_DEV_NAMED_TALK_ENVIRONMENT_ID: environmentId,
            });
            activeWorkerJob = job;
            job.ready(
              () => undefined,
              () => undefined,
              "gemini-live",
              (voice) => {
                voiceEvents.push(voice);
                voiceChangeWaiter.resolve();
              },
            );
            return { id: "dispatch-voice-live" } as never;
          },
        },
        rooms: { deleteRoom: async () => undefined },
      }));

      yield* Effect.promise(async () => {
        const session = await open({
          directory: dir,
          workerKey,
          environmentId,
          threadId: ThreadId.make("thread-voice-live"),
          modelSelection: {
            instanceId: ProviderInstanceId.make("antigravity"),
            model: "gemini-4-neon",
          },
          title: "Voice Live",
          url: "wss://example.livekit.cloud",
          apiKey: "APIkey",
          apiSecret: "secret",
          geminiApiKey: geminiKey,
          geminiVoice: "Aoede",
          signal: new AbortController().signal,
          nowSeconds: async () => 1,
          onRun: () => undefined,
          onAcknowledgment: () => undefined,
          submit: async () => ({ status: "completed", text: "" }),
          ended: () => undefined,
          audit: () => undefined,
        });

        expect(activeWorkerJob?.geminiVoice).toBe("Aoede");
        expect(activeWorkerJob?.getGeminiVoice()).toBe("Aoede");

        session.setVoice?.("Kore");
        await voiceChangeWaiter.promise;
        expect(activeWorkerJob?.getGeminiVoice()).toBe("Kore");

        voiceChangeWaiter = Promise.withResolvers<void>();
        session.setVoice?.("");
        await voiceChangeWaiter.promise;
        expect(activeWorkerJob?.getGeminiVoice()).toBeUndefined();
        expect(voiceEvents).toEqual(["Kore", undefined]);

        await session.stop();
      });
    }).pipe(Effect.provide(NodeFileSystem.layer)),
  );
});

describe("NamedLiveKitTalk bounded session lifecycle (Gate 2) and bounded per-turn wait (Gate 1)", () => {
  const modelSelection = {
    instanceId: ProviderInstanceId.make("antigravity"),
    model: "gemini-4-neon",
  };
  const threadId = ThreadId.make("super-thread-audio");
  const workerKey = "f".repeat(64);
  const geminiApiKey = `AIza${"g".repeat(35)}`;

  function createHarness(directory: string) {
    const deletedRooms: string[] = [];
    const createdRooms: string[] = [];
    const audits: Array<{ event: string; details: Record<string, string> }> = [];
    let activeSocket: NodeNet.Socket | undefined;
    type WorkerFrame = Record<string, unknown>;
    const received: Array<WorkerFrame> = [];
    const waiters: Array<{
      match: (frame: WorkerFrame) => boolean;
      resolve: (f: WorkerFrame) => void;
    }> = [];
    const nextFrame = (match: (frame: WorkerFrame) => boolean) =>
      new Promise<WorkerFrame>((resolve) => {
        const found = received.find(match);
        if (found) resolve(found);
        else waiters.push({ match, resolve });
      });

    const open = makeNamedTalkOpener(() => ({
      dispatch: {
        createDispatch: async (room: string, _agent: string, options?: { metadata?: string }) => {
          createdRooms.push(room);
          const meta = JSON.parse(options?.metadata ?? "{}") as {
            correlationId: string;
            environmentId: string;
            threadId: string;
          };
          const socket = NodeNet.createConnection(NodePath.join(directory, meta.correlationId));
          activeSocket = socket;
          socket.on("error", () => undefined);
          let pending = "";
          socket.on("data", (chunk: string) => {
            pending += chunk;
            let boundary: number;
            while ((boundary = pending.indexOf("\n")) >= 0) {
              const frame = JSON.parse(pending.slice(0, boundary)) as WorkerFrame;
              pending = pending.slice(boundary + 1);
              received.push(frame);
              for (const waiter of waiters.filter((entry) => entry.match(frame))) {
                waiters.splice(waiters.indexOf(waiter), 1);
                waiter.resolve(frame);
              }
            }
          });
          socket.setEncoding("utf8").once("data", () => {
            socket.write(JSON.stringify({ type: "ready", speechMode: "gemini-live" }) + "\n");
          });
          socket.once("connect", () => {
            socket.write(
              JSON.stringify({
                type: "claim",
                protocol: "t3-dev-talk-v1",
                room,
                environmentId: meta.environmentId,
                threadId: meta.threadId,
                key: workerKey,
              }) + "\n",
            );
          });
          return { id: `dispatch-${createdRooms.length}` } as never;
        },
      },
      rooms: {
        deleteRoom: async (room: string) => {
          deletedRooms.push(room);
        },
      },
    }));

    const openSession = (
      options: {
        submit?: Parameters<typeof open>[0]["submit"];
        ended?: () => void;
        idleTimeoutMs?: number;
        maxLifetimeMs?: number;
        isBusy?: () => Promise<boolean> | boolean;
        onTranscript?: Parameters<typeof open>[0]["onTranscript"];
        resumeTalkSessionId?: string;
        sharedOwnerId?: string;
        interruptTask?: Parameters<typeof open>[0]["interruptTask"];
        onLocalTurn?: Parameters<typeof open>[0]["onLocalTurn"];
      } = {},
    ) =>
      open({
        directory,
        workerKey,
        environmentId: "env-lifecycle",
        sharedOwnerId: options.sharedOwnerId,
        threadId,
        modelSelection,
        title: "Superbot",
        url: "wss://example.livekit.cloud",
        apiKey: "APIkey",
        apiSecret: "secret",
        geminiApiKey,
        signal: new AbortController().signal,
        nowSeconds: async () => 1_777_000_000,
        ...(options.idleTimeoutMs !== undefined ? { idleTimeoutMs: options.idleTimeoutMs } : {}),
        ...(options.maxLifetimeMs !== undefined ? { maxLifetimeMs: options.maxLifetimeMs } : {}),
        ...(options.isBusy !== undefined ? { isBusy: options.isBusy } : {}),
        ...(options.onTranscript !== undefined ? { onTranscript: options.onTranscript } : {}),
        ...(options.resumeTalkSessionId !== undefined
          ? { resumeTalkSessionId: options.resumeTalkSessionId }
          : {}),
        ...(options.interruptTask !== undefined ? { interruptTask: options.interruptTask } : {}),
        ...(options.onLocalTurn !== undefined ? { onLocalTurn: options.onLocalTurn } : {}),
        onRun: () => undefined,
        onAcknowledgment: () => undefined,
        submit: options.submit ?? (async () => ({ status: "completed", text: "ok" })),
        ended: options.ended ?? (() => undefined),
        audit: (event, details) => audits.push({ event, details }),
      });

    const writeFrame = (frame: object) => activeSocket!.write(JSON.stringify(frame) + "\n");

    return {
      openSession,
      getSocket: () => activeSocket!,
      writeFrame,
      nextFrame,
      deletedRooms,
      createdRooms,
      audits,
    };
  }

  it("hands the same room and microphone to the next owner device while fencing stale controls", async () => {
    const directory = await NodeFSP.mkdtemp("/tmp/t3-share-");
    const harness = createHarness(directory);
    const ended = vi.fn();
    const first = await harness.openSession({ sharedOwnerId: "owner", ended });
    try {
      await expect(
        harness.openSession({ sharedOwnerId: "other", resumeTalkSessionId: first.talkSessionId! }),
      ).rejects.toMatchObject({ reason: "concurrent-session" });
      const second = await harness.openSession({ sharedOwnerId: "owner" });
      try {
        expect(ended).toHaveBeenCalledOnce();
        expect(second.talkSessionId).not.toBe(first.talkSessionId);
        const claims = (token: string) =>
          JSON.parse(Buffer.from(token.split(".")[1]!, "base64url").toString());
        expect(claims(second.token).sub).toBe(claims(first.token).sub);
        expect(claims(second.token).video.room).toBe(claims(first.token).video.room);
        await first.stop();
        await expect(
          harness.openSession({
            sharedOwnerId: "owner",
            resumeTalkSessionId: first.talkSessionId!,
          }),
        ).rejects.toMatchObject({ reason: "concurrent-session" });
        expect(harness.createdRooms).toHaveLength(1);
        expect(harness.deletedRooms).toHaveLength(0);
      } finally {
        await second.stop();
      }
      expect(harness.deletedRooms).toEqual(harness.createdRooms);
    } finally {
      await first.stop();
      await NodeFSP.rm(directory, { recursive: true, force: true });
    }
  });

  it("enforces bounded idle timeout (180s default), pauses idle countdown during an active >35s turn, deletes the room cleanly, and allows immediate reuse", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    const directory = await NodeFSP.mkdtemp("/tmp/t3-idle-");
    await NodeFSP.chmod(directory, 0o700);
    const harness = createHarness(directory);
    const holdTurn = Promise.withResolvers<{ status: string; text: string }>();
    const turnStarted = Promise.withResolvers<void>();
    const ended1 = Promise.withResolvers<void>();
    let ended1Count = 0;

    try {
      const session1 = await harness.openSession({
        submit: async (_op, _text, onRun, _signal, _onText, _completedOnly, onAccepted) => {
          onAccepted?.();
          onRun("run-long-120s", "msg-long-120s");
          turnStarted.resolve();
          return await holdTurn.promise;
        },
        ended: () => {
          ended1Count += 1;
          ended1.resolve();
        },
      });

      // Idle for 100s (< 180s): still open.
      await vi.advanceTimersByTimeAsync(100_000);
      expect(harness.deletedRooms).toEqual([]);
      expect(ended1Count).toBe(0);

      // Start an active turn at t = 100s and hold it for 120s (crossing t = 180s and >35s).
      harness
        .getSocket()
        .write(JSON.stringify({ type: "turn", turnId: "turn-1", text: "Long task" }) + "\n");
      await turnStarted.promise;
      await vi.advanceTimersByTimeAsync(120_000);
      expect(harness.deletedRooms).toEqual([]);
      expect(ended1Count).toBe(0);

      // Complete the turn at t = 220s; idle timer re-arms for a fresh 180s.
      holdTurn.resolve({ status: "completed", text: "Finished after 120s." });
      await vi.advanceTimersByTimeAsync(10);
      await vi.advanceTimersByTimeAsync(NAMED_TALK_IDLE_TIMEOUT_MS - 1_000);
      expect(harness.deletedRooms).toEqual([]);
      expect(ended1Count).toBe(0);

      // Crossing 180s of post-turn idle tears down the room with zero accidental paid idle lifetime.
      await vi.advanceTimersByTimeAsync(1_500);
      await ended1.promise;
      expect(ended1Count).toBe(1);
      expect(harness.deletedRooms).toEqual([harness.createdRooms[0]]);
      expect(harness.audits.some((a) => a.event === "idle-timeout")).toBe(true);
      await session1.stop();

      // Immediate reuse after idle-timeout succeeds cleanly without lease collision.
      const session2 = await harness.openSession();
      expect(harness.createdRooms).toHaveLength(2);
      await session2.stop();
      expect(harness.deletedRooms).toEqual(harness.createdRooms);
    } finally {
      vi.useRealTimers();
      await NodeFSP.rm(directory, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it("runs as a permanent session with zero timeouts, forwards transcript lines, drops echoes of its own speech, and lets a resume preempt its own stale lease", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    const directory = await NodeFSP.mkdtemp("/tmp/t3-perm-");
    await NodeFSP.chmod(directory, 0o700);
    const harness = createHarness(directory);
    const transcript: Array<{ role: string; id: string; text: string }> = [];
    const turnDone = Promise.withResolvers<void>();
    const localTurns: Array<{ turnId: string; route: string }> = [];
    let submitted = 0;
    let ended1 = 0;
    try {
      expect(resolveNamedTalkTimeoutMs(0)).toBe(0);
      expect(resolveNamedTalkTimeoutMs(-5)).toBe(1);
      const session1 = await harness.openSession({
        idleTimeoutMs: 0,
        maxLifetimeMs: 0,
        onTranscript: (entry) => {
          transcript.push(entry);
          if (entry.role === "assistant") turnDone.resolve();
        },
        onLocalTurn: (exchange) => localTurns.push(exchange),
        submit: async (_op, _text, onRun, _signal, _onText, _completedOnly, onAccepted) => {
          submitted += 1;
          onAccepted?.();
          onRun("run-1", "msg-1");
          return { status: "completed", text: "Deploy is green." };
        },
        ended: () => {
          ended1 += 1;
        },
      });
      expect(session1.talkSessionId).toMatch(/^[a-zA-Z0-9_-]{1,128}$/);

      await vi.advanceTimersByTimeAsync(2 * 60 * 60_000);
      expect(harness.deletedRooms).toEqual([]);
      expect(ended1).toBe(0);

      harness
        .getSocket()
        .write(JSON.stringify({ type: "turn", turnId: "turn-1", text: "Is it green?" }) + "\n");
      await turnDone.promise;
      expect(transcript).toEqual([
        { role: "user", id: "turn-1", text: "Is it green?" },
        { role: "assistant", id: "run-1", text: "Deploy is green." },
      ]);

      // The mic hears the spoken reply back, slightly mis-transcribed: no new thread turn.
      harness.writeFrame({ type: "turn", turnId: "turn-echo", text: "deploy is green" });
      expect(await harness.nextFrame((frame) => frame.turnId === "turn-echo")).toEqual({
        type: "result",
        status: "ignored",
        turnId: "turn-echo",
        text: "",
      });
      expect(submitted).toBe(1);
      expect(harness.audits.some((a) => a.event === "echo-suppressed")).toBe(true);

      // A worker-answered exchange reaches the live transcript and the echo guard.
      harness.writeFrame({
        type: "local-turn",
        turnId: "local-1",
        route: "answer",
        text: "Which branch am I on?",
        answer: "You are on the main branch.",
      });
      harness.writeFrame({
        type: "turn",
        turnId: "turn-echo-local",
        text: "you are on the main branch",
        effort: "light",
      });
      await harness.nextFrame((frame) => frame.turnId === "turn-echo-local");
      expect(transcript.slice(2)).toEqual([
        { role: "user", id: "local-1", text: "Which branch am I on?" },
        { role: "assistant", id: "local-1-answer", text: "You are on the main branch." },
      ]);
      expect(localTurns).toMatchObject([{ turnId: "local-1", route: "answer" }]);
      expect(submitted).toBe(1);

      await expect(harness.openSession()).rejects.toMatchObject({ reason: "concurrent-session" });
      const session2 = await harness.openSession({
        resumeTalkSessionId: String(session1.talkSessionId),
      });
      expect(ended1).toBe(1);
      expect(harness.deletedRooms).toEqual([harness.createdRooms[0]]);
      expect(harness.audits.some((a) => a.event === "resume-preempt")).toBe(true);
      await session2.stop();
    } finally {
      vi.useRealTimers();
      await NodeFSP.rm(directory, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it("interrupts only tasks offered in the latest now map and sends each map change once", async () => {
    const directory = await NodeFSP.mkdtemp("/tmp/t3-cmd-");
    await NodeFSP.chmod(directory, 0o700);
    const harness = createHarness(directory);
    const interrupted: Array<{ threadId: string; runId: string; turnId: string }> = [];
    try {
      const session = await harness.openSession({
        idleTimeoutMs: 0,
        maxLifetimeMs: 0,
        interruptTask: async (task) => {
          interrupted.push(task);
        },
      });
      const map = {
        text: "## work (as of 10:00:00)",
        sections: [{ name: "work" as const, asOf: 1 }],
        tasks: [{ threadId: "thread-a", title: "Fix login", status: "running", runId: "run-a" }],
        where: {
          environment: "Studio Mac",
          project: "t3code",
          thread: "Superbot",
          branch: null,
          worktree: null,
        },
        who: { superbot: { provider: "antigravity", model: "gemini-4-neon" }, workers: [] },
      };
      session.publishNowMap?.(map, 1);
      session.publishNowMap?.(map, 2);
      session.publishNowMap?.({ ...map, text: "## work (as of 10:00:05)" }, 3);
      const nowFrames = [
        await harness.nextFrame((frame) => frame.type === "now" && frame.version === 1),
        await harness.nextFrame((frame) => frame.type === "now" && frame.version === 2),
      ];
      expect(nowFrames.map((frame) => [frame.builtAt, frame.text])).toEqual([
        [1, "## work (as of 10:00:00)"],
        [3, "## work (as of 10:00:05)"],
      ]);

      harness.writeFrame({
        type: "command",
        turnId: "cmd-unknown",
        action: "interrupt-task",
        threadId: "thread-b",
        runId: "run-b",
      });
      expect(await harness.nextFrame((frame) => frame.turnId === "cmd-unknown")).toEqual({
        type: "command-result",
        turnId: "cmd-unknown",
        ok: false,
      });
      expect(interrupted).toEqual([]);

      harness.writeFrame({
        type: "command",
        turnId: "cmd-known",
        action: "interrupt-task",
        threadId: "thread-a",
        runId: "run-a",
      });
      expect(await harness.nextFrame((frame) => frame.turnId === "cmd-known")).toEqual({
        type: "command-result",
        turnId: "cmd-known",
        ok: true,
      });
      expect(interrupted).toEqual([{ threadId: "thread-a", runId: "run-a", turnId: "cmd-known" }]);
      await session.stop();
    } finally {
      await NodeFSP.rm(directory, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it("defers idle timeout while the bound thread has an active non-voice run and tears down once idle", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    const directory = await NodeFSP.mkdtemp("/tmp/t3-idle-busy-");
    await NodeFSP.chmod(directory, 0o700);
    const harness = createHarness(directory);
    const ended = Promise.withResolvers<void>();
    let endedCount = 0;
    let threadBusy = true;

    try {
      const session = await harness.openSession({
        isBusy: async () => threadBusy,
        ended: () => {
          endedCount += 1;
          ended.resolve();
        },
      });

      // Crossing idle timeout while a non-voice thread run is active defers teardown.
      await vi.advanceTimersByTimeAsync(NAMED_TALK_IDLE_TIMEOUT_MS + 1_000);
      expect(harness.deletedRooms).toEqual([]);
      expect(endedCount).toBe(0);
      expect(harness.audits.some((a) => a.event === "idle-timeout-deferred")).toBe(true);

      // Once the bound thread becomes idle, one full idle window tears down the room.
      threadBusy = false;
      await vi.advanceTimersByTimeAsync(NAMED_TALK_IDLE_TIMEOUT_MS + 1_000);
      await ended.promise;
      expect(endedCount).toBe(1);
      expect(harness.deletedRooms).toEqual([harness.createdRooms[0]]);
      expect(harness.audits.some((a) => a.event === "idle-timeout")).toBe(true);
      await session.stop();
    } finally {
      vi.useRealTimers();
      await NodeFSP.rm(directory, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it("enforces bounded absolute session lifetime (30m default) even under continuous turn activity past 310s, aborts active turn, deletes room, and allows immediate reuse", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    const directory = await NodeFSP.mkdtemp("/tmp/t3-maxlife-");
    await NodeFSP.chmod(directory, 0o700);
    const harness = createHarness(directory);
    const ended1 = Promise.withResolvers<void>();
    let lastSignal: AbortSignal | undefined;
    let turnIndex = 0;

    try {
      const session1 = await harness.openSession({
        submit: async (_op, _text, onRun, signal, _onText, _completedOnly, onAccepted) => {
          turnIndex += 1;
          lastSignal = signal;
          onAccepted?.();
          onRun(`run-${turnIndex}`, `msg-${turnIndex}`);
          if (turnIndex === 20) {
            return await new Promise<{ status: string; text: string }>((resolve) => {
              signal.addEventListener("abort", () => resolve({ status: "interrupted", text: "" }), {
                once: true,
              });
            });
          }
          return { status: "completed", text: `Reply ${turnIndex}` };
        },
        ended: () => ended1.resolve(),
      });

      // Keep resetting idle timer every 90s for 19 turns (1,710s >> old 310s timeout): stays alive.
      for (let i = 1; i <= 19; i += 1) {
        await vi.advanceTimersByTimeAsync(90_000);
        harness
          .getSocket()
          .write(JSON.stringify({ type: "turn", turnId: `turn-${i}`, text: `Turn ${i}` }) + "\n");
        await vi.advanceTimersByTimeAsync(10);
      }
      expect(harness.deletedRooms).toEqual([]);

      // Start turn 20 at t = 1,710.19s and hold it past the 1,800s (30m) absolute ceiling.
      harness
        .getSocket()
        .write(
          JSON.stringify({ type: "turn", turnId: "turn-20", text: "Active at ceiling" }) + "\n",
        );
      await vi.advanceTimersByTimeAsync(90_000);
      await ended1.promise;

      expect(lastSignal?.aborted).toBe(true);
      expect(harness.deletedRooms).toEqual([harness.createdRooms[0]]);
      expect(harness.audits.some((a) => a.event === "max-lifetime-timeout")).toBe(true);
      await session1.stop();

      // Immediate reuse after absolute-lifetime expiry succeeds cleanly.
      const session2 = await harness.openSession();
      expect(harness.createdRooms).toHaveLength(2);
      await session2.stop();
      expect(harness.deletedRooms).toEqual(harness.createdRooms);
    } finally {
      vi.useRealTimers();
      await NodeFSP.rm(directory, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it("cleans up timers, active turn, socket, room, and lease on explicit stop() and worker disconnect, with zero leaked timer callbacks on reuse", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    const directory = await NodeFSP.mkdtemp("/tmp/t3-cleanup-");
    await NodeFSP.chmod(directory, 0o700);
    const harness = createHarness(directory);
    let signal1: AbortSignal | undefined;
    let signal2: AbortSignal | undefined;
    const started1 = Promise.withResolvers<void>();
    const started2 = Promise.withResolvers<void>();
    let ended1Called = false;
    const ended2 = Promise.withResolvers<void>();

    try {
      // 1. Explicit stop() mid-turn.
      const session1 = await harness.openSession({
        submit: async (_op, _text, onRun, signal, _onText, _completedOnly, onAccepted) => {
          signal1 = signal;
          onAccepted?.();
          onRun("run-stop-1", "msg-stop-1");
          started1.resolve();
          return await new Promise<{ status: string; text: string }>((resolve) => {
            signal.addEventListener("abort", () => resolve({ status: "interrupted", text: "" }), {
              once: true,
            });
          });
        },
        ended: () => {
          ended1Called = true;
        },
      });
      harness
        .getSocket()
        .write(
          JSON.stringify({ type: "turn", turnId: "stop-turn-1", text: "Hold for stop" }) + "\n",
        );
      await started1.promise;
      await session1.stop();
      expect(signal1?.aborted).toBe(true);
      expect(harness.deletedRooms).toEqual([harness.createdRooms[0]]);

      // Advance synthetic clock by 1 hour: stopped session's timers were cleared (zero callbacks).
      await vi.advanceTimersByTimeAsync(NAMED_TALK_MAX_LIFETIME_MS * 2);
      expect(ended1Called).toBe(false);
      expect(harness.audits.filter((a) => a.event.includes("timeout"))).toEqual([]);

      // 2. Immediate reuse after stop(), then abrupt worker disconnect mid-turn.
      const session2 = await harness.openSession({
        submit: async (_op, _text, onRun, signal, _onText, _completedOnly, onAccepted) => {
          signal2 = signal;
          onAccepted?.();
          onRun("run-disc-2", "msg-disc-2");
          started2.resolve();
          return await new Promise<{ status: string; text: string }>((resolve) => {
            signal.addEventListener("abort", () => resolve({ status: "interrupted", text: "" }), {
              once: true,
            });
          });
        },
        ended: () => ended2.resolve(),
      });
      harness
        .getSocket()
        .write(
          JSON.stringify({ type: "turn", turnId: "disc-turn-2", text: "Hold for disconnect" }) +
            "\n",
        );
      await started2.promise;
      harness.getSocket().destroy();
      await ended2.promise;

      // Room deleted and lease already released before ended() fired.
      expect(signal2?.aborted).toBe(true);
      expect(harness.deletedRooms).toEqual([harness.createdRooms[0], harness.createdRooms[1]]);
      await session2.stop();

      // 3. Immediate reuse after worker disconnect succeeds cleanly.
      const session3 = await harness.openSession();
      expect(harness.createdRooms).toHaveLength(3);
      await session3.stop();
      expect(harness.deletedRooms).toEqual(harness.createdRooms);
    } finally {
      vi.useRealTimers();
      await NodeFSP.rm(directory, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it("bounds NamedTalkThreadWork waitForThread to NAMED_TALK_TURN_TIMEOUT_MS (180s), stops progress stream on timeout, and emits only run-scoped sanitized milestones", async () => {
    const target = {
      projectId: ProjectId.make("proj-1"),
      threadId: ThreadId.make("thread-1"),
    };
    const runId = RunId.make("run-bound-1");
    const observedTimeouts: number[] = [];
    const milestones: Array<{ runId: string; sequence: number; milestone: string }> = [];

    const threads = {
      getThreadEventSequence: () => Effect.succeed(5),
      sendToThread: () =>
        Effect.succeed({
          message: { id: "msg-1" },
          run: { id: runId, status: "running" },
          delivery: "started",
        } as never),
      streamStoredEventsFrom: () =>
        Stream.fromIterable([
          // Hidden reasoning / raw command / wrong runId must never leak.
          {
            event: {
              type: "turn-item.updated",
              payload: { runId, type: "reasoning", status: "in_progress", text: "hidden secret" },
            },
          },
          {
            event: {
              type: "turn-item.updated",
              payload: { runId: "other-run", type: "file_search", status: "in_progress" },
            },
          },
          {
            event: {
              type: "turn-item.updated",
              payload: { runId, type: "file_search", status: "in_progress", query: "secret-key" },
            },
          },
        ] as never).pipe(Stream.concat(Stream.never)) as never,
      waitForThread: (input: { timeoutMs: number }) => {
        observedTimeouts.push(input.timeoutMs);
        return Effect.succeed({ run: { id: runId, status: "running" }, timedOut: true } as never);
      },
      interruptThread: () => Effect.void,
      dispatch: () => Effect.void,
      getProjectThreadRecords: () => Effect.succeed({ messages: [] } as never),
    } as never;

    const realtime = {
      find: () => Effect.succeed({ target, title: "Superbot", modelSelection }),
      watch: () => Effect.succeed(Effect.succeed(null)),
    } as never;

    const submit = bindNamedTalkThreadWork(threads, realtime, target, "Superbot", modelSelection);
    const result = await submit(
      "op-1",
      "Check deployment status",
      () => undefined,
      new AbortController().signal,
      undefined,
      true,
      () => undefined,
      (progress) => milestones.push(progress),
    );

    expect(observedTimeouts).toEqual([NAMED_TALK_TURN_TIMEOUT_MS]);
    expect(NAMED_TALK_TURN_TIMEOUT_MS).toBe(180_000);
    expect(result).toEqual({ status: "timed_out", text: "" });
    expect(milestones).toEqual([{ runId, sequence: 1, milestone: "inspecting_files" }]);
  });
});

describe("authorizePairedDeviceNamedTalkMint and authorizePairedDeviceNamedTalkRequest", () => {
  const devConfig = {
    mode: "desktop" as const,
    devUrl: new URL("http://127.0.0.1:5733"),
    host: "0.0.0.0",
    tailscaleServeEnabled: false,
  };
  const environmentId = EnvironmentId.make("env-paired-talk-1");
  const sessionId = AuthSessionId.make("session-iphone-paired-1");
  const attestationSecret = "owner-local-proxy-attestation-secret-value-0123456789";
  const attestationSha256 = NodeCrypto.createHash("sha256").update(attestationSecret).digest("hex");
  const nowMs = Date.parse("2026-11-28T22:00:00.000Z");

  const attestedGrant: DevNamedTalkPairedGrant = {
    version: 1,
    environmentId,
    sessionId,
    proofKeyThumbprint: "jkt-iphone-device-1",
    allowedHost: "direct-iphone-test.trycloudflare.com",
    ingressMode: "attested-https-proxy",
    ingressAttestationSha256: attestationSha256,
    expiresAt: "2026-11-29T22:00:00.000Z",
  };

  const inactiveCloudIngress = {
    linkActive: false,
    confirmedOriginMatches: false,
    connectorRunning: false,
    connectorReadyConnections: null,
    connectorHostname: null,
  };

  const activeCloudIngress = {
    linkActive: true,
    confirmedOriginMatches: true,
    connectorRunning: true,
    connectorReadyConnections: 4,
    connectorHostname: "mini-owner.connect.t3.codes",
  };

  const validAttestedRequest = {
    remoteAddress: "127.0.0.1",
    peerAddress: "127.0.0.1",
    headers: {
      host: "direct-iphone-test.trycloudflare.com",
      "x-forwarded-proto": "https",
      "cf-visitor": '{"scheme":"https"}',
      "cf-ray": "9a1b2c3d4e5f6789-SJC",
      "cf-connecting-ip": "198.51.100.42",
      [DEV_NAMED_TALK_INGRESS_ATTESTATION_HEADER]: attestationSecret,
    },
  };

  const validPairedBearerSession = {
    sessionId,
    subject: PAIRED_NAMED_TALK_SUBJECT,
    method: "bearer-access-token",
    scopes: [AuthOrchestrationReadScope, AuthOrchestrationOperateScope],
  };

  const validUpgradeSession = {
    ...validPairedBearerSession,
    proofKeyThumbprint: "jkt-iphone-device-1",
    webSocketTicket: {
      audience: "voice-named-talk",
      tokenId: "ticket-jti-paired-1",
      environmentId,
    },
  };

  it("admits explicitly granted narrow-scope paired device over attested HTTPS proxy and over verified CloudLink tunnel", () => {
    expect(decodeDevNamedTalkPairedGrant(JSON.stringify(attestedGrant))).toEqual(attestedGrant);
    expect(decodeDevNamedTalkPairedGrant("{invalid")).toBeNull();
    expect(
      hasStrictPairedNamedTalkScopes([AuthOrchestrationReadScope, AuthOrchestrationOperateScope]),
    ).toBe(true);
    expect(hasStrictPairedNamedTalkScopes(AuthStandardClientScopes)).toBe(false);

    expect(
      authorizePairedDeviceNamedTalkMint({
        config: devConfig,
        environmentId,
        nowMs,
        grant: attestedGrant,
        ingress: inactiveCloudIngress,
        session: validPairedBearerSession,
        request: validAttestedRequest,
      }),
    ).toEqual({
      allowed: true,
      expectedThumbprint: "jkt-iphone-device-1",
      ingressMode: "attested-https-proxy",
    });

    expect(
      authorizePairedDeviceNamedTalkRequest({
        config: devConfig,
        environmentId,
        nowMs,
        grant: attestedGrant,
        ingress: inactiveCloudIngress,
        session: validUpgradeSession,
        request: validAttestedRequest,
      }),
    ).toEqual({
      allowed: true,
      ingressMode: "attested-https-proxy",
    });

    const tunnelGrant: DevNamedTalkPairedGrant = {
      version: 1,
      environmentId,
      sessionId,
      proofKeyThumbprint: "jkt-iphone-device-1",
      allowedHost: "mini-owner.connect.t3.codes",
      ingressMode: "cloud-connect-tunnel",
      expiresAt: "2026-11-29T22:00:00.000Z",
    };
    expect(
      authorizePairedDeviceNamedTalkRequest({
        config: devConfig,
        environmentId,
        nowMs,
        grant: tunnelGrant,
        ingress: activeCloudIngress,
        session: validUpgradeSession,
        request: {
          remoteAddress: "127.0.0.1",
          peerAddress: "127.0.0.1",
          headers: {
            host: "mini-owner.connect.t3.codes",
            "x-forwarded-proto": "https",
            "cf-visitor": '{"scheme":"https"}',
            "cf-ray": "9a1b2c3d4e5f6789-SJC",
            "cf-connecting-ip": "198.51.100.42",
          },
        },
      }),
    ).toEqual({
      allowed: true,
      ingressMode: "cloud-connect-tunnel",
    });
  });

  it("fails closed for missing/revoked/expired/mismatched grants, broad scopes, generic bearer, forwarding headers alone, and ticket/key mismatches", () => {
    // Missing grant (generic bearer)
    expect(
      authorizePairedDeviceNamedTalkMint({
        config: devConfig,
        environmentId,
        nowMs,
        grant: null,
        ingress: inactiveCloudIngress,
        session: validPairedBearerSession,
        request: validAttestedRequest,
      }),
    ).toEqual({ allowed: false, reason: "grant-missing" });

    // Broad pairing scopes rejected even with a valid grant
    expect(
      authorizePairedDeviceNamedTalkMint({
        config: devConfig,
        environmentId,
        nowMs,
        grant: attestedGrant,
        ingress: inactiveCloudIngress,
        session: {
          ...validPairedBearerSession,
          scopes: AuthStandardClientScopes,
        },
        request: validAttestedRequest,
      }),
    ).toEqual({ allowed: false, reason: "broad-scopes-not-allowed" });

    // Read-only session rejected
    expect(
      authorizePairedDeviceNamedTalkMint({
        config: devConfig,
        environmentId,
        nowMs,
        grant: attestedGrant,
        ingress: inactiveCloudIngress,
        session: {
          ...validPairedBearerSession,
          scopes: [AuthOrchestrationReadScope],
        },
        request: validAttestedRequest,
      }),
    ).toEqual({ allowed: false, reason: "insufficient-scope" });

    // Revoked and expired grants fail closed
    expect(
      authorizePairedDeviceNamedTalkRequest({
        config: devConfig,
        environmentId,
        nowMs,
        grant: { ...attestedGrant, revokedAt: "2026-11-28T21:59:00.000Z" },
        ingress: inactiveCloudIngress,
        session: validUpgradeSession,
        request: validAttestedRequest,
      }),
    ).toEqual({ allowed: false, reason: "grant-revoked" });

    expect(
      authorizePairedDeviceNamedTalkRequest({
        config: devConfig,
        environmentId,
        nowMs,
        grant: { ...attestedGrant, expiresAt: "2026-11-28T21:59:59.000Z" },
        ingress: inactiveCloudIngress,
        session: validUpgradeSession,
        request: validAttestedRequest,
      }),
    ).toEqual({ allowed: false, reason: "grant-expired" });

    // Grant environment and session mismatches fail closed
    expect(
      authorizePairedDeviceNamedTalkRequest({
        config: devConfig,
        environmentId,
        nowMs,
        grant: { ...attestedGrant, environmentId: EnvironmentId.make("env-other") },
        ingress: inactiveCloudIngress,
        session: validUpgradeSession,
        request: validAttestedRequest,
      }),
    ).toEqual({ allowed: false, reason: "grant-environment-mismatch" });

    expect(
      authorizePairedDeviceNamedTalkRequest({
        config: devConfig,
        environmentId,
        nowMs,
        grant: { ...attestedGrant, sessionId: AuthSessionId.make("session-other") },
        ingress: inactiveCloudIngress,
        session: validUpgradeSession,
        request: validAttestedRequest,
      }),
    ).toEqual({ allowed: false, reason: "grant-session-mismatch" });

    // Forwarding headers alone without ingress attestation fail closed
    const headersWithoutAttestation = { ...validAttestedRequest.headers };
    delete (headersWithoutAttestation as Record<string, string | undefined>)[
      DEV_NAMED_TALK_INGRESS_ATTESTATION_HEADER
    ];
    expect(
      authorizePairedDeviceNamedTalkRequest({
        config: devConfig,
        environmentId,
        nowMs,
        grant: attestedGrant,
        ingress: inactiveCloudIngress,
        session: validUpgradeSession,
        request: {
          ...validAttestedRequest,
          headers: headersWithoutAttestation,
        },
      }),
    ).toEqual({ allowed: false, reason: "unattested-ingress" });

    // Wrong attestation secret fails closed
    expect(
      authorizePairedDeviceNamedTalkRequest({
        config: devConfig,
        environmentId,
        nowMs,
        grant: attestedGrant,
        ingress: inactiveCloudIngress,
        session: validUpgradeSession,
        request: {
          ...validAttestedRequest,
          headers: {
            ...validAttestedRequest.headers,
            [DEV_NAMED_TALK_INGRESS_ATTESTATION_HEADER]: "wrong-secret",
          },
        },
      }),
    ).toEqual({ allowed: false, reason: "unattested-ingress" });

    // Non-loopback peer, unencrypted proto, spoofed host/origin, and disallowed forwarding headers fail closed
    expect(
      authorizePairedDeviceNamedTalkRequest({
        config: devConfig,
        environmentId,
        nowMs,
        grant: attestedGrant,
        ingress: inactiveCloudIngress,
        session: validUpgradeSession,
        request: {
          ...validAttestedRequest,
          remoteAddress: "192.168.1.44",
          peerAddress: "192.168.1.44",
        },
      }),
    ).toEqual({ allowed: false, reason: "non-loopback-peer" });

    expect(
      authorizePairedDeviceNamedTalkRequest({
        config: devConfig,
        environmentId,
        nowMs,
        grant: attestedGrant,
        ingress: inactiveCloudIngress,
        session: validUpgradeSession,
        request: {
          ...validAttestedRequest,
          headers: { ...validAttestedRequest.headers, "x-forwarded-proto": "http" },
        },
      }),
    ).toEqual({ allowed: false, reason: "unencrypted-ingress" });

    expect(
      authorizePairedDeviceNamedTalkRequest({
        config: devConfig,
        environmentId,
        nowMs,
        grant: attestedGrant,
        ingress: inactiveCloudIngress,
        session: validUpgradeSession,
        request: {
          ...validAttestedRequest,
          headers: { ...validAttestedRequest.headers, host: "attacker.example.com" },
        },
      }),
    ).toEqual({ allowed: false, reason: "untrusted-host" });

    expect(
      authorizePairedDeviceNamedTalkRequest({
        config: devConfig,
        environmentId,
        nowMs,
        grant: attestedGrant,
        ingress: inactiveCloudIngress,
        session: validUpgradeSession,
        request: {
          ...validAttestedRequest,
          headers: { ...validAttestedRequest.headers, origin: "https://attacker.example.com" },
        },
      }),
    ).toEqual({ allowed: false, reason: "untrusted-origin" });

    expect(
      authorizePairedDeviceNamedTalkRequest({
        config: devConfig,
        environmentId,
        nowMs,
        grant: attestedGrant,
        ingress: inactiveCloudIngress,
        session: validUpgradeSession,
        request: {
          ...validAttestedRequest,
          headers: { ...validAttestedRequest.headers, "tailscale-user-login": "other@example.com" },
        },
      }),
    ).toEqual({ allowed: false, reason: "untrusted-forwarding" });

    // Proof key mismatch, generic media ticket, ticket environment mismatch, and production mode fail closed
    expect(
      authorizePairedDeviceNamedTalkRequest({
        config: devConfig,
        environmentId,
        nowMs,
        grant: attestedGrant,
        ingress: inactiveCloudIngress,
        session: { ...validUpgradeSession, proofKeyThumbprint: "jkt-other-device" },
        request: validAttestedRequest,
      }),
    ).toEqual({ allowed: false, reason: "proof-key-mismatch" });

    expect(
      authorizePairedDeviceNamedTalkRequest({
        config: devConfig,
        environmentId,
        nowMs,
        grant: attestedGrant,
        ingress: inactiveCloudIngress,
        session: {
          ...validUpgradeSession,
          webSocketTicket: { audience: "media", tokenId: "ticket-1", environmentId },
        },
        request: validAttestedRequest,
      }),
    ).toEqual({ allowed: false, reason: "missing-dedicated-ticket" });

    expect(
      authorizePairedDeviceNamedTalkRequest({
        config: devConfig,
        environmentId,
        nowMs,
        grant: attestedGrant,
        ingress: inactiveCloudIngress,
        session: {
          ...validUpgradeSession,
          webSocketTicket: {
            audience: "voice-named-talk",
            tokenId: "ticket-1",
            environmentId: EnvironmentId.make("env-other"),
          },
        },
        request: validAttestedRequest,
      }),
    ).toEqual({ allowed: false, reason: "environment-mismatch" });

    expect(
      authorizePairedDeviceNamedTalkRequest({
        config: { mode: "web", devUrl: undefined, host: "0.0.0.0", tailscaleServeEnabled: false },
        environmentId,
        nowMs,
        grant: attestedGrant,
        ingress: inactiveCloudIngress,
        session: validUpgradeSession,
        request: validAttestedRequest,
      }),
    ).toEqual({ allowed: false, reason: "environment-not-allowed" });
  });
});
