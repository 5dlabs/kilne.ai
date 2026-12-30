import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

export class RoamingDriveError extends Schema.TaggedError<RoamingDriveError>()(
  "RoamingDriveError",
  {
    /**
     * `missing` is proof of absence. `not-listed` is not: the drive's listing is behind, so the
     * object may exist. `refused` needs a change before a retry can help, `unavailable` does not.
     * After `outcome-unknown` the write may or may not have happened.
     */
    reason: Schema.Literals([
      "already-exists",
      "stale",
      "missing",
      "not-listed",
      "refused",
      "unavailable",
      "outcome-unknown",
    ]),
    key: Schema.String,
    /** The object already there, when the drive named it. */
    id: Schema.optionalKey(Schema.String),
    cause: Schema.optionalKey(Schema.Defect()),
  },
) {
  override get message(): string {
    return this.reason === "not-listed"
      ? `The roaming drive's file list is still catching up, so ${this.key} may exist without being listed. Try again shortly.`
      : `The roaming drive could not complete the request for ${this.key} (${this.reason}).`;
  }
}

/** Names one object without a listing. The key alone cannot: drives only look objects up by ID. */
export interface DriveRef {
  readonly id: string;
  readonly key: string;
}

export interface DriveObject extends DriveRef {
  /** Opaque. Names these bytes: other changes, such as the drive indexing them, keep it. */
  readonly revision: string;
  readonly size: number;
  /** Positive infinity when unknown, so an object of unknown age never counts as old. */
  readonly createdAt: number;
}

/**
 * What roaming needs from a remote drive. Creates never overwrite, and replacing or removing names
 * the revision that was read. Knows nothing about workspaces.
 */
export class RoamingDrive extends Context.Service<
  RoamingDrive,
  {
    /** Every object under the prefix. Fails as `not-listed` rather than return part of them. */
    readonly list: (prefix: string) => Effect.Effect<ReadonlyArray<DriveObject>, RoamingDriveError>;
    /** Null only when the drive vouches that its listing is complete, otherwise `not-listed`. */
    readonly find: (key: string) => Effect.Effect<DriveObject | null, RoamingDriveError>;
    /** The object as it is now, without a listing. */
    readonly stat: (object: DriveRef) => Effect.Effect<DriveObject, RoamingDriveError>;
    readonly read: (object: DriveObject) => Effect.Effect<Uint8Array, RoamingDriveError>;
    readonly create: (
      key: string,
      bytes: Uint8Array,
    ) => Effect.Effect<DriveObject, RoamingDriveError>;
    readonly replace: (
      object: DriveObject,
      bytes: Uint8Array,
    ) => Effect.Effect<void, RoamingDriveError>;
    readonly remove: (object: DriveObject) => Effect.Effect<void, RoamingDriveError>;
  }
>()("t3/roaming/RoamingDrive") {}
