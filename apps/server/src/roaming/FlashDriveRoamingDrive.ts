import type {
  FlashDriveCallError,
  FlashDriveClient,
  FlashDriveDocument,
  FlashDriveUploadError,
} from "@t3tools/flashdrive";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import {
  type DriveObject,
  type DriveRef,
  RoamingDrive,
  RoamingDriveError,
} from "./RoamingDrive.ts";
import { sha256 } from "./workspaceCapture.ts";

type Reason = RoamingDriveError["reason"];

/**
 * What each client error proves, for a read and for a write. A write says `outcome-unknown` unless
 * the client promises that the service refused it or that no file changed.
 */
const REASONS: Record<FlashDriveUploadError["_tag"], readonly [read: Reason, write: Reason]> = {
  FlashDriveInvalidInputError: ["refused", "refused"],
  FlashDrivePathRefusedError: ["refused", "refused"],
  FlashDriveAuthenticationError: ["refused", "refused"],
  FlashDrivePermissionError: ["refused", "refused"],
  FlashDriveQuotaError: ["refused", "refused"],
  FlashDriveRejectedError: ["refused", "refused"],
  FlashDriveCredentialError: ["refused", "refused"],
  FlashDriveNotFoundError: ["missing", "missing"],
  FlashDriveStaleVersionError: ["stale", "stale"],
  FlashDriveAlreadyExistsError: ["refused", "already-exists"],
  FlashDriveRateLimitedError: ["unavailable", "unavailable"],
  FlashDriveCursorResetError: ["unavailable", "outcome-unknown"],
  FlashDriveUnavailableError: ["unavailable", "outcome-unknown"],
  FlashDriveResponseError: ["unavailable", "outcome-unknown"],
  FlashDriveOutcomeUnknownError: ["unavailable", "outcome-unknown"],
  FlashDriveUploadInterruptedError: ["unavailable", "unavailable"],
  FlashDriveUploadPendingError: ["unavailable", "outcome-unknown"],
  FlashDriveUploadFailedError: ["unavailable", "outcome-unknown"],
};

const readFailure = (key: string) => (cause: FlashDriveCallError) =>
  new RoamingDriveError({ reason: REASONS[cause._tag][0], key, cause });
const writeFailure = (key: string) => (cause: FlashDriveUploadError) =>
  new RoamingDriveError({ reason: REASONS[cause._tag][1], key, cause });

const STALE_GUARD_RETRIES = 2;

/**
 * Roaming on one FlashDrive drive, through Kiln's own client rather than FlashDrive's official SDK.
 * `content_revision` names the bytes. `latest_revision` also moves for other changes, so it only
 * guards a write, and only after the bytes were found unchanged.
 */
export const makeFlashDriveRoamingDrive = (
  client: FlashDriveClient.FlashDriveClient["Service"],
  driveId: string,
) => {
  const describe = Effect.fnUntraced(function* (document: FlashDriveDocument) {
    const { id, externalId: key, contentRevision, sourceBytes, createdAt } = document;
    // Counts can arrive as decimal strings.
    const size = Number(sourceBytes ?? Number.NaN);
    if (contentRevision === null || !Number.isSafeInteger(size)) {
      return yield* new RoamingDriveError({
        reason: "unavailable",
        key,
        cause: new Error("FlashDrive did not say which bytes this file holds."),
      });
    }
    return {
      id,
      key,
      revision: contentRevision,
      size,
      createdAt: Option.match(DateTime.make(createdAt ?? ""), {
        onNone: () => Number.POSITIVE_INFINITY,
        onSome: DateTime.toEpochMillis,
      }),
    } satisfies DriveObject;
  });

  const get = (ref: DriveRef) =>
    client.files.get({ driveId, documentId: ref.id }).pipe(Effect.mapError(readFailure(ref.key)));

  const stat = Effect.fn("FlashDriveRoamingDrive.stat")((object: DriveRef) =>
    get(object).pipe(Effect.flatMap(describe)),
  );

  /**
   * Keys come from file details: a listing row's `path` may follow a later rename. Only the plain
   * listing says whether it is complete, so it decides which files must be accounted for.
   */
  const listing = Effect.fnUntraced(function* (prefix: string) {
    const { files, complete } = yield* client.files
      .listAll({ driveId })
      .pipe(Effect.mapError(readFailure(prefix)));
    const details = yield* client.files
      .listAllDocuments({ driveId })
      .pipe(Effect.mapError(readFailure(prefix)));
    const known = new Set(details.map((document) => document.id));
    const unseen = yield* Effect.forEach(
      files.filter((file) => !known.has(file.documentId)),
      (file) =>
        get({ id: file.documentId, key: prefix }).pipe(
          Effect.map((document) => [document]),
          // Deleted between the two listings.
          Effect.catchTags({
            RoamingDriveError: (error) =>
              error.reason === "missing" ? Effect.succeed([]) : Effect.fail(error),
          }),
        ),
    );
    const matching = [...details, ...unseen.flat()].filter((document) =>
      document.externalId.startsWith(prefix),
    );
    return { matching, complete };
  });

  const list = Effect.fn("FlashDriveRoamingDrive.list")(function* (prefix: string) {
    const { matching, complete } = yield* listing(prefix);
    if (!complete) return yield* new RoamingDriveError({ reason: "not-listed", key: prefix });
    return yield* Effect.forEach(matching, describe);
  });

  const find = Effect.fn("FlashDriveRoamingDrive.find")(function* (key: string) {
    const { matching, complete } = yield* listing(key);
    const found = matching.find((document) => document.externalId === key);
    if (found !== undefined) return yield* describe(found);
    if (!complete) return yield* new RoamingDriveError({ reason: "not-listed", key });
    return null;
  });

  const read = Effect.fn("FlashDriveRoamingDrive.read")((object: DriveObject) =>
    client.files.readBytes({ driveId, documentId: object.id, revision: object.revision }).pipe(
      Effect.map((answer) => answer.bytes),
      Effect.mapError(readFailure(object.key)),
    ),
  );

  /** Asks what became of an upload whose completion lost its answer. */
  const settle = <A>(upload: Effect.Effect<A, FlashDriveUploadError>) =>
    upload.pipe(
      Effect.catchTags({
        FlashDriveOutcomeUnknownError: (lost) =>
          lost.uploadId === undefined
            ? Effect.fail(lost)
            : client.uploads
                .resume({ driveId, uploadId: lost.uploadId })
                .pipe(Effect.mapError(() => lost)),
      }),
    );

  const create = Effect.fn("FlashDriveRoamingDrive.create")(function* (
    key: string,
    bytes: Uint8Array,
  ) {
    const upload = (idempotencyKey: string | undefined) =>
      client.uploads
        .create({
          driveId,
          externalId: key,
          // Must be unique and hold no slash: a move refuses a name its folder already has.
          filename: encodeURIComponent(key),
          format: "file",
          bytes,
          idempotencyKey,
        })
        .pipe(settle);
    const confirm = (documentId: string) =>
      client.files.get({ driveId, documentId }).pipe(
        Effect.catchTags({ FlashDriveNotFoundError: () => Effect.succeed(null) }),
        Effect.mapError(
          (cause) =>
            new RoamingDriveError({ reason: "outcome-unknown", key, id: documentId, cause }),
        ),
      );
    // Repeating this create within a day answers with the first one's file ID, which no listing
    // has to show. A replayed failure, or a file deleted since, needs a new key.
    const repeatable = sha256(Buffer.from(`${driveId}\0${key}\0${sha256(bytes)}`));
    let uploaded = yield* upload(repeatable).pipe(
      Effect.catchTags({ FlashDriveUploadFailedError: () => upload(undefined) }),
      Effect.mapError(writeFailure(key)),
    );
    let document = yield* confirm(uploaded.documentId);
    if (document === null) {
      uploaded = yield* upload(undefined).pipe(Effect.mapError(writeFailure(key)));
      document = yield* confirm(uploaded.documentId);
    }
    if (document === null) {
      return yield* new RoamingDriveError({ reason: "outcome-unknown", key });
    }
    const object = yield* describe(document);
    if (object.revision !== uploaded.committedRevision) {
      // A replayed answer for a file that has other bytes by now.
      return yield* new RoamingDriveError({ reason: "already-exists", key, id: object.id });
    }
    return object;
  });

  /** Runs a guarded write while the file still holds the bytes that `object` names. */
  const guarded = <A>(
    object: DriveObject,
    write: (document: FlashDriveDocument) => Effect.Effect<A, FlashDriveUploadError>,
  ) =>
    get(object).pipe(
      Effect.filterOrFail(
        (document) =>
          document.id === object.id &&
          document.externalId === object.key &&
          document.contentRevision === object.revision,
        () => new RoamingDriveError({ reason: "stale", key: object.key }),
      ),
      Effect.flatMap((document) => write(document).pipe(Effect.mapError(writeFailure(object.key)))),
      // The service refused, but perhaps only because it indexed the file. Compare the bytes again.
      Effect.retry({
        times: STALE_GUARD_RETRIES,
        while: (error) => error.reason === "stale" && error.cause !== undefined,
      }),
      Effect.asVoid,
    );

  const replace = Effect.fn("FlashDriveRoamingDrive.replace")(
    (object: DriveObject, bytes: Uint8Array) =>
      guarded(object, (base) => client.uploads.replace({ driveId, base, bytes }).pipe(settle)),
  );
  const remove = Effect.fn("FlashDriveRoamingDrive.remove")((object: DriveObject) =>
    guarded(object, (document) =>
      client.files.remove({
        driveId,
        documentId: document.id,
        expectedRevision: document.latestRevision,
      }),
    ),
  );

  return RoamingDrive.of({ list, find, stat, read, create, replace, remove });
};
