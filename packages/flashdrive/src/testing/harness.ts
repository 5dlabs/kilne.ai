// @effect-diagnostics nodeBuiltinImport:off - loopback fixture for real sockets.
import * as NodeHttp from "node:http";

import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import {
  FetchHttpClient,
  HttpClient,
  HttpClientError,
  type HttpClientRequest,
  HttpClientResponse,
} from "effect/http";

import * as FlashDriveClient from "../FlashDriveClient.ts";
import { type FakeFlashDrive, makeFakeFlashDrive, TOKEN } from "./fakeFlashDrive.ts";

const connect = (
  http: Layer.Layer<HttpClient.HttpClient>,
  options: Partial<FlashDriveClient.FlashDriveClientOptions>,
) =>
  FlashDriveClient.FlashDriveClient.pipe(
    Effect.provide(
      FlashDriveClient.layer({
        credential: Effect.succeed(Redacted.make(TOKEN)),
        client: { name: "kiln-test", version: "0.0.1" },
        // No wait between attempts, so only tests about waiting need to move the clock.
        retry: { baseDelay: 0 },
        ...options,
      }).pipe(Layer.provide(http)),
    ),
  );

const bodyOf = (request: HttpClientRequest.HttpClientRequest): Uint8Array => {
  const { body } = request;
  return (body._tag === "Uint8Array" || body._tag === "Raw") && body.body instanceof Uint8Array
    ? body.body
    : new Uint8Array();
};

const inMemory = (service: FakeFlashDrive) =>
  HttpClient.make((request, url) => {
    const answer = service.handle({
      method: request.method,
      path: url.pathname,
      query: url.searchParams,
      headers: { ...request.headers },
      body: bodyOf(request),
    });
    if (answer === "hung") return Effect.never;
    if (answer === "dropped") {
      const reason = new HttpClientError.TransportError({ request, cause: "connection reset" });
      return Effect.fail(new HttpClientError.HttpClientError({ reason }));
    }
    const body = request.method === "HEAD" ? null : new Uint8Array(answer.body);
    return Effect.succeed(HttpClientResponse.fromWeb(request, new Response(body, answer)));
  });

/** A client and a synthetic service joined in memory. */
export const setup = Effect.fnUntraced(function* (
  options: Partial<FlashDriveClient.FlashDriveClientOptions> = {},
) {
  const service = makeFakeFlashDrive();
  const client = yield* connect(Layer.succeed(HttpClient.HttpClient, inMemory(service)), options);
  return { service, client };
});

/** The same pair over real loopback sockets, so a lost answer is a socket the server destroyed. */
export const setupLoopback = Effect.fnUntraced(function* (
  options: Partial<FlashDriveClient.FlashDriveClientOptions> = {},
) {
  const service = makeFakeFlashDrive();
  const hung = yield* Deferred.make<void>();
  const hangUp = yield* Deferred.make<void>();
  const server = NodeHttp.createServer((request, response) => {
    const chunks: Array<Buffer> = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const url = new URL(request.url ?? "/", "http://127.0.0.1");
      const answer = service.handle({
        method: request.method ?? "",
        path: url.pathname,
        query: url.searchParams,
        headers: Object.fromEntries(
          Object.entries(request.headers).map(([name, value]) => [name, String(value)]),
        ),
        body: new Uint8Array(Buffer.concat(chunks)),
      });
      if (answer === "hung") {
        response.on("close", () => Deferred.doneUnsafe(hangUp, Effect.void));
        Deferred.doneUnsafe(hung, Effect.void);
        return;
      }
      if (answer === "dropped") {
        request.socket.destroy();
        return;
      }
      response.writeHead(answer.status, answer.headers);
      const declared = answer.headers["content-length"];
      if (request.method !== "HEAD" && declared !== undefined && +declared > answer.body.length) {
        response.write(answer.body, () => request.socket.destroy());
        return;
      }
      response.end(answer.body);
    });
  });
  const port = yield* Effect.acquireRelease(
    Effect.callback<number>((resume) => {
      server.listen(0, "127.0.0.1", () => {
        const address = server.address();
        resume(Effect.succeed(typeof address === "object" ? (address?.port ?? 0) : 0));
      });
    }),
    () =>
      Effect.callback<void>((resume) => {
        server.close(() => resume(Effect.void));
        server.closeAllConnections();
      }),
  );
  const origin = `http://127.0.0.1:${port}`;
  service.settings.signedOrigin = origin;
  const client = yield* connect(FetchHttpClient.layer, { baseUrl: origin, ...options });
  return {
    service,
    client,
    /** Resolves when the server holds a request open. */
    hung: Deferred.await(hung),
    /** Resolves when the client closes that request. */
    hangUp: Deferred.await(hangUp),
  };
});
