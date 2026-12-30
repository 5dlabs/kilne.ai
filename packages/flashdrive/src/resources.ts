import * as Effect from "effect/Effect";
import * as SecureRandom from "effect/crypto/SecureRandom";

import { FlashDriveResponseError } from "./errors.ts";
import type { PathGuard } from "./guard.ts";
import type { Transport } from "./transport.ts";

/** What each group of operations is built from. */
export interface ResourceContext {
  readonly transport: Transport;
  readonly guardPaths: PathGuard;
  /** The caller's key, or a fresh one. Callers that must survive a restart pass and save their own. */
  readonly idempotencyKey: (given: string | undefined) => Effect.Effect<string>;
}

export const makeIdempotencyKey = Effect.gen(function* () {
  const random = yield* SecureRandom.SecureRandom;
  return (given: string | undefined) =>
    given === undefined ? random.uuidV4() : Effect.succeed(given);
});

export interface PageInput {
  readonly limit?: number | undefined;
  readonly cursor?: string | undefined;
}

/** Follows a listing to its end. A repeated cursor would loop for ever, so it is an error. */
export const collectPages = Effect.fnUntraced(function* <
  Page extends { readonly data: ReadonlyArray<unknown>; readonly nextCursor: string | null },
  E,
>(operation: string, readPage: (cursor: string | undefined) => Effect.Effect<Page, E>) {
  const seen = new Set<string>();
  const data: Array<Page["data"][number]> = [];
  let cursor: string | undefined;
  for (;;) {
    const page = yield* readPage(cursor);
    for (const entry of page.data) data.push(entry);
    if (page.nextCursor === null) return { data, last: page };
    if (seen.has(page.nextCursor)) {
      return yield* new FlashDriveResponseError({
        operation,
        status: 200,
        problem: "a cursor it already returned",
      });
    }
    seen.add(page.nextCursor);
    cursor = page.nextCursor;
  }
});
