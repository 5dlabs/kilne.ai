import * as Schema from "effect/Schema";

import { LocalOnlyReason } from "./localOnlyPaths.ts";

/** What every refusal by the service carries. `code` is the documented, stable discriminator. */
const refusal = {
  operation: Schema.String,
  status: Schema.Int,
  code: Schema.String,
  requestId: Schema.optional(Schema.String),
};

/** The caller's input breaks a documented rule. Nothing was sent. */
export class FlashDriveInvalidInputError extends Schema.TaggedError<FlashDriveInvalidInputError>()(
  "FlashDriveInvalidInputError",
  { operation: Schema.String, field: Schema.String, rule: Schema.String },
) {
  override get message(): string {
    return `FlashDrive ${this.operation} was not sent: ${this.field} ${this.rule}.`;
  }
}

/** The injected credential source could not supply a credential. Nothing was sent. */
export class FlashDriveCredentialError extends Schema.TaggedError<FlashDriveCredentialError>()(
  "FlashDriveCredentialError",
  { cause: Schema.Defect() },
) {
  override get message(): string {
    return "No FlashDrive credential is available.";
  }
}

/** The path holds data that stays on this machine, by this client's guard or the service's rule. */
export class FlashDrivePathRefusedError extends Schema.TaggedError<FlashDrivePathRefusedError>()(
  "FlashDrivePathRefusedError",
  {
    operation: Schema.String,
    reason: LocalOnlyReason,
    refusedBy: Schema.Literals(["client", "service"]),
  },
) {
  override get message(): string {
    return `FlashDrive ${this.operation} was refused: the path holds local-only data (${this.reason}).`;
  }
}

export class FlashDriveAuthenticationError extends Schema.TaggedError<FlashDriveAuthenticationError>()(
  "FlashDriveAuthenticationError",
  refusal,
) {
  override get message(): string {
    return `FlashDrive rejected the credential for ${this.operation} (${this.code}).`;
  }
}

export class FlashDrivePermissionError extends Schema.TaggedError<FlashDrivePermissionError>()(
  "FlashDrivePermissionError",
  refusal,
) {
  override get message(): string {
    return `The FlashDrive credential may not perform ${this.operation} (${this.code}).`;
  }
}

/** Also returned for resources the credential cannot see. */
export class FlashDriveNotFoundError extends Schema.TaggedError<FlashDriveNotFoundError>()(
  "FlashDriveNotFoundError",
  refusal,
) {
  override get message(): string {
    return `FlashDrive ${this.operation} found nothing to act on (${this.code}).`;
  }
}

/**
 * The write named an older revision than the current one, and nothing was written. A replacement
 * whose external ID is not the file's own gets this too, so it does not prove a concurrent edit.
 */
export class FlashDriveStaleVersionError extends Schema.TaggedError<FlashDriveStaleVersionError>()(
  "FlashDriveStaleVersionError",
  refusal,
) {
  override get message(): string {
    return `FlashDrive ${this.operation} was refused because the target changed. Nothing was written.`;
  }
}

/** A create named an external ID the drive already has. Nothing was written. */
export class FlashDriveAlreadyExistsError extends Schema.TaggedError<FlashDriveAlreadyExistsError>()(
  "FlashDriveAlreadyExistsError",
  refusal,
) {
  override get message(): string {
    return `FlashDrive ${this.operation} was refused because the external ID is taken.`;
  }
}

/** A plan, credit, drive or storage limit blocks the write. */
export class FlashDriveQuotaError extends Schema.TaggedError<FlashDriveQuotaError>()(
  "FlashDriveQuotaError",
  refusal,
) {
  override get message(): string {
    return `FlashDrive ${this.operation} was refused by an account or drive limit (${this.code}).`;
  }
}

/** The service refused the call before acting on it. Retry it unchanged after `retryAfterMs`. */
export class FlashDriveRateLimitedError extends Schema.TaggedError<FlashDriveRateLimitedError>()(
  "FlashDriveRateLimitedError",
  { ...refusal, retryAfterMs: Schema.optional(Schema.Number) },
) {
  override get message(): string {
    return `FlashDrive is busy and refused ${this.operation} (${this.code}).`;
  }
}

/** The change-feed position is unusable. Take a new cursor, then list the drive again. */
export class FlashDriveCursorResetError extends Schema.TaggedError<FlashDriveCursorResetError>()(
  "FlashDriveCursorResetError",
  refusal,
) {
  override get message(): string {
    return `The FlashDrive change cursor can no longer be used (${this.code}).`;
  }
}

/** Any other refusal. Branch on `code`; `type` is the documented error family. */
export class FlashDriveRejectedError extends Schema.TaggedError<FlashDriveRejectedError>()(
  "FlashDriveRejectedError",
  {
    ...refusal,
    type: Schema.String,
    field: Schema.optional(Schema.String),
    /** For a text edit, which edit failed. */
    index: Schema.optional(Schema.Number),
  },
) {
  override get message(): string {
    return `FlashDrive refused ${this.operation} (${this.code}).`;
  }
}

/** A read could not reach the service or was not answered. Nothing was changed. */
export class FlashDriveUnavailableError extends Schema.TaggedError<FlashDriveUnavailableError>()(
  "FlashDriveUnavailableError",
  {
    operation: Schema.String,
    status: Schema.optional(Schema.Int),
    code: Schema.optional(Schema.String),
    retryAfterMs: Schema.optional(Schema.Number),
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return `FlashDrive did not answer ${this.operation}.`;
  }
}

/**
 * A change was sent and no answer proves whether it applied. Never assume either way: repeat it with
 * `idempotencyKey` and the same input within 24 hours, or read the target back. A change without a
 * key cannot be repeated safely.
 */
export class FlashDriveOutcomeUnknownError extends Schema.TaggedError<FlashDriveOutcomeUnknownError>()(
  "FlashDriveOutcomeUnknownError",
  {
    operation: Schema.String,
    idempotencyKey: Schema.optional(Schema.String),
    uploadId: Schema.optional(Schema.String),
    status: Schema.optional(Schema.Int),
    code: Schema.optional(Schema.String),
    retryAfterMs: Schema.optional(Schema.Number),
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return `FlashDrive did not confirm whether ${this.operation} was applied.`;
  }
}

/**
 * An upload stopped before completion was requested, so no file changed. Repeat the upload with the
 * same `idempotencyKey` and input to continue it.
 */
export class FlashDriveUploadInterruptedError extends Schema.TaggedError<FlashDriveUploadInterruptedError>()(
  "FlashDriveUploadInterruptedError",
  {
    stage: Schema.Literals(["prepare", "transfer"]),
    idempotencyKey: Schema.optional(Schema.String),
    uploadId: Schema.optional(Schema.String),
    status: Schema.optional(Schema.Int),
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return `The FlashDrive upload stopped during ${this.stage}. No file was changed.`;
  }
}

/** The service accepted the upload but has not reported its revision yet. Resume by `uploadId`. */
export class FlashDriveUploadPendingError extends Schema.TaggedError<FlashDriveUploadPendingError>()(
  "FlashDriveUploadPendingError",
  { uploadId: Schema.String, state: Schema.String, cause: Schema.optional(Schema.Defect()) },
) {
  override get message(): string {
    return `FlashDrive is still processing the upload (${this.state}).`;
  }
}

/** The service accepted the upload and then failed it. Start again with a new key. */
export class FlashDriveUploadFailedError extends Schema.TaggedError<FlashDriveUploadFailedError>()(
  "FlashDriveUploadFailedError",
  { uploadId: Schema.String, code: Schema.optional(Schema.String) },
) {
  override get message(): string {
    return `FlashDrive could not process the upload (${this.code ?? "no reason given"}).`;
  }
}

/**
 * The answer does not match the documented contract. With a 2xx `status` on a change, the service
 * accepted that change.
 */
export class FlashDriveResponseError extends Schema.TaggedError<FlashDriveResponseError>()(
  "FlashDriveResponseError",
  {
    operation: Schema.String,
    status: Schema.Int,
    problem: Schema.String,
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return `FlashDrive answered ${this.operation} with HTTP ${this.status} and ${this.problem}.`;
  }
}

/** What any single API call can fail with. */
export type FlashDriveCallError =
  | FlashDriveInvalidInputError
  | FlashDriveCredentialError
  | FlashDrivePathRefusedError
  | FlashDriveAuthenticationError
  | FlashDrivePermissionError
  | FlashDriveNotFoundError
  | FlashDriveStaleVersionError
  | FlashDriveAlreadyExistsError
  | FlashDriveQuotaError
  | FlashDriveRateLimitedError
  | FlashDriveCursorResetError
  | FlashDriveRejectedError
  | FlashDriveUnavailableError
  | FlashDriveOutcomeUnknownError
  | FlashDriveResponseError;

/** What a whole upload can fail with. */
export type FlashDriveUploadError =
  | FlashDriveCallError
  | FlashDriveUploadInterruptedError
  | FlashDriveUploadPendingError
  | FlashDriveUploadFailedError;
