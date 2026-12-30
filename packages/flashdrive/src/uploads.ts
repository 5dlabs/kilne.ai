import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Digest from "effect/crypto/Digest";

import {
  type FlashDriveCallError,
  FlashDriveInvalidInputError,
  FlashDriveOutcomeUnknownError,
  FlashDriveResponseError,
  FlashDriveUploadFailedError,
  FlashDriveUploadInterruptedError,
  FlashDriveUploadPendingError,
} from "./errors.ts";
import type { ResourceContext } from "./resources.ts";
import {
  type FlashDriveDocument,
  FlashDriveIngestionMetrics,
  type FlashDriveMetadata,
  FlashDriveOperation,
  FlashDrivePreparedUpload,
  FlashDriveTransferInstructions,
  FlashDriveUpload,
} from "./schemas.ts";
import { answerDecoder, pathId } from "./transport.ts";

// Each step needs its own key, derived from the caller's, and the service allows 128 characters.
const MAX_UPLOAD_KEY = 96;
const DEFAULT_SETTLE_TIMEOUT = Duration.seconds(60);
const FIRST_POLL_MS = 250;
const SLOWEST_POLL_MS = 5_000;

const decodePrepared = answerDecoder(FlashDrivePreparedUpload);
const decodeTransfer = answerDecoder(FlashDriveTransferInstructions);
const decodeUpload = answerDecoder(FlashDriveUpload);
const decodeOperation = answerDecoder(FlashDriveOperation);
const decodeMetrics = answerDecoder(FlashDriveIngestionMetrics);

/** Text formats are read and indexed, and must match their bytes. `file` stores anything as is. */
export type FlashDriveUploadFormat = "file" | "txt" | "md" | "pdf" | "docx";

export interface UploadOptions {
  /** Save this before uploading to be able to continue after a restart. At most 96 characters. */
  readonly idempotencyKey?: string | undefined;
  /** How long to wait for the new revision after the service accepts the bytes. Default 60 s. */
  readonly settleTimeout?: Duration.Input | undefined;
}

export interface CreateFileInput extends UploadOptions {
  readonly driveId: string;
  /** The file's permanent key in the drive. By convention its path at creation. */
  readonly externalId: string;
  readonly filename: string;
  readonly format: FlashDriveUploadFormat;
  readonly bytes: Uint8Array;
  readonly folderId?: string | null | undefined;
  readonly metadata?: FlashDriveMetadata | undefined;
}

/** The parts of a file's details that a replacement must send back to keep them. */
export type ReplaceBase = Pick<
  FlashDriveDocument,
  "id" | "externalId" | "filename" | "sourceFormat" | "folderId" | "metadata" | "latestRevision"
>;

export interface ReplaceFileInput extends UploadOptions {
  readonly driveId: string;
  /** The version you read and based the new bytes on. Its revision guards the write. */
  readonly base: ReplaceBase;
  readonly bytes: Uint8Array;
}

const isServiceLabel = (name: string): boolean =>
  name.startsWith("media.") || name.startsWith("index.");

/** After completion was requested, a failed read says nothing about the upload, so never refuse. */
const stillPending = (uploadId: string, state: string) =>
  Effect.mapError(
    (cause: FlashDriveCallError) => new FlashDriveUploadPendingError({ uploadId, state, cause }),
  );

export const makeUploads = Effect.fnUntraced(function* ({
  transport,
  guardPaths,
  idempotencyKey,
}: ResourceContext) {
  const digest = yield* Digest.Digest;

  const get = Effect.fn("FlashDrive.uploads.get")(function* (input: {
    readonly driveId: string;
    readonly uploadId: string;
  }) {
    const operation = "uploads.get";
    const driveId = yield* pathId(operation, "driveId", input.driveId);
    const uploadId = yield* pathId(operation, "uploadId", input.uploadId);
    const answer = yield* transport.call({
      operation,
      method: "GET",
      path: `/drives/${driveId}/uploads/${uploadId}`,
    });
    return yield* decodeUpload(operation)(answer);
  });

  /**
   * Waits until an accepted upload names its file and revision, not until it is searchable. The
   * `committedRevision` identifies these bytes. It does not guard the next change: that needs the
   * file's `latestRevision`, which can already be higher.
   */
  const settle = Effect.fnUntraced(function* (
    driveId: string,
    accepted: FlashDriveUpload,
    timeout: Duration.Input,
  ) {
    const deadline = (yield* Clock.currentTimeMillis) + Duration.toMillis(timeout);
    let upload = accepted;
    for (let delay = FIRST_POLL_MS; ; delay = Math.min(delay * 2, SLOWEST_POLL_MS)) {
      const { id: uploadId, state, documentId, operationId, committedRevision, errorCode } = upload;
      const committed = documentId !== null && committedRevision !== null;
      // A stored file can still carry a code, for example when a PDF has no text.
      if (state === "failed" || (errorCode !== null && !committed)) {
        return yield* new FlashDriveUploadFailedError({ uploadId, code: errorCode ?? undefined });
      }
      if (committed) return { uploadId, documentId, operationId, committedRevision };
      if ((yield* Clock.currentTimeMillis) + delay > deadline) {
        return yield* new FlashDriveUploadPendingError({ uploadId, state });
      }
      yield* Effect.sleep(delay);
      upload = yield* get({ driveId, uploadId }).pipe(stillPending(uploadId, state));
    }
  });

  /**
   * Finishes waiting for an upload by ID, for example after an unknown outcome or a restart. An
   * upload whose bytes never arrived fails as interrupted: repeat it with its original key.
   */
  const resume = Effect.fn("FlashDrive.uploads.resume")(function* (input: {
    readonly driveId: string;
    readonly uploadId: string;
    readonly settleTimeout?: Duration.Input | undefined;
  }) {
    const upload = yield* get(input);
    if (upload.state === "awaiting_content") {
      return yield* new FlashDriveUploadInterruptedError({
        stage: "transfer",
        uploadId: upload.id,
      });
    }
    return yield* settle(input.driveId, upload, input.settleTimeout ?? DEFAULT_SETTLE_TIMEOUT);
  });

  /** Sends the bytes the way the service asks. A repeat finds an upload it already completed. */
  const transfer = Effect.fnUntraced(function* (
    target: { readonly driveId: string; readonly uploadId: string },
    key: string,
    bytes: Uint8Array,
  ) {
    const operation = "uploads.transfer";
    const uploadPath = `/drives/${target.driveId}/uploads/${target.uploadId}`;
    for (let attemptNumber = 1; ; attemptNumber++) {
      // A replayed key would return the first, possibly expired, URL.
      const answer = yield* transport
        .call({
          operation,
          method: "POST",
          path: `${uploadPath}/transfer`,
          idempotencyKey: yield* idempotencyKey(undefined),
          json: {},
        })
        .pipe(
          Effect.flatMap(decodeTransfer(operation)),
          Effect.catchTags({
            FlashDriveRejectedError: Effect.fnUntraced(function* (error) {
              // Both answers can come from an upload that an earlier attempt already completed.
              if (error.code !== "upload_sealed" && error.code !== "upload_expired") {
                return yield* error;
              }
              const upload = yield* get(target).pipe(stillPending(target.uploadId, "sealed"));
              return upload.state === "awaiting_content" ? yield* error : upload;
            }),
          }),
        );
      if ("id" in answer) return answer;
      const instructions = answer;
      if (instructions.transport === "proxy") {
        yield* transport.call({
          operation,
          method: "PUT",
          path: `${uploadPath}/content`,
          idempotencyKey: `${key}.content`,
          bytes,
          transfersBytes: true,
        });
        return "proxy";
      }
      const url = URL.parse(instructions.url ?? "");
      if (instructions.transport !== "direct" || url === null || !transport.acceptsSignedUrl(url)) {
        return yield* new FlashDriveResponseError({
          operation,
          status: 200,
          problem: "transfer instructions this client does not support",
        });
      }
      const outcome = yield* transport.putSigned(url, instructions.headers, bytes);
      if (outcome._tag === "Answered" && outcome.status >= 200 && outcome.status < 300) {
        return "direct";
      }
      const delay = yield* transport.nextDelay(attemptNumber, undefined);
      if (delay === undefined) {
        return yield* new FlashDriveUploadInterruptedError({
          stage: "transfer",
          status: outcome._tag === "Answered" ? outcome.status : undefined,
          cause: outcome._tag === "Dropped" ? outcome.cause : undefined,
        });
      }
      yield* Effect.sleep(delay);
    }
  });

  const run = Effect.fnUntraced(function* (input: {
    readonly operation: string;
    readonly creates: boolean;
    readonly driveId: string;
    readonly bytes: Uint8Array;
    readonly file: Record<string, unknown>;
    readonly options: UploadOptions;
  }) {
    const { operation, bytes, options, creates } = input;
    const driveId = yield* pathId(operation, "driveId", input.driveId);
    const key = yield* idempotencyKey(options.idempotencyKey);
    if (key.length > MAX_UPLOAD_KEY) {
      return yield* new FlashDriveInvalidInputError({
        operation,
        field: "idempotencyKey",
        rule: "holds more than 96 characters",
      });
    }
    const sha256 = yield* digest.digestHex(Digest.sha256, bytes);

    // Nothing becomes visible in the drive before completion, so a lost answer up to there is an
    // interrupted upload. Only a lost completion leaves the outcome unknown.
    const prepared = yield* transport
      .call({
        operation,
        method: "POST",
        path: `/drives/${driveId}/uploads`,
        idempotencyKey: `${key}.prepare`,
        json: { ...input.file, size_bytes: bytes.length, sha256 },
        creates,
      })
      .pipe(
        Effect.catchTags({
          FlashDriveOutcomeUnknownError: ({ status, cause }) =>
            new FlashDriveUploadInterruptedError({
              stage: "prepare",
              idempotencyKey: key,
              status,
              cause,
            }),
        }),
        Effect.flatMap(decodePrepared(operation)),
      );
    const uploadId = yield* pathId(operation, "uploadId", prepared.id);

    const interrupted = (failure: {
      readonly status?: number | undefined;
      readonly cause?: unknown;
    }) =>
      new FlashDriveUploadInterruptedError({
        stage: "transfer",
        idempotencyKey: key,
        uploadId,
        status: failure.status,
        cause: failure.cause,
      });
    const sent = yield* transfer({ driveId, uploadId }, key, bytes).pipe(
      Effect.catchTags({
        FlashDriveOutcomeUnknownError: interrupted,
        FlashDriveUploadInterruptedError: interrupted,
      }),
    );
    const accepted =
      typeof sent !== "string"
        ? sent
        : yield* transport
            .call({
              operation,
              method: "POST",
              path: `/drives/${driveId}/uploads/${uploadId}/complete`,
              idempotencyKey: `${key}.complete`,
              json: sent === "direct" ? { transport: "direct" } : {},
              creates,
            })
            .pipe(
              Effect.catchTags({
                FlashDriveOutcomeUnknownError: ({ status, code, retryAfterMs, cause }) =>
                  new FlashDriveOutcomeUnknownError({
                    operation,
                    idempotencyKey: key,
                    uploadId,
                    status,
                    code,
                    retryAfterMs,
                    cause,
                  }),
              }),
              Effect.flatMap((answer) =>
                decodeUpload(operation)(answer).pipe(stillPending(uploadId, "accepted")),
              ),
            );
    const settled = yield* settle(
      driveId,
      accepted,
      options.settleTimeout ?? DEFAULT_SETTLE_TIMEOUT,
    );
    return { ...settled, sha256, sizeBytes: bytes.length };
  });

  /** Uploads a new file. A taken external ID fails as already existing and changes nothing. */
  const create = Effect.fn("FlashDrive.uploads.create")(function* (input: CreateFileInput) {
    const operation = "uploads.create";
    yield* guardPaths(operation, [input.externalId, input.filename]);
    return yield* run({
      operation,
      creates: true,
      driveId: input.driveId,
      bytes: input.bytes,
      file: {
        external_id: input.externalId,
        filename: input.filename,
        format: input.format,
        folder_id: input.folderId,
        metadata: input.metadata,
      },
      options: input,
    });
  });

  /**
   * Replaces a file's bytes if it is still at `base.latestRevision`, and keeps its name, folder and
   * labels. The service checks the revision when the upload starts and again when it completes.
   */
  const replace = Effect.fn("FlashDrive.uploads.replace")(function* (input: ReplaceFileInput) {
    const operation = "uploads.replace";
    const { base } = input;
    if (base.filename === null || base.sourceFormat === "text") {
      return yield* new FlashDriveInvalidInputError({
        operation,
        field: "base",
        rule: "is a text record, not an uploaded file",
      });
    }
    yield* guardPaths(operation, [base.externalId, base.filename]);
    return yield* run({
      operation,
      creates: false,
      driveId: input.driveId,
      bytes: input.bytes,
      file: {
        document_id: base.id,
        expected_revision: base.latestRevision,
        external_id: base.externalId,
        filename: base.filename,
        format: base.sourceFormat ?? "file",
        folder_id: base.folderId,
        metadata: Object.fromEntries(
          Object.entries(base.metadata).filter(([name]) => !isServiceLabel(name)),
        ),
      },
      options: input,
    });
  });

  /** Reads a processing operation. `searchable` is its success status, for every file format. */
  const operation = Effect.fn("FlashDrive.uploads.operation")(function* (input: {
    readonly workspaceId: string;
    readonly operationId: string;
    readonly driveId?: string | undefined;
  }) {
    const name = "uploads.operation";
    const workspaceId = yield* pathId(name, "workspaceId", input.workspaceId);
    const operationId = yield* pathId(name, "operationId", input.operationId);
    const answer = yield* transport.call({
      operation: name,
      method: "GET",
      path: `/workspaces/${workspaceId}/operations/${operationId}`,
      query: { drive_id: input.driveId },
    });
    return yield* decodeOperation(name)(answer);
  });

  /** Reads a drive's shared upload capacity, for example after a rate limit. */
  const capacity = Effect.fn("FlashDrive.uploads.capacity")(function* (input: {
    readonly driveId: string;
  }) {
    const name = "uploads.capacity";
    const driveId = yield* pathId(name, "driveId", input.driveId);
    const answer = yield* transport.call({
      operation: name,
      method: "GET",
      path: `/drives/${driveId}/ingestion-metrics`,
    });
    return yield* decodeMetrics(name)(answer);
  });

  return { create, replace, resume, get, operation, capacity };
});
