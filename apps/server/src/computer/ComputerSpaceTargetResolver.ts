import type { ComputerSpaceTarget } from "@t3tools/contracts";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";

/** A target plus the credential that reaches it. Only `target` may leave the server. */
export interface ResolvedComputerSpaceTarget {
  readonly target: ComputerSpaceTarget;
  readonly token: Redacted.Redacted<string>;
}

export class ComputerSpaceTargetResolver extends Context.Service<
  ComputerSpaceTargetResolver,
  {
    /** None when no Space is configured on this environment. */
    readonly resolve: Effect.Effect<Option.Option<ResolvedComputerSpaceTarget>>;
  }
>()("t3/computer/ComputerSpaceTargetResolver") {}

const MANUAL_TARGET_ID = "manual";
/** Hyprland's output name on a virtio-gpu guest. */
const DEFAULT_DISPLAY_ID = "Virtual-1";
/** Default loopback origin when T3 Server runs inside an operator-provisioned Omarchy VM. */
export const DEFAULT_OPERATOR_LOOPBACK_ORIGIN = "http://127.0.0.1:3211";

/** Accepts only an https (or loopback http) origin, so the bearer token never travels in clear. */
export const parseSpaceOrigin = (raw: string): Option.Option<string> => {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return Option.none();
  }
  const loopback = url.hostname === "127.0.0.1" || url.hostname === "localhost";
  if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) return Option.none();
  if (url.username !== "" || url.password !== "") return Option.none();
  return Option.some(url.origin);
};

export const makeManualTarget = (input: {
  readonly url: string;
  readonly token: Redacted.Redacted<string>;
  readonly label?: string | undefined;
  readonly displayId?: string | undefined;
}): Option.Option<ResolvedComputerSpaceTarget> =>
  Option.flatMap(parseSpaceOrigin(input.url), (origin) =>
    Redacted.value(input.token).trim().length === 0
      ? Option.none()
      : Option.some({
          target: {
            kind: "manual" as const,
            id: MANUAL_TARGET_ID,
            label: input.label?.trim() || new URL(origin).hostname,
            origin,
            displayId: input.displayId?.trim() || DEFAULT_DISPLAY_ID,
          },
          token: Redacted.make(Redacted.value(input.token).trim()),
        }),
  );

export const makeOperatorTarget = (input: {
  readonly namespace: string;
  readonly spaceName: string;
  readonly token: Redacted.Redacted<string>;
  readonly url?: string | undefined;
  readonly label?: string | undefined;
  readonly displayId?: string | undefined;
}): Option.Option<ResolvedComputerSpaceTarget> => {
  const namespace = input.namespace.trim();
  const spaceName = input.spaceName.trim();
  const trimmedToken = Redacted.value(input.token).trim();
  if (namespace.length === 0 || spaceName.length === 0 || trimmedToken.length === 0) {
    return Option.none();
  }
  return Option.map(
    parseSpaceOrigin(input.url?.trim() || DEFAULT_OPERATOR_LOOPBACK_ORIGIN),
    (origin) => ({
      target: {
        kind: "operator" as const,
        id: `${namespace}/${spaceName}`,
        label: input.label?.trim() || spaceName,
        origin,
        displayId: input.displayId?.trim() || DEFAULT_DISPLAY_ID,
        namespace,
        spaceName,
      },
      token: Redacted.make(trimmedToken),
    }),
  );
};

const envConfig = Config.all({
  url: Config.String("T3CODE_COMPUTER_SPACE_URL").pipe(Config.option),
  token: Config.Redacted("T3CODE_COMPUTER_SPACE_TOKEN").pipe(Config.option),
  tokenFile: Config.String("T3CODE_COMPUTER_SPACE_TOKEN_FILE").pipe(Config.option),
  label: Config.String("T3CODE_COMPUTER_SPACE_LABEL").pipe(Config.option),
  displayId: Config.String("T3CODE_COMPUTER_SPACE_DISPLAY").pipe(Config.option),
  namespace: Config.String("T3CODE_COMPUTER_SPACE_NAMESPACE").pipe(Config.option),
  spaceName: Config.String("T3CODE_COMPUTER_SPACE_NAME").pipe(Config.option),
});

const readTokenFile = Effect.fn("ComputerSpaceTargetResolver.readTokenFile")(function* (
  fs: FileSystem.FileSystem,
  filePath: string,
) {
  const raw = yield* fs.readFileString(filePath).pipe(Effect.catchCause(() => Effect.succeed("")));
  const trimmed = raw.trim();
  return trimmed.length > 0 ? Option.some(Redacted.make(trimmed)) : Option.none();
});

/** Resolves an operator OmarchySpace target (loopback default) or manual target from env/token file. */
export const layerFromEnv = Layer.effect(
  ComputerSpaceTargetResolver,
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const config = yield* envConfig.pipe(
      Effect.orElseSucceed(() => ({
        url: Option.none<string>(),
        token: Option.none<Redacted.Redacted<string>>(),
        tokenFile: Option.none<string>(),
        label: Option.none<string>(),
        displayId: Option.none<string>(),
        namespace: Option.none<string>(),
        spaceName: Option.none<string>(),
      })),
    );

    const resolveToken = Effect.gen(function* () {
      if (Option.isSome(config.tokenFile) && config.tokenFile.value.trim().length > 0) {
        const fromFile = yield* readTokenFile(fs, config.tokenFile.value.trim());
        if (Option.isSome(fromFile)) return fromFile;
      }
      return config.token;
    });

    const resolve = Effect.gen(function* () {
      const token = yield* resolveToken;
      if (Option.isNone(token)) return Option.none();

      const namespace = Option.getOrUndefined(config.namespace);
      const spaceName = Option.getOrUndefined(config.spaceName);
      if (namespace !== undefined && spaceName !== undefined) {
        return makeOperatorTarget({
          namespace,
          spaceName,
          token: token.value,
          url: Option.getOrUndefined(config.url),
          label: Option.getOrUndefined(config.label),
          displayId: Option.getOrUndefined(config.displayId),
        });
      }

      if (Option.isNone(config.url)) return Option.none();

      return makeManualTarget({
        url: config.url.value,
        token: token.value,
        label: Option.getOrUndefined(config.label),
        displayId: Option.getOrUndefined(config.displayId),
      });
    });

    if (Option.isSome(config.url) && Option.isNone(parseSpaceOrigin(config.url.value))) {
      yield* Effect.logWarning(
        "computer space disabled: T3CODE_COMPUTER_SPACE_URL must be https (or loopback http)",
      );
    }

    return ComputerSpaceTargetResolver.of({ resolve });
  }),
);

export const layerStatic = (resolved: Option.Option<ResolvedComputerSpaceTarget>) =>
  Layer.succeed(
    ComputerSpaceTargetResolver,
    ComputerSpaceTargetResolver.of({ resolve: Effect.succeed(resolved) }),
  );
