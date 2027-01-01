import { describe, expect, it } from "@effect/vitest";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeWS from "@effect/platform-node/NodeWS";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthSessionId,
  COMPUTER_SPACE_MEDIA_PATH,
  COMPUTER_SPACE_REVOKED_CLOSE_CODE,
  COMPUTER_SPACE_STATUS_PATH,
  COMPUTER_SPACE_UNAVAILABLE_CLOSE_CODE,
  EnvironmentId,
  type AuthEnvironmentScope,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import { HttpClient, HttpClientResponse, HttpRouter, HttpServer } from "effect/http";

import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import * as SessionStore from "../auth/SessionStore.ts";
import * as ComputerSpaceRoutes from "./ComputerSpaceRoutes.ts";
import { layerStatic, makeManualTarget } from "./ComputerSpaceTargetResolver.ts";
import {
  decodeMessage,
  decodeString,
  encodeMessage,
  frameGrpcWeb,
  parseGrpcWebBody,
} from "./grpcWeb.ts";

const TOKEN = "space-token-must-stay-server-side";

const okTrailer = () => {
  const frame = frameGrpcWeb(new TextEncoder().encode("grpc-status:0\r\n"));
  frame[0] = 0x80;
  return frame;
};

const videoFrame = () => {
  const header = new TextEncoder().encode(JSON.stringify({ direction: "video", message: {} }));
  const payload = Uint8Array.of(0, 0, 0, 1, 0x67);
  const out = new Uint8Array(8 + header.byteLength + payload.byteLength);
  const view = new DataView(out.buffer);
  view.setUint32(0, header.byteLength);
  view.setUint32(4, payload.byteLength);
  out.set(header, 8);
  out.set(payload, 8 + header.byteLength);
  return out;
};

interface SpaceCalls {
  readonly methods: string[];
  readonly authorizations: string[];
  readonly closed: PromiseWithResolvers<string>;
}

/** Answers the Space's gRPC-Web calls; OpenMedia points the media socket at `mediaOrigin`. */
const spaceHttpClient = (mediaOrigin: string, calls: SpaceCalls, grpcStatus = 0) =>
  HttpClient.make((request) =>
    Effect.sync(() => {
      const method = new URL(request.url).pathname.slice(1);
      calls.methods.push(method);
      calls.authorizations.push(request.headers.authorization ?? "");
      const body = request.body._tag === "Uint8Array" ? request.body.body : new Uint8Array();
      if (method.endsWith("/CloseMedia")) {
        calls.closed.resolve(decodeString(decodeMessage(parseGrpcWebBody(body).message!), 1) ?? "");
      }
      const message = method.endsWith("/OpenMedia")
        ? frameGrpcWeb(
            encodeMessage([
              { field: 1, bytes: "media-1" },
              { field: 2, bytes: "ticket-1" },
              { field: 4, bytes: `${mediaOrigin}/media?ticket=ticket-1` },
            ]),
          )
        : new Uint8Array();
      const bytes = new Uint8Array([...message, ...okTrailer()]);
      return HttpClientResponse.fromWeb(
        request,
        new Response(bytes, {
          headers: grpcStatus === 0 ? {} : { "grpc-status": String(grpcStatus) },
        }),
      );
    }),
  );

const authLayer = (scopes: ReadonlyArray<AuthEnvironmentScope>) => {
  const session = {
    sessionId: AuthSessionId.make("test"),
    subject: "test",
    method: "bearer-access-token" as const,
    scopes,
  };
  return Layer.mock(EnvironmentAuth.EnvironmentAuth)({
    authenticateWebSocketUpgrade: (request, use) => {
      if (use !== "media") {
        return Effect.fail(new EnvironmentAuth.ServerAuthMissingCredentialError({}));
      }
      const parsed = new URL(request.url, "http://127.0.0.1");
      const hasMediaTicket = Boolean(parsed.searchParams.get("wsTicket")?.trim());
      const hasAuthorization = Boolean(request.headers.authorization?.trim());
      if (!hasMediaTicket && !hasAuthorization) {
        return Effect.fail(new EnvironmentAuth.ServerAuthMissingCredentialError({}));
      }
      return Effect.succeed(session);
    },
    authenticateHttpRequest: () =>
      Effect.fail(new EnvironmentAuth.ServerAuthMissingCredentialError({})),
  });
};

const startServer = Effect.fn("test.computerSpace.startServer")(function* (input: {
  readonly scopes: ReadonlyArray<AuthEnvironmentScope>;
  readonly configured: boolean;
  readonly calls: SpaceCalls;
  readonly mediaOrigin: string;
  readonly grpcStatus?: number;
  readonly invalidated?: Deferred.Deferred<void, SessionStore.SessionCredentialVerificationError>;
}) {
  const space = input.configured
    ? makeManualTarget({ url: "https://space.test", token: Redacted.make(TOKEN) })
    : Option.none();
  const services = yield* Layer.build(
    HttpRouter.serve(
      // NodeHttpServer.layerTest brings its own client aimed at the test server.
      ComputerSpaceRoutes.routeLayer.pipe(
        Layer.provide(
          Layer.succeed(
            HttpClient.HttpClient,
            spaceHttpClient(input.mediaOrigin, input.calls, input.grpcStatus),
          ),
        ),
      ),
      { disableListenLog: true },
    ).pipe(
      Layer.provideMerge(NodeHttpServer.layerTest),
      Layer.provide(authLayer(input.scopes)),
      Layer.provide(
        Layer.mock(SessionStore.SessionStore)({
          environmentId: EnvironmentId.make("test"),
          cookieName: "test",
          legacyCookieName: undefined,
          awaitInvalidation: () =>
            input.invalidated === undefined ? Effect.never : Deferred.await(input.invalidated),
        }),
      ),
      Layer.provide(layerStatic(space)),
    ),
  );
  return HttpServer.formatAddress(Context.get(services, HttpServer.HttpServer).address);
});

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

// oxlint-disable-next-line effecttsgo/global-fetch -- These live integration checks exercise the real HTTP listener.
const fetchResponse = (url: string) => fetch(url);

const newCalls = (): SpaceCalls => ({
  methods: [],
  authorizations: [],
  closed: Promise.withResolvers<string>(),
});

describe("computer space media relay", () => {
  it.live(
    "relays rcdp.v2 frames, forwards input under the server's session, and closes the session",
    () =>
      Effect.gen(function* () {
        const upstream = yield* upstreamSpace;
        const address = upstream.address();
        if (typeof address !== "object" || !address) throw new Error("Missing upstream port");
        const upstreamReceived: string[] = [];
        const handshake = Promise.withResolvers<{ protocol: string; url: string; auth?: string }>();
        const inputArrived = Promise.withResolvers<void>();
        upstream.on("connection", (socket, request) => {
          handshake.resolve({
            protocol: socket.protocol,
            url: request.url ?? "",
            ...(request.headers.authorization ? { auth: request.headers.authorization } : {}),
          });
          socket.send(
            JSON.stringify({
              type: "session_opened",
              payload: { session_id: "media-1", geometry: { width_px: 1280, height_px: 800 } },
            }),
          );
          socket.send(videoFrame(), { binary: true });
          socket.on("message", (data) => {
            upstreamReceived.push(String(data));
            if (upstreamReceived.length === 2) inputArrived.resolve();
          });
        });
        const calls = newCalls();
        const origin = yield* startServer({
          scopes: [AuthOrchestrationReadScope, AuthOrchestrationOperateScope],
          configured: true,
          calls,
          mediaOrigin: `ws://127.0.0.1:${address.port}`,
        });

        const client = new WebSocket(
          `${origin.replace(/^http/, "ws")}${COMPUTER_SPACE_MEDIA_PATH}?wsTicket=test`,
        );
        client.binaryType = "arraybuffer";
        const received: Array<string | Uint8Array> = [];
        const refused = Promise.withResolvers<string>();
        const gotVideo = Promise.withResolvers<void>();
        client.addEventListener("close", ({ code }) => {
          const error = new Error(`media socket closed early (${code})`);
          gotVideo.reject(error);
          refused.reject(error);
        });
        client.addEventListener("message", ({ data }) => {
          const frame = typeof data === "string" ? data : new Uint8Array(data as ArrayBuffer);
          received.push(frame);
          if (typeof frame !== "string") {
            gotVideo.resolve();
            return;
          }
          if (frame.includes('"error"')) refused.resolve(frame);
        });
        yield* Effect.promise(() => gotVideo.promise);

        client.send(JSON.stringify({ type: "unknown", payload: {} }));
        client.send(
          JSON.stringify({
            type: "interactive_input",
            payload: {
              first_sequence: 0,
              events: [
                {
                  kind: "pointer",
                  phase: "move",
                  button: null,
                  x_normalized: 0.5,
                  y_normalized: 0.5,
                  modifiers: [],
                },
              ],
            },
          }),
        );
        client.send(JSON.stringify({ type: "frame_ack", payload: { sequence: 7 } }));
        yield* Effect.promise(() => inputArrived.promise);
        expect(JSON.parse(yield* Effect.promise(() => refused.promise)).payload.code).toBe(
          "invalid_message",
        );

        const { protocol, url, auth } = yield* Effect.promise(() => handshake.promise);
        expect(protocol).toBe("rcdp.v2");
        expect(url).toBe("/media?ticket=ticket-1");
        // The media socket is ticket-authenticated; the root token never rides on it.
        expect(auth).toBeUndefined();
        expect(upstreamReceived.map((frame) => JSON.parse(frame))).toEqual([
          {
            type: "interactive_input",
            payload: {
              first_sequence: 0,
              session_id: "media-1",
              events: [
                {
                  kind: "pointer",
                  phase: "move",
                  button: null,
                  x_normalized: 0.5,
                  y_normalized: 0.5,
                  modifiers: [],
                },
              ],
            },
          },
          { type: "frame_ack", payload: { sequence: 7, session_id: "media-1" } },
        ]);
        expect(received[0]).toContain("session_opened");
        expect(Array.from(received[1] as Uint8Array)).toEqual(Array.from(videoFrame()));
        for (const frame of received) {
          const text = typeof frame === "string" ? frame : new TextDecoder().decode(frame);
          expect(text).not.toContain(TOKEN);
        }

        client.close();
        expect(yield* Effect.promise(() => calls.closed.promise)).toBe("media-1");
        expect(calls.methods).toEqual([
          "cua.env.v1.StreamService/OpenMedia",
          "cua.env.v1.StreamService/CloseMedia",
        ]);
        expect(calls.authorizations).toEqual([`Bearer ${TOKEN}`, `Bearer ${TOKEN}`]);
      }).pipe(Effect.scoped),
  );

  it.live.each([
    ["is revoked", Effect.void],
    [
      "can no longer be checked",
      Effect.fail(
        new SessionStore.SessionCredentialVerificationError({
          sessionId: AuthSessionId.make("test"),
          cause: "store unavailable",
        }),
      ),
    ],
  ] as const)("stops input and closes the Space session when the login %s", ([, outcome]) =>
    Effect.gen(function* () {
      const upstream = yield* upstreamSpace;
      const address = upstream.address();
      if (typeof address !== "object" || !address) throw new Error("Missing upstream port");
      const upstreamReceived: string[] = [];
      const firstInput = Promise.withResolvers<void>();
      const upstreamClosed = Promise.withResolvers<void>();
      upstream.on("connection", (socket) => {
        socket.on("message", (data) => {
          upstreamReceived.push(JSON.parse(String(data)).payload.events[0].text);
          firstInput.resolve();
        });
        socket.on("close", () => upstreamClosed.resolve());
      });
      const calls = newCalls();
      const invalidated = yield* Deferred.make<
        void,
        SessionStore.SessionCredentialVerificationError
      >();
      const origin = yield* startServer({
        scopes: [AuthOrchestrationReadScope, AuthOrchestrationOperateScope],
        configured: true,
        calls,
        mediaOrigin: `ws://127.0.0.1:${address.port}`,
        invalidated,
      });
      const client = yield* Effect.acquireRelease(
        Effect.sync(
          () =>
            new WebSocket(
              `${origin.replace(/^http/, "ws")}${COMPUTER_SPACE_MEDIA_PATH}?wsTicket=test`,
            ),
        ),
        (socket) => Effect.sync(() => socket.close()),
      );
      const opened = Promise.withResolvers<void>();
      const closed = Promise.withResolvers<number>();
      client.addEventListener("open", () => opened.resolve());
      client.addEventListener("close", ({ code }) => closed.resolve(code));
      const type = (text: string, socket = client) =>
        socket.send(
          JSON.stringify({
            type: "interactive_input",
            payload: { first_sequence: 0, events: [{ kind: "text_commit", text }] },
          }),
        );
      yield* Effect.promise(() => opened.promise);
      type("before");
      yield* Effect.promise(() => firstInput.promise);

      yield* Deferred.complete(invalidated, outcome);
      type("after");
      expect(yield* Effect.promise(() => closed.promise)).toBe(COMPUTER_SPACE_REVOKED_CLOSE_CODE);
      expect(yield* Effect.promise(() => calls.closed.promise)).toBe("media-1");
      yield* Effect.promise(() => upstreamClosed.promise);

      // A login that ended before the relay started never gets to send either.
      const late = new WebSocket(
        `${origin.replace(/^http/, "ws")}${COMPUTER_SPACE_MEDIA_PATH}?wsTicket=test`,
      );
      const lateClosed = Promise.withResolvers<number>();
      late.addEventListener("open", () => type("late", late));
      late.addEventListener("close", ({ code }) => lateClosed.resolve(code));
      expect(yield* Effect.promise(() => lateClosed.promise)).toBe(
        COMPUTER_SPACE_REVOKED_CLOSE_CODE,
      );
      expect(upstreamReceived).toEqual(["before"]);
    }).pipe(Effect.scoped),
  );

  it.live("closes with the unavailable code when no Space is configured", () =>
    Effect.gen(function* () {
      const calls = newCalls();
      const origin = yield* startServer({
        scopes: [AuthOrchestrationReadScope],
        configured: false,
        calls,
        mediaOrigin: "ws://127.0.0.1:1",
      });
      const client = new WebSocket(
        `${origin.replace(/^http/, "ws")}${COMPUTER_SPACE_MEDIA_PATH}?wsTicket=test`,
      );
      const closed = Promise.withResolvers<{ code: number; reason: string }>();
      client.addEventListener("close", ({ code, reason }) => closed.resolve({ code, reason }));
      expect(yield* Effect.promise(() => closed.promise)).toEqual({
        code: COMPUTER_SPACE_UNAVAILABLE_CLOSE_CODE,
        reason: "not-configured",
      });
      expect(calls.methods).toEqual([]);
    }).pipe(Effect.scoped),
  );
});

describe("computer space status", () => {
  it.live(
    "reports health and the public target without the token when authenticated with wsTicket",
    () =>
      Effect.gen(function* () {
        const calls = newCalls();
        const origin = yield* startServer({
          scopes: [AuthOrchestrationReadScope],
          configured: true,
          calls,
          mediaOrigin: "ws://127.0.0.1:1",
        });
        const response = yield* Effect.promise(() =>
          fetchResponse(`${origin}${COMPUTER_SPACE_STATUS_PATH}?wsTicket=test`),
        );
        expect(response.status).toBe(200);
        const text = yield* Effect.promise(() => response.text());
        expect(text).not.toContain(TOKEN);
        expect(JSON.parse(text)).toEqual({
          health: "ok",
          canOperate: false,
          target: {
            kind: "manual",
            id: "manual",
            label: "space.test",
            origin: "https://space.test",
            displayId: "Virtual-1",
          },
        });
        expect(calls.methods).toEqual(["cua.env.v1.SystemService/GetCapabilities"]);
      }).pipe(Effect.scoped),
  );

  it.live("rejects status requests without a media ticket or authorization header", () =>
    Effect.gen(function* () {
      const origin = yield* startServer({
        scopes: [AuthOrchestrationReadScope],
        configured: false,
        calls: newCalls(),
        mediaOrigin: "ws://127.0.0.1:1",
      });
      const response = yield* Effect.promise(() =>
        fetchResponse(`${origin}${COMPUTER_SPACE_STATUS_PATH}`),
      );
      expect(response.status).toBe(401);
    }).pipe(Effect.scoped),
  );

  it.live("reports not-configured when no Space is configured", () =>
    Effect.gen(function* () {
      const origin = yield* startServer({
        scopes: [AuthOrchestrationReadScope, AuthOrchestrationOperateScope],
        configured: false,
        calls: newCalls(),
        mediaOrigin: "ws://127.0.0.1:1",
      });
      const response = yield* Effect.promise(() =>
        fetchResponse(`${origin}${COMPUTER_SPACE_STATUS_PATH}?wsTicket=test`),
      );
      expect(response.status).toBe(200);
      expect(yield* Effect.promise(() => response.json())).toEqual({
        health: "not-configured",
        target: null,
        canOperate: true,
      });
    }).pipe(Effect.scoped),
  );

  it.live("reports a rejected token as unauthorized", () =>
    Effect.gen(function* () {
      const origin = yield* startServer({
        scopes: [AuthOrchestrationReadScope, AuthOrchestrationOperateScope],
        configured: true,
        calls: newCalls(),
        mediaOrigin: "ws://127.0.0.1:1",
        grpcStatus: 16,
      });
      const status = yield* Effect.promise(() =>
        fetchResponse(`${origin}${COMPUTER_SPACE_STATUS_PATH}?wsTicket=test`).then((response) =>
          response.json(),
        ),
      );
      expect(status).toMatchObject({ health: "unauthorized", canOperate: true });
    }).pipe(Effect.scoped),
  );
});

describe("toUpstreamMessage", () => {
  it("refuses input from a view-only session and fills in the session id otherwise", () => {
    const input = JSON.stringify({
      type: "interactive_input",
      payload: { first_sequence: 3, events: [{ kind: "text_commit", text: "hi" }] },
    });
    expect(ComputerSpaceRoutes.toUpstreamMessage(input, "media-1", false)).toEqual({
      refused: JSON.stringify({
        type: "error",
        payload: { code: "view_only", message: "This session cannot send input." },
      }),
    });
    const forwarded = ComputerSpaceRoutes.toUpstreamMessage(input, "media-1", true);
    expect("upstream" in forwarded && JSON.parse(forwarded.upstream).payload.session_id).toBe(
      "media-1",
    );
    // A client cannot address another session.
    const spoofed = ComputerSpaceRoutes.toUpstreamMessage(
      JSON.stringify({ type: "request_keyframe", payload: { session_id: "other" } }),
      "media-1",
      true,
    );
    expect("upstream" in spoofed && JSON.parse(spoofed.upstream).payload.session_id).toBe(
      "media-1",
    );
  });

  it("rejects out-of-range coordinates and oversized batches", () => {
    const pointer = (x: number) =>
      JSON.stringify({
        type: "interactive_input",
        payload: {
          first_sequence: 0,
          events: [
            {
              kind: "pointer",
              phase: "move",
              button: null,
              x_normalized: x,
              y_normalized: 0,
              modifiers: [],
            },
          ],
        },
      });
    expect("refused" in ComputerSpaceRoutes.toUpstreamMessage(pointer(1.5), "m", true)).toBe(true);
    const tooMany = JSON.stringify({
      type: "interactive_input",
      payload: {
        first_sequence: 0,
        events: Array.from({ length: 257 }, () => ({ kind: "text_commit", text: "a" })),
      },
    });
    expect("refused" in ComputerSpaceRoutes.toUpstreamMessage(tooMany, "m", true)).toBe(true);
  });
});
