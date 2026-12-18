import type { RelayUserSettingsData, RelayUserSettingsResponse } from "@t3tools/contracts/relay";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlError from "effect/sql/SqlError";
import { and, eq, sql } from "drizzle-orm";

import * as RelayDb from "../db.ts";
import { relayUserSettings } from "../persistence/schema.ts";

const encodeSettingsJson = Schema.encodeUnknownEffect(Schema.fromJsonString(Schema.Unknown));

export const RELAY_USER_SETTINGS_MAX_BYTES = 64 * 1024;

export class UserSettingsPersistenceError extends Schema.TaggedError<UserSettingsPersistenceError>()(
  "UserSettingsPersistenceError",
  {
    operation: Schema.Literals(["load", "save", "transaction"]),
    userId: Schema.String,
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `User settings '${this.operation}' failed for user '${this.userId}'`;
  }
}

export class UserSettingsTooLargeError extends Schema.TaggedError<UserSettingsTooLargeError>()(
  "UserSettingsTooLargeError",
  {
    maxBytes: Schema.Int,
    byteLength: Schema.Int,
  },
) {
  override get message(): string {
    return `User settings payload (${this.byteLength} bytes) exceeds ${this.maxBytes} bytes`;
  }
}

export class UserSettingsRevisionConflictError extends Schema.TaggedError<UserSettingsRevisionConflictError>()(
  "UserSettingsRevisionConflictError",
  {
    current: Schema.Struct({
      revision: Schema.Int,
      settings: Schema.Record(Schema.String, Schema.Unknown),
      sharedServerDefaults: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
      updatedAt: Schema.NullOr(Schema.String),
    }),
  },
) {
  override get message(): string {
    return `User settings revision conflict; server is at revision ${this.current.revision}`;
  }
}

export class UserSettings extends Context.Service<
  UserSettings,
  {
    readonly get: (input: {
      readonly userId: string;
    }) => Effect.Effect<RelayUserSettingsResponse, UserSettingsPersistenceError>;
    readonly put: (input: {
      readonly userId: string;
      readonly settings: RelayUserSettingsData;
      readonly sharedServerDefaults?: RelayUserSettingsData;
      readonly expectedRevision?: number;
    }) => Effect.Effect<
      RelayUserSettingsResponse,
      UserSettingsPersistenceError | UserSettingsTooLargeError | UserSettingsRevisionConflictError
    >;
  }
>()("t3code-relay/userSettings/UserSettings") {}

function rowToResponse(row: {
  readonly revision: number;
  readonly settingsJson: Record<string, unknown>;
  readonly sharedServerDefaultsJson: Record<string, unknown> | null;
  readonly updatedAt: string;
}): RelayUserSettingsResponse {
  return {
    revision: row.revision,
    settings: row.settingsJson,
    ...(row.sharedServerDefaultsJson === null
      ? {}
      : { sharedServerDefaults: row.sharedServerDefaultsJson }),
    updatedAt: row.updatedAt,
  };
}

const emptySettingsResponse = (): RelayUserSettingsResponse => ({
  revision: 0,
  settings: {},
  updatedAt: null,
});

const make = Effect.gen(function* () {
  const db = yield* RelayDb.RelayDb;

  const loadUserSettings = (userId: string) =>
    db
      .select({
        revision: relayUserSettings.revision,
        settingsJson: relayUserSettings.settingsJson,
        sharedServerDefaultsJson: relayUserSettings.sharedServerDefaultsJson,
        updatedAt: relayUserSettings.updatedAt,
      })
      .from(relayUserSettings)
      .where(eq(relayUserSettings.userId, userId))
      .limit(1)
      .pipe(
        Effect.map((rows) => {
          const row = rows[0];
          return row === undefined ? emptySettingsResponse() : rowToResponse(row);
        }),
        Effect.mapError(
          (cause) => new UserSettingsPersistenceError({ operation: "load", userId, cause }),
        ),
      );

  const mapSaveError =
    (userId: string) =>
    <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      effect.pipe(
        Effect.mapError(
          (cause) => new UserSettingsPersistenceError({ operation: "save", userId, cause }),
        ),
      );

  return UserSettings.of({
    get: Effect.fn("relay.user_settings.get")(function* (input) {
      return yield* loadUserSettings(input.userId);
    }),

    put: Effect.fn("relay.user_settings.put")(function* (input) {
      const encoded = yield* encodeSettingsJson({
        settings: input.settings,
        ...(input.sharedServerDefaults === undefined
          ? {}
          : { sharedServerDefaults: input.sharedServerDefaults }),
      }).pipe(
        Effect.mapError(
          (cause) =>
            new UserSettingsPersistenceError({ operation: "save", userId: input.userId, cause }),
        ),
      );
      const byteLength = new TextEncoder().encode(encoded).byteLength;
      if (byteLength > RELAY_USER_SETTINGS_MAX_BYTES) {
        return yield* new UserSettingsTooLargeError({
          maxBytes: RELAY_USER_SETTINGS_MAX_BYTES,
          byteLength,
        });
      }

      const expectedRevision = input.expectedRevision;
      const runPut = Effect.gen(function* () {
        const now = DateTime.formatIso(yield* DateTime.now);
        const sharedServerDefaultsJson = input.sharedServerDefaults ?? null;

        if (expectedRevision === undefined) {
          const rows = yield* db
            .insert(relayUserSettings)
            .values({
              userId: input.userId,
              settingsJson: input.settings,
              sharedServerDefaultsJson,
              revision: 1,
              createdAt: now,
              updatedAt: now,
            })
            .onConflictDoUpdate({
              target: relayUserSettings.userId,
              set: {
                settingsJson: input.settings,
                sharedServerDefaultsJson,
                revision: sql`${relayUserSettings.revision} + 1`,
                updatedAt: now,
              },
            })
            .returning({
              revision: relayUserSettings.revision,
              settingsJson: relayUserSettings.settingsJson,
              sharedServerDefaultsJson: relayUserSettings.sharedServerDefaultsJson,
              updatedAt: relayUserSettings.updatedAt,
            })
            .pipe(mapSaveError(input.userId));
          return rowToResponse(rows[0]!);
        }

        if (expectedRevision === 0) {
          const rows = yield* db
            .insert(relayUserSettings)
            .values({
              userId: input.userId,
              settingsJson: input.settings,
              sharedServerDefaultsJson,
              revision: 1,
              createdAt: now,
              updatedAt: now,
            })
            .onConflictDoNothing({ target: relayUserSettings.userId })
            .returning({
              revision: relayUserSettings.revision,
              settingsJson: relayUserSettings.settingsJson,
              sharedServerDefaultsJson: relayUserSettings.sharedServerDefaultsJson,
              updatedAt: relayUserSettings.updatedAt,
            })
            .pipe(mapSaveError(input.userId));
          if (rows[0] !== undefined) {
            return rowToResponse(rows[0]);
          }
          const current = yield* loadUserSettings(input.userId);
          return yield* new UserSettingsRevisionConflictError({ current });
        }

        const rows = yield* db
          .update(relayUserSettings)
          .set({
            settingsJson: input.settings,
            sharedServerDefaultsJson,
            revision: sql`${relayUserSettings.revision} + 1`,
            updatedAt: now,
          })
          .where(
            and(
              eq(relayUserSettings.userId, input.userId),
              eq(relayUserSettings.revision, expectedRevision),
            ),
          )
          .returning({
            revision: relayUserSettings.revision,
            settingsJson: relayUserSettings.settingsJson,
            sharedServerDefaultsJson: relayUserSettings.sharedServerDefaultsJson,
            updatedAt: relayUserSettings.updatedAt,
          })
          .pipe(mapSaveError(input.userId));
        if (rows[0] !== undefined) {
          return rowToResponse(rows[0]);
        }
        const current = yield* loadUserSettings(input.userId);
        return yield* new UserSettingsRevisionConflictError({ current });
      });

      return yield* db.$client.withTransaction(runPut).pipe(
        Effect.mapError((cause) =>
          SqlError.isSqlError(cause)
            ? new UserSettingsPersistenceError({
                operation: "transaction",
                userId: input.userId,
                cause,
              })
            : cause,
        ),
      );
    }),
  });
});

export const layer = Layer.effect(UserSettings, make);
