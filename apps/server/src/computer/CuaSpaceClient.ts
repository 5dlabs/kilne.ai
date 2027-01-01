import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { HttpClient, HttpClientRequest } from "effect/http";

import type { ResolvedComputerSpaceTarget } from "./ComputerSpaceTargetResolver.ts";
import {
  decodeMessage,
  decodeString,
  encodeMessage,
  frameGrpcWeb,
  GrpcStatus,
  parseGrpcWebBody,
} from "./grpcWeb.ts";

/** Carries no upstream text: a Space's error bodies are not ours to show or log. */
export class CuaSpaceError extends Schema.TaggedError<CuaSpaceError>()("CuaSpaceError", {
  reason: Schema.Literals(["unauthorized", "unreachable", "protocol"]),
}) {}

const MediaCodec = { h264: 1 } as const;
const MediaPolicy = { viewOnly: 1, allowActivation: 3 } as const;

export interface MediaSession {
  readonly sessionId: string;
  /** Absolute `wss://…/media?ticket=…`. The ticket is session-scoped and short-lived. */
  readonly mediaUrl: string;
}

export interface OpenMediaOptions {
  readonly interactive: boolean;
  readonly maxFps: number;
  readonly maxDimension: number;
}

const bearer = (resolved: ResolvedComputerSpaceTarget) => ({
  authorization: `Bearer ${Redacted.value(resolved.token)}`,
});

const call = Effect.fn("CuaSpaceClient.call")(function* (
  resolved: ResolvedComputerSpaceTarget,
  method: string,
  message: Uint8Array,
) {
  const client = yield* HttpClient.HttpClient;
  const request = HttpClientRequest.post(`${resolved.target.origin}/${method}`, {
    headers: { ...bearer(resolved), "x-grpc-web": "1", accept: "application/grpc-web+proto" },
  }).pipe(HttpClientRequest.bodyUint8Array(frameGrpcWeb(message), "application/grpc-web+proto"));
  const response = yield* client.execute(request).pipe(
    Effect.provideService(HttpClient.TracerPropagationEnabled, false),
    Effect.timeout("10 seconds"),
    Effect.tapError((cause) => Effect.logDebug("CuaSpace request failed", { reason: cause._tag })),
    Effect.mapError(() => new CuaSpaceError({ reason: "unreachable" })),
  );
  if (response.status === 401 || response.status === 403)
    return yield* new CuaSpaceError({ reason: "unauthorized" });
  if (response.status !== 200) return yield* new CuaSpaceError({ reason: "unreachable" });
  const body = yield* response.arrayBuffer.pipe(
    Effect.tapError((cause) =>
      Effect.logDebug("CuaSpace response body read failed", { reason: cause._tag }),
    ),
    Effect.mapError(() => new CuaSpaceError({ reason: "unreachable" })),
  );
  const parsed = yield* Effect.try({
    try: () => parseGrpcWebBody(new Uint8Array(body)),
    catch: () => new CuaSpaceError({ reason: "protocol" }),
  });
  const status = Number(response.headers["grpc-status"] ?? parsed.trailers.get("grpc-status") ?? 0);
  if (status === GrpcStatus.unauthenticated || status === GrpcStatus.permissionDenied)
    return yield* new CuaSpaceError({ reason: "unauthorized" });
  if (status !== GrpcStatus.ok) return yield* new CuaSpaceError({ reason: "protocol" });
  return parsed.message ?? new Uint8Array();
});

const decodeOrFail = <A>(decode: () => A) =>
  Effect.try({ try: decode, catch: () => new CuaSpaceError({ reason: "protocol" }) });

/** `/health` needs no credential, so an authenticated no-op call proves the token. */
export const checkHealth = Effect.fn("CuaSpaceClient.checkHealth")(function* (
  resolved: ResolvedComputerSpaceTarget,
) {
  yield* call(resolved, "cua.env.v1.SystemService/GetCapabilities", new Uint8Array());
});

export const encodeOpenMediaRequest = (displayId: string, options: OpenMediaOptions) =>
  encodeMessage([
    { field: 1, bytes: encodeMessage([{ field: 1, bytes: displayId }]) },
    { field: 2, varint: MediaCodec.h264 },
    { field: 3, varint: options.maxFps },
    ...(options.maxDimension > 0 ? [{ field: 4, varint: options.maxDimension }] : []),
    {
      field: 6,
      varint: options.interactive ? MediaPolicy.allowActivation : MediaPolicy.viewOnly,
    },
    // ticket_ttl: the ticket is used once, right away.
    { field: 8, bytes: encodeMessage([{ field: 1, varint: 60 }]) },
  ]);

const decodeOpenMediaResponse = (origin: string, bytes: Uint8Array): MediaSession => {
  const message = decodeMessage(bytes);
  const sessionId = decodeString(message, 1);
  const ticket = decodeString(message, 2);
  const wsPath = decodeString(message, 4);
  if (!sessionId || !ticket) throw new Error("OpenMedia response is missing its session");
  const url = new URL(wsPath || "/media", origin);
  if (url.protocol === "http:") url.protocol = "ws:";
  if (url.protocol === "https:") url.protocol = "wss:";
  if (!url.searchParams.has("ticket")) url.searchParams.set("ticket", ticket);
  return { sessionId, mediaUrl: url.toString() };
};

export const openMedia = Effect.fn("CuaSpaceClient.openMedia")(function* (
  resolved: ResolvedComputerSpaceTarget,
  options: OpenMediaOptions,
) {
  const response = yield* call(
    resolved,
    "cua.env.v1.StreamService/OpenMedia",
    encodeOpenMediaRequest(resolved.target.displayId, options),
  );
  return yield* decodeOrFail(() => decodeOpenMediaResponse(resolved.target.origin, response));
});

/** Closing the socket leaves the session open upstream until it expires, so close it here. */
export const closeMedia = Effect.fn("CuaSpaceClient.closeMedia")(function* (
  resolved: ResolvedComputerSpaceTarget,
  sessionId: string,
) {
  yield* call(
    resolved,
    "cua.env.v1.StreamService/CloseMedia",
    encodeMessage([{ field: 1, bytes: sessionId }]),
  );
});
