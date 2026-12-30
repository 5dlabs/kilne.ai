import * as Effect from "effect/Effect";

import type { PageInput, ResourceContext } from "./resources.ts";
import {
  FlashDriveEnsuredFolders,
  FlashDriveFolder,
  FlashDriveFolderDeletion,
  FlashDriveFolderPage,
  FlashDriveFolderSummary,
} from "./schemas.ts";
import { answerDecoder, pathId } from "./transport.ts";

const decodeFolder = answerDecoder(FlashDriveFolder);
const decodeFolderPage = answerDecoder(FlashDriveFolderPage);
const decodeEnsured = answerDecoder(FlashDriveEnsuredFolders);
const decodeSummary = answerDecoder(FlashDriveFolderSummary);
const decodeDeletion = answerDecoder(FlashDriveFolderDeletion);

interface FolderTarget {
  readonly driveId: string;
  readonly folderId: string;
}

const folderPath = Effect.fnUntraced(function* (operation: string, target: FolderTarget) {
  const driveId = yield* pathId(operation, "driveId", target.driveId);
  const folderId = yield* pathId(operation, "folderId", target.folderId);
  return `/drives/${driveId}/folders/${folderId}`;
});

export const makeFolders = ({ transport, guardPaths, idempotencyKey }: ResourceContext) => {
  /** Lists the folders directly inside one folder, or at the top of the drive. */
  const list = Effect.fn("FlashDrive.folders.list")(function* (
    input: { readonly driveId: string; readonly parentFolderId?: string | undefined } & PageInput,
  ) {
    const operation = "folders.list";
    const driveId = yield* pathId(operation, "driveId", input.driveId);
    const answer = yield* transport.call({
      operation,
      method: "GET",
      path: `/drives/${driveId}/folders`,
      query: { parent_folder_id: input.parentFolderId, limit: input.limit, cursor: input.cursor },
    });
    return yield* decodeFolderPage(operation)(answer);
  });

  const get = Effect.fn("FlashDrive.folders.get")(function* (input: FolderTarget) {
    const operation = "folders.get";
    const path = yield* folderPath(operation, input);
    const answer = yield* transport.call({ operation, method: "GET", path });
    const folder = yield* decodeFolder(operation)(answer);
    return { ...folder, etag: answer.headers["etag"] ?? folder.etag };
  });

  const create = Effect.fn("FlashDrive.folders.create")(function* (input: {
    readonly driveId: string;
    readonly name: string;
    readonly parentFolderId?: string | null | undefined;
    readonly idempotencyKey?: string | undefined;
  }) {
    const operation = "folders.create";
    const driveId = yield* pathId(operation, "driveId", input.driveId);
    yield* guardPaths(operation, [input.name]);
    const answer = yield* transport.call({
      operation,
      method: "POST",
      path: `/drives/${driveId}/folders`,
      idempotencyKey: yield* idempotencyKey(input.idempotencyKey),
      json: { name: input.name, parent_folder_id: input.parentFolderId },
    });
    const folder = yield* decodeFolder(operation)(answer);
    return { ...folder, etag: answer.headers["etag"] ?? folder.etag };
  });

  /** Creates missing folders along up to 500 paths and reuses the rest. */
  const ensure = Effect.fn("FlashDrive.folders.ensure")(function* (input: {
    readonly driveId: string;
    readonly paths: ReadonlyArray<string>;
    readonly idempotencyKey?: string | undefined;
  }) {
    const operation = "folders.ensure";
    const driveId = yield* pathId(operation, "driveId", input.driveId);
    yield* guardPaths(operation, input.paths);
    const answer = yield* transport.call({
      operation,
      method: "POST",
      path: `/drives/${driveId}/folders/ensure`,
      idempotencyKey: yield* idempotencyKey(input.idempotencyKey),
      json: { paths: input.paths },
    });
    return (yield* decodeEnsured(operation)(answer)).folders;
  });

  /**
   * Renames or moves a folder with everything in it. The docs give this route no idempotency key,
   * so a lost answer is an unknown outcome.
   */
  const relocate = Effect.fn("FlashDrive.folders.relocate")(function* (
    input: FolderTarget & {
      readonly etag: string;
      readonly name?: string | undefined;
      /** Null moves the folder to the top of the drive; omit it to stay under the same parent. */
      readonly parentFolderId?: string | null | undefined;
    },
  ) {
    const operation = "folders.relocate";
    const path = yield* folderPath(operation, input);
    yield* guardPaths(operation, [input.name]);
    const answer = yield* transport.call({
      operation,
      method: "PATCH",
      path,
      ifMatch: input.etag,
      json: { name: input.name, parent_folder_id: input.parentFolderId },
    });
    const folder = yield* decodeFolder(operation)(answer);
    return { ...folder, etag: answer.headers["etag"] ?? folder.etag };
  });

  const summary = Effect.fn("FlashDrive.folders.summary")(function* (input: FolderTarget) {
    const operation = "folders.summary";
    const path = yield* folderPath(operation, input);
    const answer = yield* transport.call({ operation, method: "GET", path: `${path}/summary` });
    return yield* decodeSummary(operation)(answer);
  });

  const removeEmpty = Effect.fn("FlashDrive.folders.removeEmpty")(function* (
    input: FolderTarget & {
      readonly etag: string;
      readonly idempotencyKey?: string | undefined;
    },
  ) {
    const operation = "folders.removeEmpty";
    const path = yield* folderPath(operation, input);
    yield* transport.call({
      operation,
      method: "DELETE",
      path,
      idempotencyKey: yield* idempotencyKey(input.idempotencyKey),
      ifMatch: input.etag,
    });
  });

  /**
   * Starts deleting a folder with everything in it. The folders disappear at once; call
   * `continueRemoval` with the returned `operationId` until its state is `finished`.
   */
  const removeTree = Effect.fn("FlashDrive.folders.removeTree")(function* (
    input: FolderTarget & {
      readonly etag: string;
      readonly idempotencyKey?: string | undefined;
    },
  ) {
    const operation = "folders.removeTree";
    const path = yield* folderPath(operation, input);
    const answer = yield* transport.call({
      operation,
      method: "DELETE",
      path,
      query: { recursive: true },
      idempotencyKey: yield* idempotencyKey(input.idempotencyKey),
      ifMatch: input.etag,
    });
    return yield* decodeDeletion(operation)(answer);
  });

  /** Deletes the next batch of up to 200 files. Each batch needs a new key. */
  const continueRemoval = Effect.fn("FlashDrive.folders.continueRemoval")(function* (input: {
    readonly driveId: string;
    readonly operationId: string;
    readonly idempotencyKey?: string | undefined;
  }) {
    const operation = "folders.continueRemoval";
    const driveId = yield* pathId(operation, "driveId", input.driveId);
    const operationId = yield* pathId(operation, "operationId", input.operationId);
    const answer = yield* transport.call({
      operation,
      method: "POST",
      path: `/drives/${driveId}/folder-deletions/${operationId}/step`,
      idempotencyKey: yield* idempotencyKey(input.idempotencyKey),
      json: {},
    });
    return yield* decodeDeletion(operation)(answer);
  });

  return {
    list,
    get,
    create,
    ensure,
    relocate,
    summary,
    removeEmpty,
    removeTree,
    continueRemoval,
  };
};
