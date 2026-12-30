import * as Effect from "effect/Effect";

import type { PageInput, ResourceContext } from "./resources.ts";
import {
  FlashDriveDefaultDrive,
  FlashDriveDrive,
  FlashDriveDrivePage,
  FlashDriveDriveUsage,
} from "./schemas.ts";
import { answerDecoder, pathId } from "./transport.ts";

const decodeDrive = answerDecoder(FlashDriveDrive);
const decodeDrivePage = answerDecoder(FlashDriveDrivePage);
const decodeUsage = answerDecoder(FlashDriveDriveUsage);
const decodeDefault = answerDecoder(FlashDriveDefaultDrive);

export const makeDrives = ({ transport, idempotencyKey }: ResourceContext) => {
  const list = Effect.fn("FlashDrive.drives.list")(function* (
    input: { readonly workspaceId: string } & PageInput,
  ) {
    const operation = "drives.list";
    const workspaceId = yield* pathId(operation, "workspaceId", input.workspaceId);
    const answer = yield* transport.call({
      operation,
      method: "GET",
      path: `/workspaces/${workspaceId}/drives`,
      query: { limit: input.limit, cursor: input.cursor },
    });
    return yield* decodeDrivePage(operation)(answer);
  });

  /** A new drive starts as `creating`. Read it until its status is `ready` before you upload. */
  const create = Effect.fn("FlashDrive.drives.create")(function* (input: {
    readonly workspaceId: string;
    readonly name: string;
    readonly idempotencyKey?: string | undefined;
  }) {
    const operation = "drives.create";
    const workspaceId = yield* pathId(operation, "workspaceId", input.workspaceId);
    const answer = yield* transport.call({
      operation,
      method: "POST",
      path: `/workspaces/${workspaceId}/drives`,
      idempotencyKey: yield* idempotencyKey(input.idempotencyKey),
      json: { name: input.name },
    });
    const drive = yield* decodeDrive(operation)(answer);
    return { ...drive, etag: answer.headers["etag"] ?? drive.etag };
  });

  const get = Effect.fn("FlashDrive.drives.get")(function* (input: { readonly driveId: string }) {
    const operation = "drives.get";
    const driveId = yield* pathId(operation, "driveId", input.driveId);
    const answer = yield* transport.call({ operation, method: "GET", path: `/drives/${driveId}` });
    const drive = yield* decodeDrive(operation)(answer);
    return { ...drive, etag: answer.headers["etag"] ?? drive.etag };
  });

  /** The docs give this route no idempotency key, so a lost answer is an unknown outcome. */
  const rename = Effect.fn("FlashDrive.drives.rename")(function* (input: {
    readonly driveId: string;
    readonly etag: string;
    readonly name: string;
  }) {
    const operation = "drives.rename";
    const driveId = yield* pathId(operation, "driveId", input.driveId);
    const answer = yield* transport.call({
      operation,
      method: "PATCH",
      path: `/drives/${driveId}`,
      ifMatch: input.etag,
      json: { name: input.name },
    });
    const drive = yield* decodeDrive(operation)(answer);
    return { ...drive, etag: answer.headers["etag"] ?? drive.etag };
  });

  /** Deletes a drive only while it is empty. Deleting contents with it needs a signed-in person. */
  const removeEmpty = Effect.fn("FlashDrive.drives.removeEmpty")(function* (input: {
    readonly driveId: string;
    readonly etag: string;
    readonly idempotencyKey?: string | undefined;
  }) {
    const operation = "drives.removeEmpty";
    const driveId = yield* pathId(operation, "driveId", input.driveId);
    yield* transport.call({
      operation,
      method: "DELETE",
      path: `/drives/${driveId}`,
      idempotencyKey: yield* idempotencyKey(input.idempotencyKey),
      ifMatch: input.etag,
    });
  });

  const usage = Effect.fn("FlashDrive.drives.usage")(function* (input: {
    readonly driveId: string;
  }) {
    const operation = "drives.usage";
    const driveId = yield* pathId(operation, "driveId", input.driveId);
    const answer = yield* transport.call({
      operation,
      method: "GET",
      path: `/drives/${driveId}/usage`,
    });
    return yield* decodeUsage(operation)(answer);
  });

  const getDefault = Effect.fn("FlashDrive.drives.getDefault")(function* (input: {
    readonly workspaceId: string;
  }) {
    const operation = "drives.getDefault";
    const workspaceId = yield* pathId(operation, "workspaceId", input.workspaceId);
    const answer = yield* transport.call({
      operation,
      method: "GET",
      path: `/workspaces/${workspaceId}/default-drive`,
    });
    const selection = yield* decodeDefault(operation)(answer);
    return { ...selection, etag: answer.headers["etag"] ?? null };
  });

  return { list, create, get, rename, removeEmpty, usage, getDefault };
};
