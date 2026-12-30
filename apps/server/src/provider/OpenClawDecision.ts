// oxlint-disable effecttsgo/node-builtin-import -- OpenClaw owns CLI authentication at this subprocess boundary.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import {
  OpenClawDecisionApplyState,
  OpenClawDecisionCatalog,
  OpenClawDecisionError,
  type OpenClawDecisionErrorReason,
  OpenClawDecisionInput,
  OpenClawDecisionModel,
  type OpenClawDecisionReloadMode,
  type OpenClawDecisionWriteBlockedReason,
  OpenClawDecisionWriteInput,
  type OpenClawDecisionWriteResult,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

type GatewayMethod = "models.list" | "config.get" | "config.patch";

const CatalogResponse = Schema.Struct({
  models: Schema.Array(Schema.Unknown),
  decisionModels: Schema.optional(Schema.Array(OpenClawDecisionModel)),
});

const ConfigResponse = Schema.Struct({
  path: Schema.optional(Schema.String),
  exists: Schema.optional(Schema.Boolean),
  valid: Schema.optional(Schema.Boolean),
  hash: Schema.optional(Schema.NullOr(Schema.String)),
  configRevisionHash: Schema.optional(Schema.NullOr(Schema.String)),
  appliedConfigHash: Schema.optional(Schema.NullOr(Schema.String)),
  config: Schema.Struct({
    agents: Schema.optional(
      Schema.Struct({
        defaults: Schema.optional(
          Schema.Struct({
            decisionModel: Schema.optional(Schema.NullOr(Schema.String)),
          }),
        ),
      }),
    ),
    gateway: Schema.optional(
      Schema.Struct({
        reload: Schema.optional(
          Schema.Struct({
            mode: Schema.optional(Schema.String),
          }),
        ),
      }),
    ),
  }),
});

const ConfigPatchResponse = Schema.Struct({
  ok: Schema.Boolean,
  noop: Schema.optional(Schema.Boolean),
  hash: Schema.optional(Schema.NullOr(Schema.String)),
  changedPaths: Schema.optional(Schema.Array(Schema.String)),
  restartPending: Schema.optional(Schema.Boolean),
  restart: Schema.optional(Schema.Unknown),
  sentinel: Schema.optional(
    Schema.Struct({
      persisted: Schema.optional(Schema.Boolean),
      payload: Schema.optional(
        Schema.Struct({
          stats: Schema.optional(
            Schema.Struct({
              requiresRestart: Schema.optional(Schema.Boolean),
            }),
          ),
        }),
      ),
    }),
  ),
});

const ModelsListParams = Schema.Struct({
  preparedOnly: Schema.Boolean,
  view: Schema.Literal("all"),
  includeDefaultModels: Schema.Boolean,
});

const ConfigPatchParams = Schema.Struct({
  raw: Schema.String,
  baseHash: Schema.String,
  response: Schema.Literal("summary"),
});

const DecisionModelPatchRaw = Schema.Struct({
  agents: Schema.Struct({
    defaults: Schema.Struct({
      decisionModel: Schema.NullOr(Schema.String),
    }),
  }),
});

const encodeModelsListParams = Schema.encodeSync(Schema.fromJsonString(ModelsListParams));
const encodeConfigPatchParams = Schema.encodeSync(Schema.fromJsonString(ConfigPatchParams));
const encodeDecisionModelPatchRaw = Schema.encodeSync(Schema.fromJsonString(DecisionModelPatchRaw));
const decodeUnknownJson = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Unknown));
const decodeOpenClawDecisionInput = Schema.decodeEffect(OpenClawDecisionInput);
const decodeOpenClawDecisionWriteInput = Schema.decodeEffect(OpenClawDecisionWriteInput);
const decodeCatalogResponse = Schema.decodeUnknownEffect(CatalogResponse);
const decodeConfigResponse = Schema.decodeUnknownEffect(ConfigResponse);
const decodeConfigPatchResponse = Schema.decodeUnknownEffect(ConfigPatchResponse);
const isOpenClawDecisionError = Schema.is(OpenClawDecisionError);

export interface OpenClawDecisionOptions {
  readonly writesLocked?: boolean;
}

export class OpenClawDecision extends Context.Service<
  OpenClawDecision,
  {
    readonly read: (
      input: typeof OpenClawDecisionInput.Type,
    ) => Effect.Effect<OpenClawDecisionCatalog, OpenClawDecisionError>;
    readonly write: (
      input: OpenClawDecisionWriteInput,
    ) => Effect.Effect<OpenClawDecisionWriteResult, OpenClawDecisionError>;
  }
>()("t3/provider/OpenClawDecision") {}

const UNAUTHORIZED_PATTERN =
  /\b(unauthorized|forbidden|missing scope|operator\.admin|access denied|not authorized|authentication (?:failed|refused|required)|invalid (?:auth|token|credentials)|permission denied)\b/i;
const STALE_CONFIG_PATTERN =
  /\b(base ?hash|changed since last load|config(?:uration)? (?:changed|modified|conflict)|conflict)\b/i;
const RESTART_POLICY_PATTERN =
  /\b(restart policy|reload\.mode\s*=\s*restart|restart disallowed)\b/i;
const PERSISTED_UNAPPLIED_PATTERN =
  /\b(persisted.*not applied|not applied.*restart|persisted.*restart)\b/i;
const UNSUPPORTED_RUNTIME_PATTERN =
  /\b(unknown method|method not found|unsupported (?:method|param|parameter|option|gateway|runtime)|invalid config\.patch params|unrecognized key|additional propert)\b/i;

/**
 * Inspect raw CLI diagnostics strictly in-memory to map onto a closed enum literal.
 * The raw text is never stored, logged, or returned because it may contain auth or config data.
 */
function classifyCliFailure(
  method: GatewayMethod,
  diagnosticText: string,
): OpenClawDecisionErrorReason {
  if (UNAUTHORIZED_PATTERN.test(diagnosticText)) {
    return "unauthorized";
  }
  if (method === "config.patch") {
    if (STALE_CONFIG_PATTERN.test(diagnosticText)) {
      return "stale-config";
    }
    if (RESTART_POLICY_PATTERN.test(diagnosticText)) {
      return "restart-policy";
    }
    if (PERSISTED_UNAPPLIED_PATTERN.test(diagnosticText)) {
      return "post-save-unverified";
    }
    if (UNSUPPORTED_RUNTIME_PATTERN.test(diagnosticText)) {
      return "unsupported-runtime";
    }
    return "save-failed";
  }
  if (UNSUPPORTED_RUNTIME_PATTERN.test(diagnosticText)) {
    return "unsupported-runtime";
  }
  return "unavailable";
}

function normalizeReloadMode(raw: string | undefined): OpenClawDecisionReloadMode {
  if (raw === undefined) {
    return "hybrid";
  }
  if (raw === "hybrid" || raw === "hot" || raw === "off" || raw === "restart") {
    return raw;
  }
  return "unknown";
}

function sha256Hex(value: string): string {
  return NodeCrypto.createHash("sha256").update(value).digest("hex");
}

function computeCatalogFingerprint(models: ReadonlyArray<OpenClawDecisionModel>): string {
  const canonical = models
    .map((model) => [model.provider, model.id, model.name, model.pluginId] as const)
    .toSorted((a, b) => {
      for (let i = 0; i < a.length; i += 1) {
        const cmp = a[i]!.localeCompare(b[i]!);
        if (cmp !== 0) return cmp;
      }
      return 0;
    });
  return sha256Hex(JSON.stringify(canonical));
}

function computeProfileFingerprint(profile: string, configPath: string | undefined): string {
  // Never expose raw filesystem config paths; hash profile + path into an opaque token.
  return sha256Hex(`${profile}\0${configPath ?? ""}`);
}

interface InternalSnapshot {
  readonly catalog: OpenClawDecisionCatalog;
  readonly hasDecisionModelsField: boolean;
  readonly configValid: boolean;
  readonly hasAppliedRevisionTracking: boolean;
}

const make = Effect.fn("OpenClawDecision.make")(function* (options: OpenClawDecisionOptions = {}) {
  const writesLocked = options.writesLocked === true;
  const environment = yield* HostProcess.Environment;
  const lock = yield* Semaphore.make(1);

  const call = Effect.fn("OpenClawDecision.call")(function* (
    profile: string,
    method: GatewayMethod,
    paramsJson?: string,
  ) {
    const args = ["--profile", profile, "gateway", "call", method, "--json", "--timeout", "10000"];
    if (paramsJson !== undefined) {
      args.push("--params", paramsJson);
    }
    const output = yield* Effect.tryPromise({
      try: (signal) =>
        new Promise<string>((resolve, reject) => {
          NodeChildProcess.execFile(
            environment.T3CODE_OPENCLAW_CLI ?? "openclaw",
            args,
            {
              env: environment,
              signal,
              timeout: 15_000,
              maxBuffer: 4 * 1024 * 1024,
              encoding: "utf8",
              windowsHide: true,
            },
            (error, stdout, stderr) => {
              // Never retain CLI errors, stdout, or stderr on failure: they may contain auth or config data.
              if (error) {
                const diagnostic = `${error.message ?? ""}\n${stderr ?? ""}\n${stdout ?? ""}`;
                reject(
                  new OpenClawDecisionError({ reason: classifyCliFailure(method, diagnostic) }),
                );
              } else {
                resolve(stdout);
              }
            },
          );
        }),
      catch: (error) =>
        isOpenClawDecisionError(error)
          ? error
          : new OpenClawDecisionError({
              reason: method === "config.patch" ? "save-failed" : "unavailable",
            }),
    });
    return yield* decodeUnknownJson(output).pipe(
      Effect.tapError((cause) =>
        Effect.logDebug("Failed to decode OpenClaw gateway JSON output", { reason: cause._tag }),
      ),
      Effect.mapError(() => new OpenClawDecisionError({ reason: "invalid-response" })),
    );
  });

  const readSnapshot = Effect.fn("OpenClawDecision.readSnapshot")(
    function* (profile: string) {
      const catalogRaw = yield* call(
        profile,
        "models.list",
        // preparedOnly prevents native provider inventory acquisition, unlike an ordinary catalog read.
        encodeModelsListParams({ preparedOnly: true, view: "all", includeDefaultModels: false }),
      ).pipe(Effect.flatMap(decodeCatalogResponse));

      const configRaw = yield* call(profile, "config.get").pipe(
        Effect.flatMap(decodeConfigResponse),
      );

      const hasDecisionModelsField = catalogRaw.decisionModels !== undefined;
      const decisionModels = (catalogRaw.decisionModels ?? []).map(
        ({ provider, id, name, pluginId }) => ({
          provider,
          id,
          name,
          pluginId,
        }),
      );
      const rawDecisionModel = configRaw.config.agents?.defaults?.decisionModel;
      const decisionModel =
        typeof rawDecisionModel === "string" && rawDecisionModel.length > 0
          ? rawDecisionModel
          : null;
      const configHash =
        typeof configRaw.hash === "string" && configRaw.hash.trim().length > 0
          ? configRaw.hash
          : null;
      const configValid = configRaw.valid !== false;
      const reloadMode = normalizeReloadMode(configRaw.config.gateway?.reload?.mode);
      const hasAppliedRevisionTracking = Boolean(
        configRaw.configRevisionHash && configRaw.appliedConfigHash,
      );
      const pendingRestart = Boolean(
        hasAppliedRevisionTracking && configRaw.configRevisionHash !== configRaw.appliedConfigHash,
      );
      const catalogFingerprint = computeCatalogFingerprint(decisionModels);
      const profileFingerprint = computeProfileFingerprint(profile, configRaw.path);

      let writeBlockedReason: OpenClawDecisionWriteBlockedReason | null = null;
      if (writesLocked) {
        writeBlockedReason = "managed-policy";
      } else if (!hasDecisionModelsField || !configValid || configHash === null) {
        writeBlockedReason = "unsupported-runtime";
      } else if (reloadMode === "restart") {
        writeBlockedReason = "restart-policy";
      }

      const catalog: OpenClawDecisionCatalog = {
        profile,
        decisionModel,
        decisionModels,
        configHash,
        catalogFingerprint,
        profileFingerprint,
        reloadMode,
        pendingRestart,
        writable: writeBlockedReason === null,
        writeBlockedReason,
      };

      const snapshot: InternalSnapshot = {
        catalog,
        hasDecisionModelsField,
        configValid,
        hasAppliedRevisionTracking,
      };
      return snapshot;
    },
    Effect.mapError((error) =>
      isOpenClawDecisionError(error)
        ? error
        : new OpenClawDecisionError({ reason: "invalid-response" }),
    ),
  );

  const read = Effect.fn("OpenClawDecision.read")(function* (
    input: typeof OpenClawDecisionInput.Type,
  ) {
    const { profile } = yield* decodeOpenClawDecisionInput(input).pipe(
      Effect.tapError((cause) =>
        Effect.logDebug("Invalid OpenClaw decision input", { reason: cause._tag }),
      ),
      Effect.mapError(() => new OpenClawDecisionError({ reason: "unavailable" })),
    );
    const snapshot = yield* readSnapshot(profile);
    return snapshot.catalog;
  }, lock.withPermits(1));

  const write = Effect.fn("OpenClawDecision.write")(function* (input: OpenClawDecisionWriteInput) {
    if (writesLocked) {
      return yield* new OpenClawDecisionError({ reason: "unauthorized" });
    }
    const decoded = yield* decodeOpenClawDecisionWriteInput(input).pipe(
      Effect.tapError((cause) =>
        Effect.logDebug("Invalid OpenClaw decision write input", { reason: cause._tag }),
      ),
      Effect.mapError(() => new OpenClawDecisionError({ reason: "wrong-profile" })),
    );
    if (decoded.profile !== decoded.expectedProfile) {
      return yield* new OpenClawDecisionError({ reason: "wrong-profile" });
    }
    if (decoded.decisionModel !== null && decoded.decisionModel.length === 0) {
      return yield* new OpenClawDecisionError({ reason: "invalid-model" });
    }

    const fresh = yield* readSnapshot(decoded.profile);
    if (!fresh.hasDecisionModelsField || !fresh.configValid || fresh.catalog.configHash === null) {
      return yield* new OpenClawDecisionError({ reason: "unsupported-runtime" });
    }
    if (fresh.catalog.profileFingerprint !== decoded.profileFingerprint) {
      return yield* new OpenClawDecisionError({ reason: "wrong-profile" });
    }
    if (fresh.catalog.reloadMode === "restart") {
      return yield* new OpenClawDecisionError({ reason: "restart-policy" });
    }
    if (fresh.catalog.configHash !== decoded.baseHash) {
      return yield* new OpenClawDecisionError({ reason: "stale-config" });
    }
    if (fresh.catalog.catalogFingerprint !== decoded.catalogFingerprint) {
      return yield* new OpenClawDecisionError({ reason: "stale-catalog" });
    }
    if (decoded.decisionModel !== null) {
      const isPublishedDecisionModel = fresh.catalog.decisionModels.some(
        (model) => `${model.provider}/${model.id}` === decoded.decisionModel,
      );
      if (!isPublishedDecisionModel) {
        return yield* new OpenClawDecisionError({ reason: "invalid-model" });
      }
    }

    // Structurally restrict mutation to agents.defaults.decisionModel only; response="summary" avoids echoing config.
    const patchRaw = encodeDecisionModelPatchRaw({
      agents: {
        defaults: {
          decisionModel: decoded.decisionModel,
        },
      },
    });
    const patchParams = encodeConfigPatchParams({
      raw: patchRaw,
      baseHash: decoded.baseHash,
      response: "summary",
    });

    const patchResult = yield* call(decoded.profile, "config.patch", patchParams).pipe(
      Effect.flatMap(decodeConfigPatchResponse),
      Effect.mapError((error) =>
        isOpenClawDecisionError(error)
          ? error
          : new OpenClawDecisionError({ reason: "invalid-response" }),
      ),
    );
    if (!patchResult.ok) {
      return yield* new OpenClawDecisionError({ reason: "save-failed" });
    }

    // Mandatory post-save readback to confirm persisted value and reload/restart state.
    const after = yield* readSnapshot(decoded.profile).pipe(
      Effect.tapError((cause) =>
        Effect.logWarning("OpenClaw decision post-save readback failed", {
          profile: decoded.profile,
          reason: cause.reason,
        }),
      ),
      Effect.mapError(() => new OpenClawDecisionError({ reason: "post-save-unverified" })),
    );
    if (after.catalog.decisionModel !== decoded.decisionModel) {
      return yield* new OpenClawDecisionError({ reason: "post-save-unverified" });
    }

    const requiresRestart =
      after.catalog.reloadMode === "off" ||
      after.catalog.pendingRestart ||
      patchResult.restartPending === true ||
      patchResult.sentinel?.payload?.stats?.requiresRestart === true ||
      (patchResult.restart !== undefined && patchResult.restart !== null);

    const applyState: OpenClawDecisionApplyState = requiresRestart
      ? "saved-restart-required"
      : patchResult.noop === true ||
          (after.hasAppliedRevisionTracking && !after.catalog.pendingRestart)
        ? "applied"
        : "saved-unverified-apply";

    return {
      catalog: after.catalog,
      applyState,
    };
  }, lock.withPermits(1));

  return OpenClawDecision.of({ read, write });
});

export const makeLayer = (options?: OpenClawDecisionOptions) =>
  Layer.effect(OpenClawDecision, make(options));
