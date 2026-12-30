import * as NodeHttpServerRequest from "@effect/platform-node/NodeHttpServerRequest";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  COMPUTER_SPACE_MAX_CLIENT_MESSAGE_BYTES,
  COMPUTER_SPACE_MEDIA_PATH,
  COMPUTER_SPACE_REVOKED_CLOSE_CODE,
  COMPUTER_SPACE_SLOW_VIEWER_CLOSE_CODE,
  COMPUTER_SPACE_STATUS_PATH,
  COMPUTER_SPACE_UNAVAILABLE_CLOSE_CODE,
  ComputerSpaceClientMessage,
  type ComputerSpaceHealth,
  type ComputerSpaceStatus,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import {
  HttpClient,
  HttpRouter,
  HttpServerRequest,
  HttpServerRespondable,
  HttpServerResponse,
} from "effect/http";
import * as Socket from "effect/socket/Socket";

import { authenticateMediaRequest } from "../auth/http.ts";
import { SessionStore, type VerifiedSession } from "../auth/SessionStore.ts";
import { upstreamWebSocketConstructor } from "../device/DeviceHubProxy.ts";
import { requestUrl } from "../requestUrl.ts";
import { ComputerSpaceTargetResolver } from "./ComputerSpaceTargetResolver.ts";
import * as CuaSpaceClient from "./CuaSpaceClient.ts";
import { DesktopRooms } from "./DesktopRooms.ts";

export const RCDP_SUBPROTOCOL = "rcdp.v2";
const MAX_SOCKET_BUFFER_BYTES = 8 * 1024 * 1024;
const textEncoder = new TextEncoder();
const decodeClientMessage = Schema.decodeUnknownOption(
  Schema.fromJsonString(ComputerSpaceClientMessage),
);

export const intParam = (params: URLSearchParams, name: string, fallback: number, max: number) => {
  const value = Number(params.get(name));
  return Number.isFinite(value) && value > 0 ? Math.min(Math.round(value), max) : fallback;
};

const errorMessage = (code: string, message: string) =>
  JSON.stringify({ type: "error", payload: { code, message } });

/** Rewrites a validated client message for upstream, or explains why it was refused. */
export const toUpstreamMessage = (
  raw: string,
  sessionId: string,
  canOperate: boolean,
): { readonly upstream: string } | { readonly refused: string } => {
  if (textEncoder.encode(raw).byteLength > COMPUTER_SPACE_MAX_CLIENT_MESSAGE_BYTES)
    return { refused: errorMessage("message_too_large", "Message is too large.") };
  const message = decodeClientMessage(raw);
  if (Option.isNone(message))
    return { refused: errorMessage("invalid_message", "Unsupported or malformed message.") };
  if (message.value.type === "interactive_input" && !canOperate)
    return { refused: errorMessage("view_only", "This session cannot send input.") };
  return {
    upstream: JSON.stringify({
      type: message.value.type,
      payload: { ...message.value.payload, session_id: sessionId },
    }),
  };
};

/** Upstream close codes the client acts on (see the rcdp.v2 media docs); others read as 1011. */
const relayedCloseCode = (error: Socket.SocketError) =>
  error.reason._tag === "SocketCloseError" &&
  (error.reason.code === 1000 || (error.reason.code >= 4000 && error.reason.code < 5000))
    ? error.reason.code
    : 1011;

export interface MediaRelayInput {
  readonly toClient: Effect.Success<Socket.Socket["writer"]>;
  readonly fromClient: Effect.Success<Socket.Socket["reader"]>["pull"];
  readonly upstream: Socket.Socket;
  readonly sessionId: string;
  readonly canOperate: boolean;
  /** Bytes queued for the viewer; past the cap the viewer is dropped instead of buffering. */
  readonly clientBufferedBytes: () => number;
}

/** Frames run continuously; the request span covers the session. */
const relayMedia = Effect.fnUntraced(function* (input: MediaRelayInput) {
  const { toClient } = input;
  const toUpstream = yield* input.upstream.writer;
  const writeClient = (data: string | Uint8Array) =>
    Effect.suspend(() => {
      const bytes =
        typeof data === "string" ? textEncoder.encode(data).byteLength : data.byteLength;
      return input.clientBufferedBytes() + bytes > MAX_SOCKET_BUFFER_BYTES
        ? toClient
            .write(new Socket.CloseEvent(COMPUTER_SPACE_SLOW_VIEWER_CLOSE_CODE, "viewer too slow"))
            .pipe(Effect.andThen(Effect.interrupt))
        : toClient.write(data);
    });
  const downstream = Effect.gen(function* () {
    const { pull } = yield* input.upstream.reader;
    while (true) {
      for (const frame of yield* pull) yield* writeClient(frame);
    }
  }).pipe(
    Effect.catchTags({
      SocketError: (error) => toClient.write(new Socket.CloseEvent(relayedCloseCode(error))),
    }),
  );
  const upstreamward = Effect.gen(function* () {
    while (true) {
      for (const frame of yield* input.fromClient) {
        if (typeof frame !== "string") continue;
        const result = toUpstreamMessage(frame, input.sessionId, input.canOperate);
        yield* "upstream" in result
          ? toUpstream.write(result.upstream)
          : writeClient(result.refused);
      }
    }
  });
  yield* Effect.raceFirst(downstream, upstreamward).pipe(Effect.ignoreCause);
});

export const closeUnavailable = Effect.fnUntraced(function* (
  request: HttpServerRequest.HttpServerRequest,
  reason: string,
  code: number = COMPUTER_SPACE_UNAVAILABLE_CLOSE_CODE,
) {
  const socket = yield* request.upgrade;
  // The upgrade completes when the read side is acquired.
  yield* socket.reader;
  const writer = yield* socket.writer;
  yield* writer.write(new Socket.CloseEvent(code, reason));
});

/** Completes when the login ends; a check that cannot be made counts as an ended login. */
export const awaitRevocation = Effect.fnUntraced(function* (
  session: Pick<VerifiedSession, "sessionId" | "proofKeyThumbprint">,
) {
  const sessions = yield* SessionStore;
  yield* sessions
    .awaitInvalidation(session.sessionId, session.proofKeyThumbprint)
    .pipe(Effect.ignoreCause);
  return new Socket.CloseEvent(COMPUTER_SPACE_REVOKED_CLOSE_CODE, "session-revoked");
});

// Request middleware owns tracing, including the long-lived media socket.
const mediaHandler = Effect.fnUntraced(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest;
  if (request.headers.upgrade?.toLowerCase() !== "websocket")
    return HttpServerResponse.text("Upgrade Required", { status: 426 });
  const url = requestUrl(request);
  if (Option.isNone(url)) return HttpServerResponse.text("Bad Request", { status: 400 });
  const session = yield* authenticateMediaRequest(AuthOrchestrationReadScope);
  const params = url.value.searchParams;
  const canOperate =
    session.scopes.includes(AuthOrchestrationOperateScope) && params.get("interactive") !== "false";
  const resolver = yield* ComputerSpaceTargetResolver;
  const resolved = yield* resolver.resolve;
  if (Option.isNone(resolved)) {
    yield* closeUnavailable(request, "not-configured").pipe(Effect.scoped);
    return HttpServerResponse.empty();
  }
  const space = resolved.value;
  yield* Effect.scoped(
    Effect.gen(function* () {
      // Watched from the start, so a login that ends while the Space opens never sends input.
      const revocation = yield* awaitRevocation(session).pipe(
        Effect.forkScoped({ startImmediately: true }),
      );
      const media = yield* Effect.acquireRelease(
        CuaSpaceClient.openMedia(space, {
          interactive: canOperate,
          maxFps: intParam(params, "maxFps", 30, 60),
          maxDimension: intParam(params, "maxDimension", 0, 7680),
        }),
        // Also releases any input the Space still holds for this session.
        (opened) => CuaSpaceClient.closeMedia(space, opened.sessionId).pipe(Effect.ignore),
      ).pipe(Effect.result);
      if (media._tag === "Failure") return yield* closeUnavailable(request, media.failure.reason);
      const incoming = NodeHttpServerRequest.toIncomingMessage(request);
      // H.264 is already compressed; without deflate every queued byte shows in writableLength.
      delete incoming.headers["sec-websocket-extensions"];
      const client = yield* request.upgrade;
      const toClient = yield* client.writer;
      const { pull: fromClient } = yield* client.reader;
      const upstream = yield* Socket.makeWebSocket(media.success.mediaUrl, {
        openTimeout: "10 seconds",
        protocols: [RCDP_SUBPROTOCOL],
      });
      const relay = relayMedia({
        toClient,
        fromClient,
        upstream,
        sessionId: media.success.sessionId,
        canOperate,
        clientBufferedBytes: () => incoming.socket.writableLength,
      });
      const close = yield* Effect.raceFirst(
        Fiber.join(revocation),
        relay.pipe(Effect.as(undefined)),
      );
      if (close !== undefined) yield* toClient.write(close);
    }),
  ).pipe(Effect.ignoreCause);
  return HttpServerResponse.empty();
});

const statusHandler = Effect.fnUntraced(function* () {
  const session = yield* authenticateMediaRequest(AuthOrchestrationReadScope);
  const canOperate = session.scopes.includes(AuthOrchestrationOperateScope);
  const resolved = yield* (yield* ComputerSpaceTargetResolver).resolve;
  if (Option.isNone(resolved)) {
    const status: ComputerSpaceStatus = { health: "not-configured", target: null, canOperate };
    return HttpServerResponse.jsonUnsafe(status, { headers: { "cache-control": "no-store" } });
  }
  const health = yield* CuaSpaceClient.checkHealth(resolved.value).pipe(
    Effect.as<ComputerSpaceHealth>("ok"),
    Effect.catchTags({
      CuaSpaceError: (error) =>
        Effect.succeed<ComputerSpaceHealth>(
          error.reason === "unauthorized" ? "unauthorized" : "unreachable",
        ),
    }),
  );
  const webrtc = yield* (yield* DesktopRooms).configured;
  const status: ComputerSpaceStatus = {
    health,
    target: resolved.value.target,
    canOperate,
    ...(webrtc ? { webrtc } : {}),
  };
  return HttpServerResponse.jsonUnsafe(status, { headers: { "cache-control": "no-store" } });
});

export const routeLayer = HttpRouter.use((router) =>
  Effect.gen(function* () {
    const context = yield* Effect.context<
      | ComputerSpaceTargetResolver
      | HttpClient.HttpClient
      | SessionStore
      | Socket.WebSocketConstructor
    >();
    yield* router.add(
      "GET",
      COMPUTER_SPACE_STATUS_PATH,
      statusHandler().pipe(
        Effect.catchTags({
          EnvironmentAuthInvalidError: HttpServerRespondable.toResponse,
          EnvironmentInternalError: HttpServerRespondable.toResponse,
          EnvironmentScopeRequiredError: HttpServerRespondable.toResponse,
        }),
        Effect.provideContext(context),
      ),
    );
    yield* router.add(
      "GET",
      COMPUTER_SPACE_MEDIA_PATH,
      mediaHandler().pipe(
        Effect.catchTags({
          EnvironmentAuthInvalidError: HttpServerRespondable.toResponse,
          EnvironmentInternalError: HttpServerRespondable.toResponse,
          EnvironmentScopeRequiredError: HttpServerRespondable.toResponse,
        }),
        Effect.provideContext(context),
      ),
    );
  }),
).pipe(Layer.provide(upstreamWebSocketConstructor));
