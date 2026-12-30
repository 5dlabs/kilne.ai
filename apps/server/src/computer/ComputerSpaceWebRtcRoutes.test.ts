import { describe, expect, it } from "@effect/vitest";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeWS from "@effect/platform-node/NodeWS";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthSessionId,
  EnvironmentId,
  COMPUTER_SPACE_REVOKED_CLOSE_CODE,
  COMPUTER_SPACE_WEBRTC_FALLBACK_CLOSE_CODE,
  COMPUTER_SPACE_WEBRTC_PATH,
  type AuthEnvironmentScope,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Scope from "effect/Scope";
import { HttpClient, HttpClientResponse, HttpRouter, HttpServer } from "effect/http";
import * as TestClock from "effect/testing/TestClock";

import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import * as SessionStore from "../auth/SessionStore.ts";
import * as ComputerSpaceWebRtcRoutes from "./ComputerSpaceWebRtcRoutes.ts";
import { layerStatic, makeManualTarget } from "./ComputerSpaceTargetResolver.ts";
import type { openDesktopPublisher } from "./desktopPublisher.ts";
import { DesktopRooms, makeDesktopRoom } from "./DesktopRooms.ts";
import { decodeMessage, encodeMessage, frameGrpcWeb, parseGrpcWebBody } from "./grpcWeb.ts";

const SESSION_ID = AuthSessionId.make("test");
type PublisherOptions = Parameters<typeof openDesktopPublisher>[0];

const upstreamSpace = Effect.acquireRelease(
  Effect.promise(
    () =>
      new Promise<NodeWS.WebSocketServer>((resolve) => {
        const server = new NodeWS.WebSocketServer({ port: 0, host: "127.0.0.1" });
        server.once("listening", () => resolve(server));
      }),
  ),
  (server) =>
    Effect.promise(
      () =>
        new Promise<void>((resolve) => {
          for (const client of server.clients) client.terminate();
          server.close(() => resolve());
        }),
    ),
);

const setup = Effect.fn("test.computerSpaceWebRtc.setup")(function* (input: {
  readonly scopes: ReadonlyArray<AuthEnvironmentScope>;
  readonly webrtc: boolean;
  readonly openMediaGate?: Deferred.Deferred<void>;
}) {
  const upstream = yield* upstreamSpace;
  const address = upstream.address();
  if (typeof address !== "object" || !address) throw new Error("Missing upstream port");
  const fromPublisher = Promise.withResolvers<string>();
  upstream.on("connection", (socket) =>
    socket.once("message", (data) => fromPublisher.resolve(String(data))),
  );
  const revoked = yield* Deferred.make<void>();
  const mediaPolicies: Array<number | undefined> = [];
  const mediaClosed = Promise.withResolvers<void>();
  const mediaRequested = yield* Deferred.make<void>();
  const space = HttpClient.make((request) =>
    Effect.gen(function* () {
      const body = request.body._tag === "Uint8Array" ? request.body.body : new Uint8Array();
      if (request.url.endsWith("/CloseMedia")) mediaClosed.resolve();
      if (!request.url.endsWith("/OpenMedia"))
        return HttpClientResponse.fromWeb(request, new Response(new Uint8Array()));
      mediaPolicies.push(decodeMessage(parseGrpcWebBody(body).message!).varints.get(6));
      yield* Deferred.succeed(mediaRequested, undefined);
      if (input.openMediaGate !== undefined) yield* Deferred.await(input.openMediaGate);
      const opened = encodeMessage([
        { field: 1, bytes: "media-1" },
        { field: 2, bytes: "ticket-1" },
        { field: 4, bytes: `ws://127.0.0.1:${address.port}/media` },
      ]);
      return HttpClientResponse.fromWeb(
        request,
        new Response(new Uint8Array(frameGrpcWeb(opened))),
      );
    }),
  );
  const publisher = Promise.withResolvers<PublisherOptions>();
  const session = {
    sessionId: SESSION_ID,
    subject: "test",
    method: "bearer-access-token" as const,
    scopes: input.scopes,
  };
  const services = yield* Layer.build(
    HttpRouter.serve(
      ComputerSpaceWebRtcRoutes.routeLayer.pipe(
        Layer.provide(Layer.succeed(HttpClient.HttpClient, space)),
      ),
      { disableListenLog: true },
    ).pipe(
      Layer.provideMerge(NodeHttpServer.layerTest),
      Layer.provide(
        Layer.mock(EnvironmentAuth.EnvironmentAuth)({
          authenticateWebSocketUpgrade: () => Effect.succeed(session),
        }),
      ),
      Layer.provide(
        Layer.mock(SessionStore.SessionStore)({
          environmentId: EnvironmentId.make("test"),
          cookieName: "test",
          legacyCookieName: undefined,
          awaitInvalidation: () => Deferred.await(revoked),
        }),
      ),
      Layer.provide(
        layerStatic(makeManualTarget({ url: "https://space.test", token: Redacted.make("token") })),
      ),
      Layer.provide(
        Layer.succeed(DesktopRooms, {
          configured: Effect.succeed(input.webrtc),
          open: ({ canOperate }) =>
            Effect.succeed(
              input.webrtc
                ? Option.some(
                    makeDesktopRoom({
                      url: "wss://fixture.livekit.cloud",
                      apiKey: "key",
                      apiSecret: "secret",
                      canOperate,
                      nowSeconds: 0,
                    }),
                  )
                : Option.none(),
            ),
        }),
      ),
      Layer.provide(
        Layer.succeed(ComputerSpaceWebRtcRoutes.DesktopPublisherOpener, (options) => {
          publisher.resolve(options);
          return {
            receive: () => {},
            stop: async () => options.sendUpstream("released"),
          };
        }),
      ),
    ),
  );
  const origin = HttpServer.formatAddress(Context.get(services, HttpServer.HttpServer).address);
  const clients: WebSocket[] = [];
  // Server shutdown waits for open sockets and unanswered requests.
  yield* Effect.addFinalizer(() =>
    Effect.gen(function* () {
      for (const client of clients) client.close();
      if (input.openMediaGate !== undefined)
        yield* Deferred.succeed(input.openMediaGate, undefined);
    }),
  );
  const connect = (query = "") => {
    const client = new WebSocket(
      `${origin.replace(/^http/, "ws")}${COMPUTER_SPACE_WEBRTC_PATH}?wsTicket=test${query}`,
    );
    clients.push(client);
    const message = Promise.withResolvers<unknown>();
    const closed = Promise.withResolvers<number>();
    client.addEventListener("message", ({ data }) => message.resolve(JSON.parse(String(data))));
    client.addEventListener("close", ({ code }) => closed.resolve(code));
    return { client, message: message.promise, closed: closed.promise };
  };
  return {
    connect,
    revoked,
    mediaPolicies,
    mediaRequested: Deferred.await(mediaRequested),
    publisher: Effect.promise(() => publisher.promise),
    fromPublisher: Effect.promise(() => fromPublisher.promise),
    mediaClosed: Effect.promise(() => mediaClosed.promise),
  };
});

const OPERATE = [AuthOrchestrationReadScope, AuthOrchestrationOperateScope];

describe("computer space WebRTC signalling", () => {
  it.live("hands over the room when live, and ends everything when the session is revoked", () =>
    Effect.gen(function* () {
      const harness = yield* setup({ scopes: OPERATE, webrtc: true });
      const viewer = harness.connect();
      const options = yield* harness.publisher;
      options.onReady();
      const ready = yield* Effect.promise(() => viewer.message);
      expect(ready).toMatchObject({
        type: "webrtc_ready",
        sessionId: options.sessionId,
        canOperate: true,
      });
      expect(JSON.stringify(ready)).not.toContain(options.token);
      yield* Deferred.succeed(harness.revoked, undefined);
      // The publisher's last words still reach the Space.
      expect(yield* harness.fromPublisher).toBe("released");
      yield* harness.mediaClosed;
      expect(yield* Effect.promise(() => viewer.closed)).toBe(COMPUTER_SPACE_REVOKED_CLOSE_CODE);
    }).pipe(Effect.scoped),
  );

  it.live.each([
    ["a read-only session", [AuthOrchestrationReadScope], ""],
    ["a viewer that asks not to operate", OPERATE, "&interactive=false"],
  ] as const)("opens the Space view-only for %s", ([, scopes, query]) =>
    Effect.gen(function* () {
      const harness = yield* setup({ scopes, webrtc: true });
      const viewer = harness.connect(query);
      expect((yield* harness.publisher).canOperate).toBe(false);
      expect(harness.mediaPolicies).toEqual([1]);
      viewer.client.close();
      yield* harness.mediaClosed;
    }).pipe(Effect.scoped),
  );

  it.live("stops the publisher when the viewer closes the socket", () =>
    Effect.gen(function* () {
      const harness = yield* setup({ scopes: OPERATE, webrtc: true });
      const viewer = harness.connect();
      (yield* harness.publisher).onReady();
      yield* Effect.promise(() => viewer.message);
      viewer.client.close();
      expect(yield* harness.fromPublisher).toBe("released");
      yield* harness.mediaClosed;
    }).pipe(Effect.scoped),
  );

  it.live("sends the viewer to the relay when the publisher fails or WebRTC is off", () =>
    Effect.gen(function* () {
      const broken = yield* setup({ scopes: OPERATE, webrtc: true });
      const viewer = broken.connect();
      (yield* broken.publisher).onFailure();
      expect(yield* Effect.promise(() => viewer.closed)).toBe(
        COMPUTER_SPACE_WEBRTC_FALLBACK_CLOSE_CODE,
      );
      const off = yield* setup({ scopes: OPERATE, webrtc: false });
      expect(yield* Effect.promise(() => off.connect().closed)).toBe(
        COMPUTER_SPACE_WEBRTC_FALLBACK_CLOSE_CODE,
      );
      expect(off.mediaPolicies).toEqual([]);
    }).pipe(Effect.scoped),
  );

  // The client gives up at 10 seconds and would close the socket itself.
  it.effect("sends the viewer to the relay before the client's own start-up limit", () =>
    Effect.gen(function* () {
      const quiet = yield* setup({ scopes: OPERATE, webrtc: true });
      const viewer = quiet.connect();
      yield* quiet.publisher;
      yield* TestClock.adjust("9 seconds");
      expect(yield* Effect.promise(() => viewer.closed)).toBe(
        COMPUTER_SPACE_WEBRTC_FALLBACK_CLOSE_CODE,
      );
      yield* quiet.mediaClosed;
    }).pipe(Effect.scoped),
  );

  it.effect(
    "does not wait for a slow Space before falling back, and still closes its session",
    () =>
      Effect.gen(function* () {
        const openMediaGate = yield* Deferred.make<void>();
        const slow = yield* setup({ scopes: OPERATE, webrtc: true, openMediaGate });
        const viewer = slow.connect();
        yield* slow.mediaRequested;
        yield* TestClock.adjust("9 seconds");
        expect(yield* Effect.promise(() => viewer.closed)).toBe(
          COMPUTER_SPACE_WEBRTC_FALLBACK_CLOSE_CODE,
        );
        yield* Deferred.succeed(openMediaGate, undefined);
        yield* slow.mediaClosed;
      }).pipe(Effect.scoped),
  );
});

describe("makeUpstreamSender", () => {
  it.effect("keeps order and sends the final release when an earlier write is delayed", () =>
    Effect.gen(function* () {
      const gate = yield* Deferred.make<void>();
      const written: string[] = [];
      const scope = yield* Scope.make();
      const send = yield* ComputerSpaceWebRtcRoutes.makeUpstreamSender((message) =>
        (message === "key down" ? Deferred.await(gate) : Effect.void).pipe(
          Effect.andThen(Effect.sync(() => void written.push(message))),
        ),
      ).pipe(Scope.provide(scope));
      send("key down");
      send("move");
      send("key up");
      const closing = yield* Scope.close(scope, Exit.void).pipe(
        Effect.forkChild({ startImmediately: true }),
      );
      yield* Deferred.succeed(gate, undefined);
      yield* Fiber.join(closing);
      expect(written).toEqual(["key down", "move", "key up"]);
    }),
  );

  it.effect("does not hold up shutdown when a write never finishes", () =>
    Effect.gen(function* () {
      const scope = yield* Scope.make();
      const send = yield* ComputerSpaceWebRtcRoutes.makeUpstreamSender(() => Effect.never).pipe(
        Scope.provide(scope),
      );
      send("key up");
      const closing = yield* Scope.close(scope, Exit.void).pipe(
        Effect.forkChild({ startImmediately: true }),
      );
      yield* TestClock.adjust("2 seconds");
      yield* Fiber.join(closing);
    }),
  );
});
