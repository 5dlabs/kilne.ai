import * as Effect from "effect/Effect";
import { HttpBody } from "effect/http";

import { FlashDriveInvalidInputError, FlashDriveResponseError } from "./errors.ts";
import { collectPages, type PageInput, type ResourceContext } from "./resources.ts";
import {
  FlashDriveChangePage,
  FlashDriveDocument,
  FlashDriveDocumentPage,
  FlashDriveEditReceipt,
  FlashDriveFileLink,
  FlashDriveFilePage,
  type FlashDriveMetadata,
  FlashDriveMutationReceipt,
  FlashDriveText,
} from "./schemas.ts";
import { answerDecoder, pathId, revisionTag } from "./transport.ts";

const MAX_BYTE_WRITE = 64 * 1024 * 1024;
const MAX_BATCH_DELETE = 1_000;
const MAX_BATCH_DELETE_BODY = 262_144;
const MAX_EDITS = 100;

const decodeFilePage = answerDecoder(FlashDriveFilePage);
const decodeDocument = answerDecoder(FlashDriveDocument);
const decodeDocumentPage = answerDecoder(FlashDriveDocumentPage);
const decodeText = answerDecoder(FlashDriveText);
const decodeLink = answerDecoder(FlashDriveFileLink);
const decodeEdit = answerDecoder(FlashDriveEditReceipt);
const decodeMutation = answerDecoder(FlashDriveMutationReceipt);
const decodeChanges = answerDecoder(FlashDriveChangePage);

export interface FileTarget {
  readonly driveId: string;
  readonly documentId: string;
}

export interface FileSelection {
  readonly driveId: string;
  /** Glob: `*` stays within a folder and `**` crosses folders. */
  readonly pattern?: string | undefined;
  /** A folder ID, or `root` for files outside folders. */
  readonly folderId?: string | undefined;
}

export interface ByteRange {
  readonly offset: number;
  readonly length: number;
}

const isCount = (value: number): boolean => Number.isSafeInteger(value) && value >= 0;

const filePath = Effect.fnUntraced(function* (operation: string, target: FileTarget) {
  const driveId = yield* pathId(operation, "driveId", target.driveId);
  const documentId = yield* pathId(operation, "documentId", target.documentId);
  return `/drives/${driveId}/documents/${documentId}`;
});

export const makeFiles = ({ transport, guardPaths, idempotencyKey }: ResourceContext) => {
  const list = Effect.fn("FlashDrive.files.list")(function* (input: FileSelection & PageInput) {
    const operation = "files.list";
    const driveId = yield* pathId(operation, "driveId", input.driveId);
    const answer = yield* transport.call({
      operation,
      method: "GET",
      path: `/drives/${driveId}/files`,
      query: {
        pattern: input.pattern,
        folder_id: input.folderId,
        limit: input.limit,
        cursor: input.cursor,
      },
    });
    return yield* decodeFilePage(operation)(answer);
  });

  /** Follows every page. When `complete` is false, a missing file is not evidence of deletion. */
  const listAll = Effect.fn("FlashDrive.files.listAll")(function* (input: FileSelection) {
    const { data, last } = yield* collectPages("files.listAll", (cursor) =>
      list({ ...input, limit: 100, cursor }),
    );
    return { files: data, complete: last.complete };
  });

  const listDocuments = Effect.fn("FlashDrive.files.listDocuments")(function* (
    input: { readonly driveId: string; readonly folderId?: string | undefined } & PageInput,
  ) {
    const operation = "files.listDocuments";
    const driveId = yield* pathId(operation, "driveId", input.driveId);
    const answer = yield* transport.call({
      operation,
      method: "GET",
      path: `/drives/${driveId}/documents`,
      query: { folder_id: input.folderId, limit: input.limit, cursor: input.cursor },
    });
    return yield* decodeDocumentPage(operation)(answer);
  });

  /**
   * Follows every page of full file details, creation time included. Unlike `listAll`, the docs give
   * this route no `complete` flag, so it cannot tell a listing that is still catching up.
   */
  const listAllDocuments = Effect.fn("FlashDrive.files.listAllDocuments")(function* (input: {
    readonly driveId: string;
    readonly folderId?: string | undefined;
  }) {
    const { data } = yield* collectPages("files.listAllDocuments", (cursor) =>
      listDocuments({ ...input, limit: 100, cursor }),
    );
    return data;
  });

  const get = Effect.fn("FlashDrive.files.get")(function* (input: FileTarget) {
    const operation = "files.get";
    const path = yield* filePath(operation, input);
    const answer = yield* transport.call({ operation, method: "GET", path });
    return yield* decodeDocument(operation)(answer);
  });

  /**
   * Reads original bytes: the whole file, or one range. `revision` takes any revision from the
   * file's `contentRevision` to its `latestRevision`; other bytes fail as stale. The docs don't say
   * which of the two `etag` names. An empty file has no readable range, so read it whole.
   */
  const readBytes = Effect.fn("FlashDrive.files.readBytes")(function* (
    input: FileTarget & {
      readonly range?: ByteRange | undefined;
      readonly revision?: string | undefined;
    },
  ) {
    const operation = "files.readBytes";
    const { range } = input;
    const path = yield* filePath(operation, input);
    if (range !== undefined && (!isCount(range.offset) || !isCount(range.length - 1))) {
      return yield* new FlashDriveInvalidInputError({
        operation,
        field: "range",
        rule: "needs a whole offset from 0 and a whole length from 1",
      });
    }
    const answer = yield* transport.call({
      operation,
      method: "GET",
      path: `${path}/source`,
      headers:
        range === undefined
          ? undefined
          : { range: `bytes=${range.offset}-${range.offset + range.length - 1}` },
      ifMatch: input.revision === undefined ? undefined : revisionTag(input.revision),
      transfersBytes: true,
    });
    const etag = answer.headers["etag"] ?? null;
    if (range === undefined) {
      if (answer.status === 200) {
        return { bytes: answer.body, totalBytes: answer.body.length, etag };
      }
    } else if (answer.status === 206) {
      const served = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(answer.headers["content-range"] ?? "");
      const start = Number(served?.[1]);
      const end = Number(served?.[2]);
      if (start === range.offset && end - start + 1 === answer.body.length) {
        return { bytes: answer.body, totalBytes: Number(served?.[3]), etag };
      }
    }
    return yield* new FlashDriveResponseError({
      operation,
      status: answer.status,
      problem: "bytes other than the ones requested",
    });
  });

  /** Size and entity tag of the original, without its bytes. */
  const headBytes = Effect.fn("FlashDrive.files.headBytes")(function* (input: FileTarget) {
    const operation = "files.headBytes";
    const path = yield* filePath(operation, input);
    const answer = yield* transport.call({ operation, method: "HEAD", path: `${path}/source` });
    const size = answer.headers["content-length"];
    return {
      sizeBytes: size === undefined ? null : Number(size),
      etag: answer.headers["etag"] ?? null,
    };
  });

  /**
   * Reads a file's details, then its bytes as of that revision. The pair always belongs together:
   * a change in between fails as stale. Pass `document` to `uploads.replace` to write it back.
   */
  const snapshot = Effect.fn("FlashDrive.files.snapshot")(function* (input: FileTarget) {
    const document = yield* get(input);
    const { bytes } = yield* readBytes({ ...input, revision: document.latestRevision });
    return { document, bytes };
  });

  const readText = Effect.fn("FlashDrive.files.readText")(function* (
    input: FileTarget & {
      readonly revision?: string | undefined;
      readonly select?:
        | { readonly startLine?: number | undefined; readonly lineCount?: number | undefined }
        | { readonly offset: number; readonly length?: number | undefined }
        | undefined;
    },
  ) {
    const operation = "files.readText";
    const path = yield* filePath(operation, input);
    const { select } = input;
    const answer = yield* transport.call({
      operation,
      method: "GET",
      path: `${path}/text`,
      query: {
        revision: input.revision,
        ...(select !== undefined && "offset" in select
          ? { offset: select.offset, length: select.length }
          : { start_line: select?.startLine, line_count: select?.lineCount }),
      },
    });
    return yield* decodeText(operation)(answer);
  });

  /** Makes a short-lived URL that needs no credential. Treat it like a password. */
  const createLink = Effect.fn("FlashDrive.files.createLink")(function* (
    input: FileTarget & {
      readonly ttlSeconds?: number | undefined;
      readonly disposition?: "inline" | "attachment" | undefined;
    },
  ) {
    const operation = "files.createLink";
    const path = yield* filePath(operation, input);
    const answer = yield* transport.call({
      operation,
      method: "POST",
      path: `${path}/source/link`,
      json: { ttl_seconds: input.ttlSeconds, disposition: input.disposition },
    });
    return yield* decodeLink(operation)(answer);
  });

  /** Replaces exact pieces of text, all or none. Each `old` must occur once in the file. */
  const editText = Effect.fn("FlashDrive.files.editText")(function* (
    input: FileTarget & {
      readonly expectedRevision: string;
      readonly edits: ReadonlyArray<{ readonly old: string; readonly new: string }>;
      readonly idempotencyKey?: string | undefined;
    },
  ) {
    const operation = "files.editText";
    const path = yield* filePath(operation, input);
    if (
      input.edits.length < 1 ||
      input.edits.length > MAX_EDITS ||
      input.edits.some((edit) => edit.old === "")
    ) {
      return yield* new FlashDriveInvalidInputError({
        operation,
        field: "edits",
        rule: "needs 1 to 100 entries, each replacing text that is not empty",
      });
    }
    const answer = yield* transport.call({
      operation,
      method: "POST",
      path: `${path}/edits`,
      idempotencyKey: yield* idempotencyKey(input.idempotencyKey),
      json: { expected_revision: input.expectedRevision, edits: input.edits },
    });
    return yield* decodeEdit(operation)(answer);
  });

  /** Writes at most 64 MiB into the original at an offset, or at its end. */
  const writeBytes = Effect.fn("FlashDrive.files.writeBytes")(function* (
    input: FileTarget & {
      readonly expectedRevision: string;
      readonly bytes: Uint8Array;
      readonly at: "end" | { readonly offset: number };
      /** Cuts the file to this size first. */
      readonly truncate?: number | undefined;
      readonly idempotencyKey?: string | undefined;
    },
  ) {
    const operation = "files.writeBytes";
    const path = yield* filePath(operation, input);
    if (input.bytes.length > MAX_BYTE_WRITE) {
      return yield* new FlashDriveInvalidInputError({
        operation,
        field: "bytes",
        rule: "holds more than 64 MiB; split the write",
      });
    }
    const offset = input.at === "end" ? undefined : input.at.offset;
    if (!isCount(offset ?? 0) || !isCount(input.truncate ?? 0)) {
      return yield* new FlashDriveInvalidInputError({
        operation,
        field: "at",
        rule: "and truncate need whole byte counts from 0",
      });
    }
    const answer = yield* transport.call({
      operation,
      method: "PATCH",
      path: `${path}/source`,
      query: {
        offset,
        append: input.at === "end" ? true : undefined,
        truncate: input.truncate,
      },
      bytes: input.bytes,
      idempotencyKey: yield* idempotencyKey(input.idempotencyKey),
      ifMatch: revisionTag(input.expectedRevision),
      transfersBytes: true,
    });
    return yield* decodeEdit(operation)(answer);
  });

  /**
   * Moves or renames a file. The docs give this route no idempotency key, so a lost answer is
   * reported as an unknown outcome and never repeated. The external ID does not change.
   */
  const relocate = Effect.fn("FlashDrive.files.relocate")(function* (
    input: FileTarget & {
      readonly expectedRevision: string;
      /** Null moves the file to the top of the drive; omit it to stay in the same folder. */
      readonly folderId?: string | null | undefined;
      readonly filename?: string | undefined;
    },
  ) {
    const operation = "files.relocate";
    const path = yield* filePath(operation, input);
    yield* guardPaths(operation, [input.filename]);
    const answer = yield* transport.call({
      operation,
      method: "PATCH",
      path,
      ifMatch: revisionTag(input.expectedRevision),
      json: { folder_id: input.folderId, filename: input.filename },
    });
    return yield* decodeMutation(operation)(answer);
  });

  /** Moves a file to the trash. The service keeps it for one hour. */
  const remove = Effect.fn("FlashDrive.files.remove")(function* (
    input: FileTarget & {
      readonly expectedRevision: string;
      readonly idempotencyKey?: string | undefined;
    },
  ) {
    const operation = "files.remove";
    const path = yield* filePath(operation, input);
    const answer = yield* transport.call({
      operation,
      method: "DELETE",
      path,
      idempotencyKey: yield* idempotencyKey(input.idempotencyKey),
      ifMatch: revisionTag(input.expectedRevision),
    });
    return yield* decodeMutation(operation)(answer);
  });

  /** Moves up to 1,000 files to the trash together, or none if any entry is stale or missing. */
  const removeMany = Effect.fn("FlashDrive.files.removeMany")(function* (input: {
    readonly driveId: string;
    readonly documents: ReadonlyArray<{
      readonly documentId: string;
      readonly expectedRevision: string;
    }>;
    readonly idempotencyKey?: string | undefined;
  }) {
    const operation = "files.removeMany";
    const driveId = yield* pathId(operation, "driveId", input.driveId);
    const json = {
      documents: input.documents.map((entry) => ({
        id: entry.documentId,
        expected_revision: entry.expectedRevision,
      })),
    };
    if (
      json.documents.length < 1 ||
      json.documents.length > MAX_BATCH_DELETE ||
      HttpBody.jsonUnsafe(json).contentLength > MAX_BATCH_DELETE_BODY
    ) {
      return yield* new FlashDriveInvalidInputError({
        operation,
        field: "documents",
        rule: "needs 1 to 1,000 entries within 262,144 bytes",
      });
    }
    const answer = yield* transport.call({
      operation,
      method: "POST",
      path: `/drives/${driveId}/documents/delete`,
      idempotencyKey: yield* idempotencyKey(input.idempotencyKey),
      json,
    });
    return yield* decodeMutation(operation)(answer);
  });

  /**
   * Reads the version 2 change feed. Without a cursor it returns no changes and the current
   * position: take that first, then list the drive, then follow. Rows can repeat, so apply them by
   * revision, and save the returned cursor even when there are no changes.
   */
  const changes = Effect.fn("FlashDrive.files.changes")(function* (input: {
    readonly driveId: string;
    readonly cursor?: string | undefined;
    readonly limit?: number | undefined;
  }) {
    const operation = "files.changes";
    const driveId = yield* pathId(operation, "driveId", input.driveId);
    const answer = yield* transport.call({
      operation,
      method: "GET",
      path: `/drives/${driveId}/changes`,
      query: { version: 2, cursor: input.cursor, limit: input.limit },
      followsChanges: true,
    });
    return yield* decodeChanges(operation)(answer);
  });

  /** Adds text that has no original file. Read it with `readText`; it has no source bytes. */
  const createText = Effect.fn("FlashDrive.files.createText")(function* (input: {
    readonly driveId: string;
    readonly externalId: string;
    readonly text: string;
    readonly metadata?: FlashDriveMetadata | undefined;
    readonly folderId?: string | null | undefined;
    readonly idempotencyKey?: string | undefined;
  }) {
    const operation = "files.createText";
    const driveId = yield* pathId(operation, "driveId", input.driveId);
    yield* guardPaths(operation, [input.externalId]);
    const answer = yield* transport.call({
      operation,
      method: "POST",
      path: `/drives/${driveId}/documents`,
      idempotencyKey: yield* idempotencyKey(input.idempotencyKey),
      json: {
        documents: [
          {
            external_id: input.externalId,
            text: input.text,
            metadata: input.metadata,
            folder_id: input.folderId,
          },
        ],
      },
      creates: true,
    });
    return yield* decodeMutation(operation)(answer);
  });

  /**
   * Replaces a text record. The service drops labels and the folder when they are left out, so both
   * are required. On an uploaded file this would discard the original: use `uploads.replace` there.
   */
  const replaceText = Effect.fn("FlashDrive.files.replaceText")(function* (
    input: FileTarget & {
      readonly expectedRevision: string;
      readonly text: string;
      readonly metadata: FlashDriveMetadata;
      readonly folderId: string | null;
      readonly idempotencyKey?: string | undefined;
    },
  ) {
    const operation = "files.replaceText";
    const path = yield* filePath(operation, input);
    const answer = yield* transport.call({
      operation,
      method: "PUT",
      path,
      idempotencyKey: yield* idempotencyKey(input.idempotencyKey),
      ifMatch: revisionTag(input.expectedRevision),
      json: { text: input.text, metadata: input.metadata, folder_id: input.folderId },
    });
    return yield* decodeMutation(operation)(answer);
  });

  return {
    list,
    listAll,
    listDocuments,
    listAllDocuments,
    get,
    readBytes,
    headBytes,
    snapshot,
    readText,
    createLink,
    editText,
    writeBytes,
    relocate,
    remove,
    removeMany,
    changes,
    createText,
    replaceText,
  };
};
