import {
  BearerConnectionTarget,
  RelayConnectionTarget,
  type PreparedConnection,
} from "@t3tools/client-runtime/connection";
import { ManagedRelay } from "@t3tools/client-runtime/relay";
import { EnvironmentId, ThreadId, VOICE_REALTIME_PATH } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { HttpClient, HttpClientResponse } from "effect/http";
import { expect, it, vi } from "vite-plus/test";

import { RemoteEnvironmentAuthorization } from "../../../../../../packages/client-runtime/src/authorization/service";
import { runSpeech } from "../../voice-input/voiceDestination";
import { createSuperbotTalkPorts } from "./superbotTalkPorts";

vi.mock("../../../lib/uuid", () => ({ uuidv4: () => "test-id" }));
vi.mock("expo-audio", () => ({ requestRecordingPermissionsAsync: vi.fn() }));
vi.mock("./liveKitTalkRoom", () => ({ connectLiveKitTalkRoom: vi.fn() }));
vi.mock("./superbotTalkStorage", async () => {
  const { createMemoryRealtimeConversationStorage } =
    await import("@t3tools/client-runtime/voice-conversation");
  return { createFileTalkStorage: () => createMemoryRealtimeConversationStorage() };
});
vi.mock("../../voice-input/voiceDestination", () => ({ runSpeech: vi.fn() }));

const environmentId = EnvironmentId.make("mobile-talk-test");
const threadId = ThreadId.make("dedicated-superbot");
const label = "Test environment";
const managedAuthorization = {
  _tag: "Dpop",
  accessToken: "synthetic-managed-session",
  expiresAtEpochMs: 1_800_000_000_000,
} as const;

function setup(origin: string, managed = false) {
  const target = managed
    ? new RelayConnectionTarget({ environmentId, label })
    : new BearerConnectionTarget({ environmentId, label, connectionId: "test-pairing" });
  const prepared: PreparedConnection = {
    environmentId,
    label,
    target,
    httpBaseUrl: origin,
    socketUrl: origin.replace(/^http/, "ws") + "/ws",
    httpAuthorization: managed
      ? managedAuthorization
      : { _tag: "Bearer", token: "synthetic-paired-session" },
  };
  const createProof = vi.fn(({ method }: { readonly method: string }) =>
    Effect.succeed(`synthetic-${method}-proof`),
  );
  const respond = vi.fn((request: Parameters<Parameters<typeof HttpClient.make>[0]>[0]) =>
    Effect.succeed(
      HttpClientResponse.fromWeb(
        request,
        Response.json({ ticket: "synthetic-ticket", expiresAt: "2026-11-28T22:00:45.000Z" }),
      ),
    ),
  );
  vi.mocked(runSpeech).mockImplementation(
    <A, E>(effect: Effect.Effect<A, E, HttpClient.HttpClient>) =>
      // oxlint-disable-next-line t3code/no-manual-effect-runtime-in-tests -- Exercise the production port's Promise boundary with synthetic services.
      Effect.runPromise(
        effect.pipe(
          Effect.provideService(
            HttpClient.HttpClient,
            HttpClient.make((request) => respond(request)),
          ),
          Effect.provideService(ManagedRelay.ManagedRelayDpopSigner, {
            thumbprint: Effect.succeed("synthetic-device-thumbprint"),
            createProof,
          }),
          Effect.provide(
            Layer.mock(RemoteEnvironmentAuthorization)({
              authorizeDpopHttp: () =>
                Effect.succeed({
                  environmentId,
                  label,
                  httpBaseUrl: origin,
                  httpAuthorization: managedAuthorization,
                }),
            }),
          ),
        ),
      ),
  );
  return {
    createProof,
    respond,
    ports: createSuperbotTalkPorts(environmentId, threadId, prepared),
  };
}

it.each([false, true])(
  "uses a named ticket and device proof on HTTPS (managed: %s)",
  async (managed) => {
    const origin = "https://phone.example.test";
    const { createProof, respond, ports } = setup(origin, managed);
    const ticketUrl = origin + "/api/auth/websocket-ticket/voice-named-talk";

    const socket = new URL(await ports.mediaSocketUrl());

    expect(respond).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        method: "POST",
        url: ticketUrl,
        headers: expect.objectContaining({ dpop: "synthetic-POST-proof" }),
      }),
    );
    expect(createProof).toHaveBeenCalledTimes(2);
    expect(createProof).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        method: "POST",
        url: ticketUrl,
        accessToken: managed ? "synthetic-managed-session" : "synthetic-paired-session",
      }),
    );
    expect(createProof).toHaveBeenNthCalledWith(2, {
      method: "GET",
      url: origin + VOICE_REALTIME_PATH,
      accessToken: "synthetic-ticket",
    });
    expect(socket.origin).toBe("wss://phone.example.test");
    expect(socket.pathname).toBe(VOICE_REALTIME_PATH);
    expect(socket.searchParams.get("wsTicket")).toBe("synthetic-ticket");
    expect(socket.searchParams.get("dpop")).toBe("synthetic-GET-proof");
  },
);

it("keeps the loopback media ticket and rejects cleartext remote traffic", async () => {
  const local = setup("http://127.0.0.1:13773");
  const socket = new URL(await local.ports.mediaSocketUrl());

  expect(local.respond.mock.calls[0]?.[0].url).toBe(
    "http://127.0.0.1:13773/api/auth/websocket-ticket/media",
  );
  expect(socket.protocol).toBe("ws:");
  expect(socket.searchParams.get("dpop")).toBeNull();
  expect(local.createProof).not.toHaveBeenCalled();

  const remote = setup("http://phone.example.test");
  await expect(remote.ports.mediaSocketUrl()).rejects.toThrow("needs an encrypted");
  expect(remote.respond).not.toHaveBeenCalled();
  expect(remote.createProof).not.toHaveBeenCalled();
});
