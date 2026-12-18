import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

export type RelayDatabaseMode = "shared-database" | "stage-branch";

export function relayDatabaseMode(stage: string): RelayDatabaseMode {
  return stage === "prod" ? "shared-database" : "stage-branch";
}

export interface ParsedRelayDatabaseOrigin {
  readonly scheme: "postgres";
  readonly host: string;
  readonly port: number;
  readonly database: string;
  readonly user: string;
  readonly password: Redacted.Redacted<string>;
}

export class InvalidRelayDatabaseUrlError extends Schema.TaggedError<InvalidRelayDatabaseUrlError>()(
  "InvalidRelayDatabaseUrlError",
  {
    reason: Schema.String,
  },
) {
  override get message(): string {
    return `Invalid RELAY_DATABASE_URL: ${this.reason}`;
  }
}

export const parseRelayDatabaseUrl = (
  rawUrl: string,
): Effect.Effect<ParsedRelayDatabaseOrigin, InvalidRelayDatabaseUrlError> =>
  Effect.suspend(() => {
    const trimmed = rawUrl.trim();
    if (trimmed.length === 0) {
      return Effect.fail(new InvalidRelayDatabaseUrlError({ reason: "value is empty." }));
    }

    let url: URL;
    try {
      url = new URL(trimmed);
    } catch {
      return Effect.fail(
        new InvalidRelayDatabaseUrlError({ reason: "must be a valid postgres URL." }),
      );
    }

    if (url.protocol !== "postgres:" && url.protocol !== "postgresql:") {
      return Effect.fail(
        new InvalidRelayDatabaseUrlError({
          reason: `unsupported protocol '${url.protocol}'; expected postgres: or postgresql:.`,
        }),
      );
    }

    const host = url.hostname.trim();
    if (host.length === 0) {
      return Effect.fail(new InvalidRelayDatabaseUrlError({ reason: "hostname is required." }));
    }
    if (host.includes("-pooler")) {
      return Effect.fail(
        new InvalidRelayDatabaseUrlError({
          reason: `hostname '${host}' appears to be a pooled endpoint (-pooler); use the direct Postgres hostname for Hyperdrive and migrations.`,
        }),
      );
    }

    let port = 5432;
    if (url.port.length > 0) {
      const parsedPort = Number(url.port);
      if (!Number.isInteger(parsedPort) || parsedPort < 1 || parsedPort > 65_535) {
        return Effect.fail(
          new InvalidRelayDatabaseUrlError({ reason: `invalid port '${url.port}'.` }),
        );
      }
      port = parsedPort;
    }

    const user = decodeURIComponent(url.username).trim();
    const password = decodeURIComponent(url.password);
    if (user.length === 0 || password.length === 0) {
      return Effect.fail(
        new InvalidRelayDatabaseUrlError({
          reason: "username and password are required in the connection URL.",
        }),
      );
    }

    const rawPath = decodeURIComponent(url.pathname).replace(/^\/+/, "");
    if (rawPath.length === 0 || rawPath.includes("/")) {
      return Effect.fail(
        new InvalidRelayDatabaseUrlError({
          reason: "a single database name path segment is required.",
        }),
      );
    }

    return Effect.succeed({
      scheme: "postgres",
      host,
      port,
      database: rawPath,
      user,
      password: Redacted.make(password),
    });
  });
