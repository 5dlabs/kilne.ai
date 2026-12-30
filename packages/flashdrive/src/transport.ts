import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Random from "effect/Random";
import type * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import {
  FetchHttpClient,
  type Headers,
  HttpBody,
  HttpClient,
  type HttpClientError,
  HttpClientRequest,
  type HttpMethod,
} from "effect/http";

import {
  FlashDriveAlreadyExistsError,
  FlashDriveAuthenticationError,
  type FlashDriveCallError,
  type FlashDriveCredentialError,
  FlashDriveCursorResetError,
  FlashDriveInvalidInputError,
  FlashDriveNotFoundError,
  FlashDriveOutcomeUnknownError,
  FlashDrivePathRefusedError,
  FlashDrivePermissionError,
  FlashDriveQuotaError,
  FlashDriveRateLimitedError,
  FlashDriveRejectedError,
  FlashDriveResponseError,
  FlashDriveStaleVersionError,
  FlashDriveUnavailableError,
} from "./errors.ts";
import { FlashDriveErrorEnvelope } from "./schemas.ts";

export interface TransportOptions {
  /** Read before every attempt, so a rotated credential takes effect without a new client. */
  readonly credential: Effect.Effect<Redacted.Redacted, FlashDriveCredentialError>;
  /** This application's own name and version. Never name FlashDrive's official SDK or CLI here. */
  readonly client: { readonly name: string; readonly version: string };
  /** Origin only; `/v1` is added. HTTPS, or HTTP on loopback for a local fake. */
  readonly baseUrl?: string | undefined;
  readonly requestTimeout?: Duration.Input | undefined;
  /** Bounds each request that carries file bytes. */
  readonly transferTimeout?: Duration.Input | undefined;
  readonly retry?:
    | {
        readonly maxAttempts?: number | undefined;
        readonly baseDelay?: Duration.Input | undefined;
        /** A longer `Retry-After` fails at once, so the caller can schedule the wait itself. */
        readonly maxDelay?: Duration.Input | undefined;
      }
    | undefined;
}

export interface CallSpec {
  readonly operation: string;
  readonly method: HttpMethod.HttpMethod;
  readonly path: string;
  readonly query?: Record<string, string | number | boolean | undefined> | undefined;
  readonly json?: unknown;
  readonly bytes?: Uint8Array | undefined;
  readonly headers?: Record<string, string> | undefined;
  /** Replays of the same key and body apply once, so only a keyed change survives a lost answer. */
  readonly idempotencyKey?: string | undefined;
  readonly ifMatch?: string | undefined;
  readonly anonymous?: boolean | undefined;
  readonly transfersBytes?: boolean | undefined;
  /** On a create, both documented "already there" answers mean the external ID is taken. */
  readonly creates?: boolean | undefined;
  /** On the change feed, a cursor from another drive or token needs the same recovery as a reset. */
  readonly followsChanges?: boolean | undefined;
}

export interface Answer {
  readonly status: number;
  readonly headers: Headers.Headers;
  readonly body: Uint8Array;
}

export type Attempt =
  | ({ readonly _tag: "Answered" } & Answer)
  | { readonly _tag: "Dropped"; readonly cause: unknown };

const DEFAULT_BASE_URL = "https://api.flashdrive.space";
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);
const CLIENT_NAME = /^[A-Za-z0-9._-]{1,64}$/;
const CLIENT_VERSION = /^[A-Za-z0-9._+-]{1,40}$/;
const IDEMPOTENCY_KEY = /^[\x21-\x7e]{1,128}$/;
const ID = /^[A-Za-z0-9_-]{1,128}$/;
const ETAG = /^(?:W\/)?"[\x21\x23-\x7e]+"$/;
const NO_REDIRECT: RequestInit = { redirect: "manual" };

const decodeErrorEnvelope = Schema.decodeUnknownOption(
  Schema.fromJsonString(FlashDriveErrorEnvelope),
);

const isLoopbackHttp = (url: URL): boolean =>
  url.protocol === "http:" && LOOPBACK_HOSTS.has(url.hostname);

/** Rejects IDs that would change the route, such as `..` or one holding a slash. */
export const pathId = Effect.fnUntraced(function* (operation: string, field: string, id: string) {
  if (ID.test(id)) return id;
  return yield* new FlashDriveInvalidInputError({ operation, field, rule: "is not a resource ID" });
});

/** The strong entity tag the docs define for a file revision. */
export const revisionTag = (revision: string): string => `"${revision}"`;

const text = (body: Uint8Array): string => new TextDecoder().decode(body);

const ERROR_TYPE_BY_STATUS: Record<number, string> = {
  400: "invalid",
  401: "auth",
  402: "payment_required",
  403: "permission",
  404: "not_found",
  409: "conflict",
  412: "precondition",
  413: "too_large",
  426: "upgrade",
  428: "precondition",
  429: "rate_limit",
};
// The statuses the docs call ambiguous, plus the slow-body timeout.
const TRANSIENT_STATUSES = new Set([408, 429, 502, 503, 504]);

interface Refusal {
  readonly status: number;
  readonly type: string;
  readonly code: string;
  readonly requestId: string | undefined;
  readonly field: string | undefined;
  readonly index: number | undefined;
  readonly retryAfterMs: number | undefined;
  /** Whether the same request can simply be sent again after a wait. */
  readonly repeatable: boolean;
}

const seconds = (value: unknown): number | undefined => {
  const parsed = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  return typeof parsed === "number" && Number.isFinite(parsed) && parsed >= 0
    ? parsed * 1000
    : undefined;
};

const readRefusal = (answer: Answer): Refusal => {
  const envelope = decodeErrorEnvelope(text(answer.body));
  const error = Option.isSome(envelope) ? envelope.value.error : undefined;
  const advice = error?.retryable;
  const field = error?.details["field"];
  const index = error?.details["index"];
  return {
    status: answer.status,
    type: error?.type ?? ERROR_TYPE_BY_STATUS[answer.status] ?? "unavailable",
    code: error?.code ?? `http_${answer.status}`,
    requestId: error?.requestId ?? answer.headers["x-request-id"],
    field: typeof field === "string" ? field : undefined,
    index: typeof index === "number" ? index : undefined,
    retryAfterMs:
      seconds(answer.headers["retry-after"]) ?? seconds(error?.details["retry_after_seconds"]),
    repeatable:
      advice === "after_backoff" || advice === "after_retry_after"
        ? error?.retryKey !== "new"
        : advice !== "never" && advice !== "after_change" && TRANSIENT_STATUSES.has(answer.status),
  };
};

/** True when the answer proves the service did not act on this attempt. */
const isDefiniteRefusal = (refusal: Refusal): boolean =>
  refusal.status < 500 && refusal.status !== 408;

/**
 * True when a refusal of a repeat also settles an earlier unanswered attempt. A same-key repeat
 * replays the first answer, but a check made before the key is looked up says nothing about it.
 */
const settlesEarlierAttempt = (refusal: Refusal): boolean =>
  !refusal.repeatable && refusal.type !== "auth" && refusal.type !== "permission";

const refusalError = (spec: CallSpec, refusal: Refusal): FlashDriveCallError => {
  const { operation } = spec;
  const { status, code, type } = refusal;
  const fields = { operation, status, code, requestId: refusal.requestId };
  if (code === "git_data_stays_local" || code === "env_file_stays_local") {
    const reason = code === "git_data_stays_local" ? "git" : "env-file";
    return new FlashDrivePathRefusedError({ operation, reason, refusedBy: "service" });
  }
  if (code === "stale_version") return new FlashDriveStaleVersionError(fields);
  if (spec.creates && (code === "precondition_required" || code === "already_exists")) {
    return new FlashDriveAlreadyExistsError(fields);
  }
  if (code === "cursor_reset" || (spec.followsChanges && code === "invalid_cursor")) {
    return new FlashDriveCursorResetError(fields);
  }
  switch (type) {
    case "auth":
      return new FlashDriveAuthenticationError(fields);
    case "permission":
      return new FlashDrivePermissionError(fields);
    case "not_found":
      return new FlashDriveNotFoundError(fields);
    case "quota":
    case "payment_required":
      return new FlashDriveQuotaError(fields);
    case "rate_limit":
      return new FlashDriveRateLimitedError({ ...fields, retryAfterMs: refusal.retryAfterMs });
  }
  // Same-key conflicts such as request_in_progress and drive_busy: refused for now, not for good.
  if (refusal.repeatable) {
    return new FlashDriveRateLimitedError({ ...fields, retryAfterMs: refusal.retryAfterMs });
  }
  return new FlashDriveRejectedError({
    ...fields,
    type,
    field: refusal.field,
    index: refusal.index,
  });
};

export const makeTransport = Effect.fnUntraced(function* (options: TransportOptions) {
  const http = yield* HttpClient.HttpClient;
  const invalidOption = (field: string, rule: string) =>
    new FlashDriveInvalidInputError({ operation: "configure", field, rule });

  const baseUrl = URL.parse(options.baseUrl ?? DEFAULT_BASE_URL);
  if (baseUrl === null || (baseUrl.protocol !== "https:" && !isLoopbackHttp(baseUrl))) {
    return yield* invalidOption("baseUrl", "must use HTTPS, or HTTP on loopback");
  }
  if (baseUrl.pathname !== "/" || baseUrl.search !== "" || baseUrl.username !== "") {
    return yield* invalidOption("baseUrl", "must be an origin without a path, query or user");
  }
  if (!CLIENT_NAME.test(options.client.name)) {
    return yield* invalidOption("client.name", "must be 1 to 64 letters, digits, '.', '_' or '-'");
  }
  if (!CLIENT_VERSION.test(options.client.version)) {
    return yield* invalidOption(
      "client.version",
      "must be 1 to 40 letters, digits, '.', '_', '+' or '-'",
    );
  }
  const maxAttempts = options.retry?.maxAttempts ?? 3;
  if (!Number.isInteger(maxAttempts) || maxAttempts < 1) {
    return yield* invalidOption("retry.maxAttempts", "must be a positive integer");
  }

  const clientHeader = `${options.client.name}/${options.client.version}`;
  const requestTimeout = options.requestTimeout ?? Duration.seconds(30);
  const transferTimeout = options.transferTimeout ?? Duration.seconds(120);
  const baseDelayMs = Duration.toMillis(options.retry?.baseDelay ?? Duration.millis(500));
  const maxDelayMs = Duration.toMillis(options.retry?.maxDelay ?? Duration.seconds(30));

  // Untraced: each API operation already owns a span, and transfer URLs must stay out of telemetry.
  const exchange = Effect.fnUntraced(
    function* (request: HttpClientRequest.HttpClientRequest) {
      const response = yield* http.execute(request);
      const body =
        request.method === "HEAD" ? new Uint8Array() : new Uint8Array(yield* response.arrayBuffer);
      const declared = response.headers["content-length"];
      // A proxy can end a body early without a transport error. Compressed lengths don't compare.
      if (
        request.method !== "HEAD" &&
        declared !== undefined &&
        response.headers["content-encoding"] === undefined &&
        Number(declared) !== body.length
      ) {
        return { _tag: "Dropped", cause: "The response body ended early." } satisfies Attempt;
      }
      return {
        _tag: "Answered",
        status: response.status,
        headers: response.headers,
        body,
      } satisfies Attempt;
    },
    // Trace headers would tell a third party about our spans, and a signed URL takes exact headers.
    Effect.provideService(HttpClient.TracerPropagationEnabled, false),
    Effect.provideService(HttpClient.TracerDisabledWhen, () => true),
    Effect.provideService(FetchHttpClient.RequestInit, NO_REDIRECT),
  );

  const attempt = (request: HttpClientRequest.HttpClientRequest, timeout: Duration.Input) =>
    exchange(request).pipe(
      Effect.timeoutOrElse({
        duration: timeout,
        orElse: () => Effect.succeed<Attempt>({ _tag: "Dropped", cause: "The request timed out." }),
      }),
      // The wrapped error keeps the request, with its credential and signed URL. Keep only its cause.
      Effect.catch((error: HttpClientError.HttpClientError) =>
        Effect.succeed<Attempt>({ _tag: "Dropped", cause: error.cause ?? error.reason._tag }),
      ),
    );

  /** Milliseconds to wait before another attempt, or undefined to stop. */
  const nextDelay = Effect.fnUntraced(function* (
    attemptNumber: number,
    retryAfterMs: number | undefined,
  ) {
    if (attemptNumber >= maxAttempts) return undefined;
    if (retryAfterMs !== undefined && retryAfterMs > maxDelayMs) return undefined;
    const jitter = 0.5 + (yield* Random.next) / 2;
    const backoff = Math.min(baseDelayMs * 2 ** (attemptNumber - 1), maxDelayMs) * jitter;
    return Math.max(backoff, retryAfterMs ?? 0);
  });

  /** Sends one API call and returns its 2xx answer. Retries only what is proven safe to repeat. */
  const call = Effect.fnUntraced(function* (
    spec: CallSpec,
  ): Effect.fn.Return<Answer, FlashDriveCallError> {
    const { operation, idempotencyKey, ifMatch } = spec;
    if (idempotencyKey !== undefined && !IDEMPOTENCY_KEY.test(idempotencyKey)) {
      return yield* new FlashDriveInvalidInputError({
        operation,
        field: "idempotencyKey",
        rule: "must be 1 to 128 visible ASCII characters without spaces",
      });
    }
    if (ifMatch !== undefined && !ETAG.test(ifMatch)) {
      return yield* new FlashDriveInvalidInputError({
        operation,
        field: "revision",
        rule: "is not a revision or entity tag this service issued",
      });
    }

    const query = Object.entries(spec.query ?? {}).flatMap(([name, value]) =>
      value === undefined ? [] : [[name, String(value)] as const],
    );
    let request = HttpClientRequest.make(spec.method)(`${baseUrl.origin}/v1${spec.path}`, {
      urlParams: query,
      headers: { "flashdrive-client": clientHeader, ...spec.headers },
    });
    if (idempotencyKey !== undefined) {
      request = HttpClientRequest.setHeader(request, "idempotency-key", idempotencyKey);
    }
    if (ifMatch !== undefined) request = HttpClientRequest.setHeader(request, "if-match", ifMatch);
    // Encoded once, so every attempt sends the same bytes under the same key.
    if (spec.bytes !== undefined) {
      request = HttpClientRequest.setBody(request, HttpBody.uint8Array(spec.bytes));
    } else if (spec.json !== undefined) {
      request = HttpClientRequest.setBody(request, HttpBody.jsonUnsafe(spec.json));
    }

    const reads = spec.method === "GET" || spec.method === "HEAD";
    const survivesLostAnswer = reads || idempotencyKey !== undefined;
    const timeout = spec.transfersBytes ? transferTimeout : requestTimeout;

    let earlierAttemptInDoubt = false;
    // Whatever stops a repeat, it proves nothing about an attempt that was sent and not answered.
    const credential = options.credential.pipe(
      Effect.mapError((cause) =>
        earlierAttemptInDoubt
          ? new FlashDriveOutcomeUnknownError({ operation, idempotencyKey, cause })
          : cause,
      ),
    );
    for (let attemptNumber = 1; ; attemptNumber++) {
      const outcome = yield* attempt(
        spec.anonymous ? request : HttpClientRequest.bearerToken(request, yield* credential),
        timeout,
      );
      if (outcome._tag === "Answered" && outcome.status < 300) return outcome;
      if (outcome._tag === "Answered" && outcome.status < 400) {
        if (earlierAttemptInDoubt) {
          return yield* new FlashDriveOutcomeUnknownError({
            operation,
            idempotencyKey,
            status: outcome.status,
          });
        }
        return yield* new FlashDriveResponseError({
          operation,
          status: outcome.status,
          problem: "a redirect the API does not document",
        });
      }

      const refusal = outcome._tag === "Answered" ? readRefusal(outcome) : undefined;
      const definite = refusal !== undefined && isDefiniteRefusal(refusal);
      const mayRepeat = (refusal?.repeatable ?? true) && (definite || survivesLostAnswer);
      const delay = mayRepeat ? yield* nextDelay(attemptNumber, refusal?.retryAfterMs) : undefined;
      if (delay !== undefined) {
        earlierAttemptInDoubt ||= !reads && !definite;
        yield* Effect.sleep(delay);
        continue;
      }

      if (
        refusal !== undefined &&
        definite &&
        (!earlierAttemptInDoubt || settlesEarlierAttempt(refusal))
      ) {
        return yield* refusalError(spec, refusal);
      }
      const unanswered = {
        operation,
        status: refusal?.status,
        code: refusal?.code,
        retryAfterMs: refusal?.retryAfterMs,
        cause: outcome._tag === "Dropped" ? outcome.cause : undefined,
      };
      return yield* reads
        ? new FlashDriveUnavailableError(unanswered)
        : new FlashDriveOutcomeUnknownError({ ...unanswered, idempotencyKey });
    }
  });

  /**
   * Sends file bytes to a signed URL with exactly the headers the service named, and never the
   * credential. One attempt: the caller renews the URL between attempts.
   */
  const putSigned = (url: URL, headers: Record<string, string>, bytes: Uint8Array) =>
    attempt(
      HttpClientRequest.put(url).pipe(
        HttpClientRequest.setBody(HttpBody.raw(bytes, { contentLength: bytes.length })),
        HttpClientRequest.setHeaders(headers),
      ),
      transferTimeout,
    );

  return {
    call,
    putSigned,
    nextDelay,
    acceptsSignedUrl: (url: URL): boolean =>
      url.protocol === "https:" || (isLoopbackHttp(url) && isLoopbackHttp(baseUrl)),
  };
});
export type Transport = Effect.Success<ReturnType<typeof makeTransport>>;

/** Builds a decoder for one JSON answer. Call it at module level: compiling a schema is not free. */
export const answerDecoder = <A, I>(schema: Schema.Codec<A, I>) => {
  const decode = Schema.decodeUnknownEffect(Schema.fromJsonString(schema));
  return (operation: string) => (answer: Answer) =>
    decode(text(answer.body)).pipe(
      Effect.mapError(
        (cause) =>
          new FlashDriveResponseError({
            operation,
            status: answer.status,
            problem: "a body this client does not understand",
            cause,
          }),
      ),
    );
};
