import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";

import { makeDrives } from "./drives.ts";
import { makeFiles } from "./files.ts";
import { makeFolders } from "./folders.ts";
import { type LocalOnlyGuard, makePathGuard } from "./guard.ts";
import { makeIdempotencyKey, type ResourceContext } from "./resources.ts";
import { makeSandboxTokens } from "./sandboxTokens.ts";
import { FlashDriveContext, FlashDriveLimits } from "./schemas.ts";
import { answerDecoder, makeTransport, type TransportOptions } from "./transport.ts";
import { makeUploads } from "./uploads.ts";

const decodeContext = answerDecoder(FlashDriveContext);
const decodeLimits = answerDecoder(FlashDriveLimits);

export interface FlashDriveClientOptions extends TransportOptions {
  /**
   * Replaces the default names that stay local. Git data and .env files are always refused. This is a
   * backstop: decide what roams before calling, from `.gitignore` and your own rules.
   */
  readonly localOnly?: LocalOnlyGuard | undefined;
}

/**
 * Builds a client for FlashDrive's documented HTTP API. Kiln's own code, not FlashDrive's official
 * SDK. Transport comes from the ambient `HttpClient`.
 */
export const make = Effect.fnUntraced(function* (options: FlashDriveClientOptions) {
  const context: ResourceContext = {
    transport: yield* makeTransport(options),
    guardPaths: makePathGuard(options.localOnly),
    idempotencyKey: yield* makeIdempotencyKey,
  };
  const { transport } = context;

  /** What the credential reaches: its workspace, permission and default drive. */
  const describeCredential = Effect.fn("FlashDrive.describeCredential")(function* () {
    const operation = "describeCredential";
    const answer = yield* transport.call({ operation, method: "GET", path: "/sdk/context" });
    return yield* decodeContext(operation)(answer);
  });

  /** The service's current limits. Needs no credential, so none is sent. */
  const limits = Effect.fn("FlashDrive.limits")(function* () {
    const operation = "limits";
    const answer = yield* transport.call({
      operation,
      method: "GET",
      path: "/limits",
      anonymous: true,
    });
    return yield* decodeLimits(operation)(answer);
  });

  return {
    describeCredential,
    limits,
    drives: makeDrives(context),
    folders: makeFolders(context),
    files: makeFiles(context),
    uploads: yield* makeUploads(context),
    sandboxTokens: makeSandboxTokens(context),
  };
});

export class FlashDriveClient extends Context.Service<
  FlashDriveClient,
  Effect.Success<ReturnType<typeof make>>
>()("@t3tools/flashdrive/FlashDriveClient") {}

export const layer = (options: FlashDriveClientOptions) =>
  Layer.effect(FlashDriveClient, make(options)).pipe(
    Layer.provide([Digest.layerWebCrypto, SecureRandom.layerWebCrypto]),
  );
