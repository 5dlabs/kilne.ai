import * as Effect from "effect/Effect";

import type { PageInput, ResourceContext } from "./resources.ts";
import {
  FlashDriveMintedSandboxToken,
  FlashDriveSandboxToken,
  FlashDriveSandboxTokenPage,
} from "./schemas.ts";
import { answerDecoder, pathId } from "./transport.ts";

const decodeMinted = answerDecoder(FlashDriveMintedSandboxToken);
const decodeToken = answerDecoder(FlashDriveSandboxToken);
const decodeTokenPage = answerDecoder(FlashDriveSandboxTokenPage);

interface TokenTarget {
  readonly workspaceId: string;
  readonly tokenId: string;
}

const tokenPath = Effect.fnUntraced(function* (operation: string, target: TokenTarget) {
  const workspaceId = yield* pathId(operation, "workspaceId", target.workspaceId);
  const tokenId = yield* pathId(operation, "tokenId", target.tokenId);
  return `/workspaces/${workspaceId}/sandbox-tokens/${tokenId}`;
});

export const makeSandboxTokens = ({ transport }: ResourceContext) => {
  /**
   * Makes a short-lived credential for one drive, or one folder in it. A lost answer is never
   * repeated: that could leave a second live token. List the live tokens and revoke the stray one.
   */
  const create = Effect.fn("FlashDrive.sandboxTokens.create")(function* (input: {
    readonly driveId: string;
    readonly access: "read" | "read_write";
    readonly folderId?: string | null | undefined;
    readonly ttlSeconds?: number | undefined;
    readonly name?: string | undefined;
  }) {
    const operation = "sandboxTokens.create";
    const driveId = yield* pathId(operation, "driveId", input.driveId);
    const answer = yield* transport.call({
      operation,
      method: "POST",
      path: `/drives/${driveId}/sandbox-tokens`,
      json: {
        access: input.access,
        folder_id: input.folderId,
        ttl_seconds: input.ttlSeconds,
        name: input.name,
      },
    });
    return yield* decodeMinted(operation)(answer);
  });

  const list = Effect.fn("FlashDrive.sandboxTokens.list")(function* (
    input: {
      readonly workspaceId: string;
      readonly driveId?: string | undefined;
      readonly state?: "live" | "recent" | undefined;
    } & PageInput,
  ) {
    const operation = "sandboxTokens.list";
    const workspaceId = yield* pathId(operation, "workspaceId", input.workspaceId);
    const answer = yield* transport.call({
      operation,
      method: "GET",
      path: `/workspaces/${workspaceId}/sandbox-tokens`,
      query: {
        drive_id: input.driveId,
        state: input.state,
        limit: input.limit,
        cursor: input.cursor,
      },
    });
    return yield* decodeTokenPage(operation)(answer);
  });

  /** Sets a new time limit, counted from now. */
  const extend = Effect.fn("FlashDrive.sandboxTokens.extend")(function* (
    input: TokenTarget & { readonly ttlSeconds?: number | undefined },
  ) {
    const operation = "sandboxTokens.extend";
    const path = yield* tokenPath(operation, input);
    const answer = yield* transport.call({
      operation,
      method: "POST",
      path: `${path}/extend`,
      json: { ttl_seconds: input.ttlSeconds },
    });
    return yield* decodeToken(operation)(answer);
  });

  /** Revoking twice is harmless, so repeat it after an unknown outcome. */
  const revoke = Effect.fn("FlashDrive.sandboxTokens.revoke")(function* (input: TokenTarget) {
    const operation = "sandboxTokens.revoke";
    const path = yield* tokenPath(operation, input);
    const answer = yield* transport.call({ operation, method: "DELETE", path });
    return yield* decodeToken(operation)(answer);
  });

  return { create, list, extend, revoke };
};
