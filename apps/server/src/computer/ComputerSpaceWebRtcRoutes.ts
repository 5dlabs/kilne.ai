import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  COMPUTER_SPACE_UNAVAILABLE_CLOSE_CODE,
  COMPUTER_SPACE_WEBRTC_FALLBACK_CLOSE_CODE,
  COMPUTER_SPACE_WEBRTC_PATH,
  ComputerSpaceWebRtcReady,
} from "@t3tools/contracts";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- Session ids must be unguessable.
import * as NodeCrypto from "node:crypto";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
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
import { SessionStore } from "../auth/SessionStore.ts";
import { upstreamWebSocketConstructor } from "../device/DeviceHubProxy.ts";
import { requestUrl } from "../requestUrl.ts";
import {
  awaitRevocation,
  closeUnavailable,
  intParam,
  RCDP_SUBPROTOCOL,
} from "./ComputerSpaceRoutes.ts";
import {
  ComputerSpaceTargetResolver,
  type ResolvedComputerSpaceTarget,
} from "./ComputerSpaceTargetResolver.ts";
import * as CuaSpaceClient from "./CuaSpaceClient.ts";
import { openDesktopPublisher } from "./desktopPublisher.ts";
import { DesktopRooms, type DesktopRoom } from "./DesktopRooms.ts";

/** Each frame is decoded and encoded again here, so this path asks for less than the relay may. */
const MAX_DIMENSION = 1920;
const MAX_FPS = 30;
/** Covers everything before `webrtc_ready`; the client gives up at 10 seconds. */
const STARTUP_TIMEOUT = "8 seconds";
/** Closing the Space session also releases held input, so a stuck socket is not worth more. */
const FINAL_SEND_TIMEOUT = "2 seconds";

export const DesktopPublisherOpener = Context.Reference<typeof openDesktopPublisher>(
  "t3/computer/DesktopPublisherOpener",
  { defaultValue: () => openDesktopPublisher },
);

const encodeReady = Schema.encodeEffect(Schema.fromJsonString(ComputerSpaceWebRtcReady));

const fallback = new Socket.CloseEvent(COMPUTER_SPACE_WEBRTC_FALLBACK_CLOSE_CODE, "use-relay");

/** Sends in call order. Its scope waits for what was already sent, so a final release gets out. */
export const makeUpstreamSender = Effect.fnUntraced(function* (
  write: (message: string) => Effect.Effect<void, Socket.SocketError>,
) {
  const queue = yield* Queue.unbounded<string, Cause.Done>();
  yield* Effect.acquireRelease(
    Queue.take(queue).pipe(
      Effect.flatMap((message) => Effect.ignore(write(message))),
      Effect.forever,
      Effect.ignore,
      Effect.forkDetach({ startImmediately: true }),
    ),
    (sending) =>
      Queue.end(queue).pipe(
        Effect.andThen(Fiber.await(sending)),
        Effect.timeoutOption(FINAL_SEND_TIMEOUT),
        Effect.andThen(Fiber.interrupt(sending)),
      ),
  );
  return (message: string) => void Queue.offerUnsafe(queue, message);
});

/** Runs one viewer's session and returns how to close its socket. */
const serveViewer = Effect.fnUntraced(function* (input: {
  readonly client: Socket.Socket;
  /** Completed once the viewer has the room. */
  readonly started: Deferred.Deferred<void>;
  readonly space: ResolvedComputerSpaceTarget;
  readonly room: DesktopRoom;
  readonly canOperate: boolean;
  readonly maxFps: number;
  readonly maxDimension: number;
}) {
  const { client, space, room, canOperate } = input;
  const toClient = yield* client.writer;
  const media = yield* Effect.acquireRelease(
    CuaSpaceClient.openMedia(space, {
      interactive: canOperate,
      maxFps: input.maxFps,
      maxDimension: input.maxDimension,
    }),
    // Also releases any input the Space still holds for this session.
    (opened) => CuaSpaceClient.closeMedia(space, opened.sessionId).pipe(Effect.ignore),
  ).pipe(Effect.result);
  if (media._tag === "Failure")
    return new Socket.CloseEvent(COMPUTER_SPACE_UNAVAILABLE_CLOSE_CODE, media.failure.reason);
  const upstream = yield* Socket.makeWebSocket(media.success.mediaUrl, {
    openTimeout: "10 seconds",
    protocols: [RCDP_SUBPROTOCOL],
  });
  const toUpstream = yield* upstream.writer;
  const { pull } = yield* upstream.reader;
  const sendUpstream = yield* makeUpstreamSender(toUpstream.write);
  const ready = yield* Deferred.make<void>();
  const failed = yield* Deferred.make<void>();
  const sessionId = NodeCrypto.randomUUID();
  const openPublisher = yield* DesktopPublisherOpener;
  // Released before the upstream socket closes, so held input is let go through it.
  const publisher = yield* Effect.acquireRelease(
    Effect.sync(() =>
      openPublisher({
        sessionId,
        mediaSessionId: media.success.sessionId,
        url: room.url,
        token: room.publisherToken,
        viewerIdentity: room.viewerIdentity,
        canOperate,
        sendUpstream,
        onReady: () => Deferred.doneUnsafe(ready, Effect.void),
        onFailure: () => Deferred.doneUnsafe(failed, Effect.void),
      }),
    ),
    (opened) =>
      Effect.promise(() => opened.stop()).pipe(Effect.timeoutOption("5 seconds"), Effect.asVoid),
  );
  const relayUpstream = Effect.gen(function* () {
    while (true) for (const frame of yield* pull) publisher.receive(frame);
  });
  const announce = Effect.gen(function* () {
    yield* Deferred.await(ready);
    const message = yield* encodeReady({
      type: "webrtc_ready",
      sessionId,
      url: room.url,
      token: room.viewerToken,
      publisherIdentity: room.publisherIdentity,
      canOperate,
    });
    yield* toClient.write(message);
    yield* Deferred.succeed(input.started, undefined);
    return yield* Effect.never;
  });
  return yield* Effect.raceAllFirst([relayUpstream, announce, Deferred.await(failed)]).pipe(
    Effect.ignore,
    Effect.as(fallback),
  );
});

// Request middleware owns tracing, including the long-lived signalling socket.
const webRtcHandler = Effect.fnUntraced(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest;
  if (request.headers.upgrade?.toLowerCase() !== "websocket")
    return HttpServerResponse.text("Upgrade Required", { status: 426 });
  const url = requestUrl(request);
  if (Option.isNone(url)) return HttpServerResponse.text("Bad Request", { status: 400 });
  const session = yield* authenticateMediaRequest(AuthOrchestrationReadScope);
  const params = url.value.searchParams;
  const canOperate =
    session.scopes.includes(AuthOrchestrationOperateScope) && params.get("interactive") !== "false";
  const resolved = yield* (yield* ComputerSpaceTargetResolver).resolve;
  if (Option.isNone(resolved)) {
    yield* closeUnavailable(request, "not-configured").pipe(Effect.scoped);
    return HttpServerResponse.empty();
  }
  const room = yield* (yield* DesktopRooms).open({ canOperate });
  if (Option.isNone(room)) {
    yield* closeUnavailable(request, fallback.reason ?? "", fallback.code).pipe(Effect.scoped);
    return HttpServerResponse.empty();
  }
  yield* Effect.scoped(
    Effect.gen(function* () {
      const client = yield* request.upgrade;
      const toClient = yield* client.writer;
      const { pull } = yield* client.reader;
      // Clients send nothing here; reading only notices them leave.
      const clientLeft = Effect.forever(pull).pipe(Effect.ignore, Effect.as(undefined));
      const started = yield* Deferred.make<void>();
      // Tells the viewer itself: opening the Space session cannot be interrupted, only undone.
      const startupLimit = Deferred.await(started).pipe(
        Effect.timeoutOption(STARTUP_TIMEOUT),
        Effect.flatMap((result) =>
          Option.isSome(result) ? Effect.never : toClient.write(fallback),
        ),
        Effect.ignore,
        Effect.as(undefined),
      );
      const close = yield* Effect.raceAllFirst([
        clientLeft,
        awaitRevocation(session),
        startupLimit,
        serveViewer({
          client,
          started,
          space: resolved.value,
          room: room.value,
          canOperate,
          maxFps: intParam(params, "maxFps", MAX_FPS, MAX_FPS),
          maxDimension: intParam(params, "maxDimension", MAX_DIMENSION, MAX_DIMENSION),
        }).pipe(
          Effect.scoped,
          Effect.catchCause(() => Effect.succeed(fallback)),
        ),
      ]);
      if (close !== undefined) yield* toClient.write(close);
    }),
  ).pipe(Effect.ignoreCause);
  return HttpServerResponse.empty();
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
      COMPUTER_SPACE_WEBRTC_PATH,
      webRtcHandler().pipe(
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
