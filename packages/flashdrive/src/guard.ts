import * as Effect from "effect/Effect";

import { FlashDrivePathRefusedError } from "./errors.ts";
import { localOnlyReason, type LocalOnlyReason } from "./localOnlyPaths.ts";

export type LocalOnlyGuard = (path: string) => LocalOnlyReason | undefined;

/**
 * Checks every name that would become visible in the drive. A caller's guard can widen or narrow the
 * defaults, except for Git data and .env files: the service refuses those itself.
 */
export const makePathGuard = (custom: LocalOnlyGuard = localOnlyReason) =>
  Effect.fnUntraced(function* (operation: string, paths: ReadonlyArray<string | undefined>) {
    for (const path of paths) {
      if (path === undefined) continue;
      const builtIn = localOnlyReason(path);
      const reason = builtIn === "git" || builtIn === "env-file" ? builtIn : custom(path);
      if (reason !== undefined) {
        return yield* new FlashDrivePathRefusedError({ operation, reason, refusedBy: "client" });
      }
    }
  });
export type PathGuard = ReturnType<typeof makePathGuard>;
