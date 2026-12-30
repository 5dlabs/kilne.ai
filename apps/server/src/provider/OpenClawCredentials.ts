import {
  isOpenClawProviderInstance,
  OpenClawCredentialError,
  type OpenClawCredentialInput,
  type SecretReference,
  type ServerSettings,
  type ServerSettingsError,
} from "@t3tools/contracts";
import * as NodeUtil from "node:util";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Semaphore from "effect/Semaphore";
import {
  createCredentialReference,
  isValidCredential,
  keychainAccount,
  openClawKeychain,
  type Credential,
} from "./OpenClawKeychain.ts";

// Settings connections share one Keychain writer in the server process.
const stageLock = Semaphore.makeUnsafe(1);

const status = (credential: Credential | undefined) => ({
  staged: credential ? { source: credential.source, referenceId: credential.referenceId } : null,
  gatewayConfigured: "unknown" as const,
  verified: false as const,
});

export function make(options: {
  readonly stateDir: string;
  readonly getSettings: Effect.Effect<ServerSettings, ServerSettingsError>;
  readonly writesLocked?: boolean;
  readonly available?: boolean;
  readonly importSecret: (reference: SecretReference) => Effect.Effect<string | undefined>;
  readonly keychain?: typeof openClawKeychain;
}) {
  const keychain = options.keychain ?? openClawKeychain;
  return Effect.fn("OpenClawCredentials.manage")(function* (input: OpenClawCredentialInput) {
    if (options.available === false) {
      return yield* new OpenClawCredentialError({ reason: "unavailable" });
    }
    const { instanceId, provider, action } = input;
    if (action.type === "save" && !isValidCredential(Redacted.value(action.value))) {
      return yield* new OpenClawCredentialError({ reason: "invalid" });
    }
    const account = keychainAccount(options.stateDir, instanceId, provider);
    const read = Effect.tryPromise({
      try: () => keychain.read(account),
      catch: () => new OpenClawCredentialError({ reason: "unavailable" }),
    });
    const settings = options.getSettings.pipe(
      Effect.tapError((cause) =>
        Effect.logWarning("Failed to read server settings for OpenClaw credentials", { cause }),
      ),
      Effect.mapError(() => new OpenClawCredentialError({ reason: "unavailable" })),
    );
    const checkInstance = settings.pipe(
      Effect.filterOrFail(
        (value) => isOpenClawProviderInstance(instanceId, value.providerInstances[instanceId]),
        () => new OpenClawCredentialError({ reason: "instance" }),
      ),
    );
    if (action.type === "status") {
      yield* checkInstance;
      return status(yield* read);
    }
    if (options.writesLocked) return yield* new OpenClawCredentialError({ reason: "instance" });
    return yield* stageLock.withPermits(1)(
      Effect.gen(function* () {
        const current = yield* checkInstance;
        if (yield* read) return yield* new OpenClawCredentialError({ reason: "already-staged" });
        let value: string | undefined;
        if (action.type === "import") {
          if (current.secretProviders[action.reference.provider]?.kind !== "one_password") {
            return yield* new OpenClawCredentialError({ reason: "import" });
          }
          value = yield* options.importSecret(action.reference);
          if (!value) return yield* new OpenClawCredentialError({ reason: "import" });
          const latest = yield* checkInstance;
          if (
            !NodeUtil.isDeepStrictEqual(
              latest.secretProviders[action.reference.provider],
              current.secretProviders[action.reference.provider],
            )
          ) {
            return yield* new OpenClawCredentialError({ reason: "import" });
          }
        } else {
          yield* checkInstance;
          value = Redacted.value(action.value);
        }
        if (!isValidCredential(value)) {
          return yield* new OpenClawCredentialError({ reason: "invalid" });
        }
        const credential = {
          referenceId: createCredentialReference(account),
          source: action.type === "import" ? ("one-password" as const) : ("manual" as const),
          value,
        };
        // One Keychain write publishes the value and its source together.
        yield* Effect.tryPromise({
          try: () => keychain.write(account, credential),
          catch: () => new OpenClawCredentialError({ reason: "unavailable" }),
        }).pipe(Effect.uninterruptible);
        return status(credential);
      }),
    );
  });
}
