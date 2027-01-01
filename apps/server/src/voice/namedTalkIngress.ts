import type { AuthSessionId, IsoDateTime } from "@t3tools/contracts";
import * as Config from "effect/Config";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Semaphore from "effect/Semaphore";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import { temporaryTalkRoutes } from "./temporaryTalkRoute.ts";
import {
  CLOUD_ENDPOINT_CONFIRMED_ORIGIN,
  CLOUD_ENDPOINT_RUNTIME_CONFIG,
  CLOUD_LINK_REVOKED,
  CLOUD_LINKED_USER_ID,
  decodeConfirmedOrigin,
  decodeRuntimeConfig,
} from "../cloud/config.ts";
import { managedEndpointRuntimeConfigsMatch } from "../cloud/linkChecks.ts";
import type * as CloudManagedEndpointRuntime from "../cloud/ManagedEndpointRuntime.ts";
import {
  type CloudConnectNamedTalkIngressEvidence,
  decodeDevNamedTalkPairedGrant,
  decodeDevNamedTalkPairingOptIn,
  decodeDevNamedTalkPendingEnrollment,
  decodeDevNamedTalkPreApproval,
  decodeDevNamedTalkProxyIngressConfig,
  type DevNamedTalkPairedGrant,
  devNamedTalkPairedGrantSecretKey,
  type DevNamedTalkPairingOptIn,
  devNamedTalkPairingOptInSecretKey,
  type DevNamedTalkPendingEnrollment,
  devNamedTalkPendingEnrollmentSecretKey,
  type DevNamedTalkPreApproval,
  devNamedTalkPreApprovalSecretKey,
  type DevNamedTalkProxyIngressConfig,
  DEV_NAMED_TALK_PROXY_INGRESS_SECRET_KEY,
  isLoopbackHostname,
} from "./NamedLiveKitTalk.ts";

const INACTIVE_CLOUD_INGRESS: CloudConnectNamedTalkIngressEvidence = {
  linkActive: false,
  confirmedOriginMatches: false,
  connectorRunning: false,
  connectorReadyConnections: null,
  connectorHostname: null,
};

const TEXT_ENCODER = new TextEncoder();
const TEXT_DECODER = new TextDecoder();

interface RefCountedGate {
  readonly gate: Semaphore.Semaphore;
  pending: number;
}

const sessionStateGatesByStore = new WeakMap<
  ServerSecretStore.ServerSecretStore["Service"],
  Map<AuthSessionId, RefCountedGate>
>();

const pairingOptInGatesByStore = new WeakMap<
  ServerSecretStore.ServerSecretStore["Service"],
  Map<string, RefCountedGate>
>();

const withKeyedStoreLock = <K, A, E, R>(
  gatesByStore: WeakMap<ServerSecretStore.ServerSecretStore["Service"], Map<K, RefCountedGate>>,
  secretStore: ServerSecretStore.ServerSecretStore["Service"],
  key: K,
  effect: Effect.Effect<A, E, R>,
): Effect.Effect<A, E, R> =>
  Effect.suspend(() => {
    let gates = gatesByStore.get(secretStore);
    if (gates === undefined) {
      gates = new Map<K, RefCountedGate>();
      gatesByStore.set(secretStore, gates);
    }
    const storeGates = gates;
    const held = storeGates.get(key);
    const entry = held ?? { gate: Semaphore.makeUnsafe(1), pending: 0 };
    if (held === undefined) {
      storeGates.set(key, entry);
    }
    entry.pending += 1;
    return entry.gate
      .withPermits(1)(effect)
      .pipe(
        Effect.ensuring(
          Effect.sync(() => {
            entry.pending -= 1;
            if (entry.pending === 0) {
              storeGates.delete(key);
            }
          }),
        ),
      );
  });

/**
 * Serializes all Named Talk enrollment, approval, revocation, ticket-minting, and paired-grant
 * state transitions for a given `(secretStore, sessionId)` so concurrent operations cannot
 * interleave, duplicate-consume pre-approval/pending records, or resurrect revoked grants.
 */
export const withNamedTalkSessionLock = <A, E, R>(
  secretStore: ServerSecretStore.ServerSecretStore["Service"],
  sessionId: AuthSessionId,
  effect: Effect.Effect<A, E, R>,
): Effect.Effect<A, E, R> =>
  withKeyedStoreLock(sessionStateGatesByStore, secretStore, sessionId, effect);

/**
 * Serializes pairing opt-in read/consume/remove operations for a given `(secretStore, pairingLinkId)`.
 */
const withNamedTalkPairingOptInLock = <A, E, R>(
  secretStore: ServerSecretStore.ServerSecretStore["Service"],
  pairingLinkId: string,
  effect: Effect.Effect<A, E, R>,
): Effect.Effect<A, E, R> =>
  withKeyedStoreLock(pairingOptInGatesByStore, secretStore, pairingLinkId, effect);

export type NamedTalkSecretReadResult<A> =
  | { readonly status: "missing" }
  | { readonly status: "present"; readonly value: A }
  | { readonly status: "corrupt" };

const readStrictSecretState = <A>(
  secretStore: ServerSecretStore.ServerSecretStore["Service"],
  key: string,
  decode: (raw: string) => A | null,
): Effect.Effect<NamedTalkSecretReadResult<A>, ServerSecretStore.SecretStoreError> =>
  secretStore.get(key).pipe(
    Effect.map((rawBytes): NamedTalkSecretReadResult<A> => {
      if (Option.isNone(rawBytes)) {
        return { status: "missing" };
      }
      const decoded = decode(TEXT_DECODER.decode(rawBytes.value));
      return decoded !== null ? { status: "present", value: decoded } : { status: "corrupt" };
    }),
  );

export const readCloudConnectNamedTalkIngressEvidence = Effect.fn(
  "namedTalkIngress.readCloudConnectNamedTalkIngressEvidence",
)(function* (
  secretStore: Option.Option<ServerSecretStore.ServerSecretStore["Service"]>,
  managedEndpointRuntime: Option.Option<
    CloudManagedEndpointRuntime.CloudManagedEndpointRuntime["Service"]
  >,
) {
  if (Option.isNone(secretStore) || Option.isNone(managedEndpointRuntime)) {
    return INACTIVE_CLOUD_INGRESS;
  }
  const [linkedUserId, linkRevoked, runtimeBytes, confirmedBytes, connector] = yield* Effect.all([
    secretStore.value.get(CLOUD_LINKED_USER_ID).pipe(Effect.orElseSucceed(() => Option.none())),
    secretStore.value.get(CLOUD_LINK_REVOKED).pipe(Effect.orElseSucceed(() => Option.none())),
    secretStore.value
      .get(CLOUD_ENDPOINT_RUNTIME_CONFIG)
      .pipe(Effect.orElseSucceed(() => Option.none())),
    secretStore.value
      .get(CLOUD_ENDPOINT_CONFIRMED_ORIGIN)
      .pipe(Effect.orElseSucceed(() => Option.none())),
    managedEndpointRuntime.value.inspectConnector.pipe(Effect.orElseSucceed(() => null)),
  ]);
  const decodeText = (bytes: Uint8Array) => TEXT_DECODER.decode(bytes).trim();
  const hasLinkedUser = Option.isSome(linkedUserId) && decodeText(linkedUserId.value).length > 0;
  const isRevoked = Option.isSome(linkRevoked) && decodeText(linkRevoked.value) === "true";
  const runtimeConfig = Option.isSome(runtimeBytes)
    ? Option.getOrNull(decodeRuntimeConfig(decodeText(runtimeBytes.value)))
    : null;
  const confirmedMarker = Option.isSome(confirmedBytes)
    ? Option.getOrNull(decodeConfirmedOrigin(decodeText(confirmedBytes.value)))
    : null;
  const linkActive =
    hasLinkedUser &&
    !isRevoked &&
    runtimeConfig !== null &&
    runtimeConfig.providerKind === "cloudflare_tunnel";
  const confirmedOriginMatches =
    linkActive &&
    runtimeConfig !== null &&
    confirmedMarker !== null &&
    managedEndpointRuntimeConfigsMatch(confirmedMarker.config, runtimeConfig) &&
    isLoopbackHostname(confirmedMarker.origin.localHttpHost);
  return {
    linkedOwnerId:
      linkActive && Option.isSome(linkedUserId) ? decodeText(linkedUserId.value) : undefined,
    linkActive,
    confirmedOriginMatches,
    connectorRunning: connector !== null,
    connectorReadyConnections: connector?.readyConnections ?? null,
    connectorHostname: connector?.hostname ?? null,
  } satisfies CloudConnectNamedTalkIngressEvidence;
});

export const readDevNamedTalkProxyIngressConfig = Effect.fn(
  "namedTalkIngress.readDevNamedTalkProxyIngressConfig",
)(function* (
  secretStore: Option.Option<ServerSecretStore.ServerSecretStore["Service"]>,
  configProvider?: ConfigProvider.ConfigProvider,
) {
  const temporaryIngress = temporaryTalkRoutes.activeIngress();
  if (temporaryIngress !== null) return temporaryIngress;
  if (Option.isSome(secretStore)) {
    const rawBytes = yield* secretStore.value
      .get(DEV_NAMED_TALK_PROXY_INGRESS_SECRET_KEY)
      .pipe(Effect.orElseSucceed(() => Option.none()));
    if (Option.isSome(rawBytes)) {
      const parsed = decodeDevNamedTalkProxyIngressConfig(TEXT_DECODER.decode(rawBytes.value));
      if (parsed !== null) {
        return parsed;
      }
    }
  }
  const provider = configProvider ?? ConfigProvider.fromEnv();
  const [allowedHostRaw, sha256Raw] = yield* Effect.all([
    Config.String("T3_DEV_NAMED_TALK_INGRESS_ALLOWED_HOST").pipe(
      Config.withDefault(""),
      Effect.provideService(ConfigProvider.ConfigProvider, provider),
      Effect.orElseSucceed(() => ""),
    ),
    Config.String("T3_DEV_NAMED_TALK_INGRESS_ATTESTATION_SHA256").pipe(
      Config.withDefault(""),
      Effect.provideService(ConfigProvider.ConfigProvider, provider),
      Effect.orElseSucceed(() => ""),
    ),
  ]);
  const allowedHosts = allowedHostRaw
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
  const sha256 = sha256Raw.trim();
  if (allowedHosts.length === 0 || sha256 === "") {
    return null;
  }
  return {
    version: 1,
    allowedHosts: allowedHosts as [string, ...Array<string>],
    ingressAttestationSha256: sha256,
  } satisfies DevNamedTalkProxyIngressConfig;
});

export const readDevNamedTalkPairedGrantState = (
  secretStore: ServerSecretStore.ServerSecretStore["Service"],
  sessionId: AuthSessionId,
): Effect.Effect<
  NamedTalkSecretReadResult<DevNamedTalkPairedGrant>,
  ServerSecretStore.SecretStoreError
> =>
  readStrictSecretState(
    secretStore,
    devNamedTalkPairedGrantSecretKey(sessionId),
    decodeDevNamedTalkPairedGrant,
  );

export const readDevNamedTalkPairedGrant = Effect.fn(
  "namedTalkIngress.readDevNamedTalkPairedGrant",
)(function* (
  secretStore: Option.Option<ServerSecretStore.ServerSecretStore["Service"]>,
  sessionId: AuthSessionId,
) {
  if (Option.isNone(secretStore)) {
    return null;
  }
  const rawBytes = yield* secretStore.value
    .get(devNamedTalkPairedGrantSecretKey(sessionId))
    .pipe(Effect.orElseSucceed(() => Option.none()));
  if (Option.isNone(rawBytes)) {
    return null;
  }
  return decodeDevNamedTalkPairedGrant(TEXT_DECODER.decode(rawBytes.value));
});

export const writeDevNamedTalkPairedGrant = (
  secretStore: ServerSecretStore.ServerSecretStore["Service"],
  grant: DevNamedTalkPairedGrant,
) =>
  secretStore.set(
    devNamedTalkPairedGrantSecretKey(grant.sessionId),
    TEXT_ENCODER.encode(JSON.stringify(grant)),
  );

const removeDevNamedTalkPairedGrantStrict = (
  secretStore: ServerSecretStore.ServerSecretStore["Service"],
  sessionId: AuthSessionId,
) => secretStore.remove(devNamedTalkPairedGrantSecretKey(sessionId));

export const writeDevNamedTalkPairingOptIn = (
  secretStore: ServerSecretStore.ServerSecretStore["Service"],
  optIn: DevNamedTalkPairingOptIn,
) =>
  withNamedTalkPairingOptInLock(
    secretStore,
    optIn.pairingLinkId,
    secretStore.set(
      devNamedTalkPairingOptInSecretKey(optIn.pairingLinkId),
      TEXT_ENCODER.encode(JSON.stringify(optIn)),
    ),
  );

export const removeDevNamedTalkPairingOptIn = (
  secretStore: ServerSecretStore.ServerSecretStore["Service"],
  pairingLinkId: string,
) =>
  withNamedTalkPairingOptInLock(
    secretStore,
    pairingLinkId,
    secretStore.remove(devNamedTalkPairingOptInSecretKey(pairingLinkId)).pipe(Effect.ignore),
  );

/**
 * Atomically reads and removes a pairing opt-in marker so it can never be consumed twice.
 */
export const consumeDevNamedTalkPairingOptIn = (
  secretStore: ServerSecretStore.ServerSecretStore["Service"],
  pairingLinkId: string,
): Effect.Effect<DevNamedTalkPairingOptIn | null, ServerSecretStore.SecretStoreError> =>
  withNamedTalkPairingOptInLock(
    secretStore,
    pairingLinkId,
    Effect.gen(function* () {
      const state = yield* readStrictSecretState(
        secretStore,
        devNamedTalkPairingOptInSecretKey(pairingLinkId),
        decodeDevNamedTalkPairingOptIn,
      );
      if (state.status !== "missing") {
        yield* secretStore.remove(devNamedTalkPairingOptInSecretKey(pairingLinkId));
      }
      return state.status === "present" ? state.value : null;
    }),
  );

export const readDevNamedTalkPreApprovalState = (
  secretStore: ServerSecretStore.ServerSecretStore["Service"],
  sessionId: AuthSessionId,
): Effect.Effect<
  NamedTalkSecretReadResult<DevNamedTalkPreApproval>,
  ServerSecretStore.SecretStoreError
> =>
  readStrictSecretState(
    secretStore,
    devNamedTalkPreApprovalSecretKey(sessionId),
    decodeDevNamedTalkPreApproval,
  );

export const writeDevNamedTalkPreApproval = (
  secretStore: ServerSecretStore.ServerSecretStore["Service"],
  preApproval: DevNamedTalkPreApproval,
) =>
  secretStore.set(
    devNamedTalkPreApprovalSecretKey(preApproval.sessionId),
    TEXT_ENCODER.encode(JSON.stringify(preApproval)),
  );

export const removeDevNamedTalkPreApprovalStrict = (
  secretStore: ServerSecretStore.ServerSecretStore["Service"],
  sessionId: AuthSessionId,
) => secretStore.remove(devNamedTalkPreApprovalSecretKey(sessionId));

export const readDevNamedTalkPendingEnrollmentState = (
  secretStore: ServerSecretStore.ServerSecretStore["Service"],
  sessionId: AuthSessionId,
): Effect.Effect<
  NamedTalkSecretReadResult<DevNamedTalkPendingEnrollment>,
  ServerSecretStore.SecretStoreError
> =>
  readStrictSecretState(
    secretStore,
    devNamedTalkPendingEnrollmentSecretKey(sessionId),
    decodeDevNamedTalkPendingEnrollment,
  );

export const readDevNamedTalkPendingEnrollment = (
  secretStore: ServerSecretStore.ServerSecretStore["Service"],
  sessionId: AuthSessionId,
): Effect.Effect<DevNamedTalkPendingEnrollment | null> =>
  secretStore.get(devNamedTalkPendingEnrollmentSecretKey(sessionId)).pipe(
    Effect.orElseSucceed(() => Option.none()),
    Effect.map((rawBytes) =>
      Option.isSome(rawBytes)
        ? decodeDevNamedTalkPendingEnrollment(TEXT_DECODER.decode(rawBytes.value))
        : null,
    ),
  );

export const writeDevNamedTalkPendingEnrollment = (
  secretStore: ServerSecretStore.ServerSecretStore["Service"],
  pending: DevNamedTalkPendingEnrollment,
) =>
  secretStore.set(
    devNamedTalkPendingEnrollmentSecretKey(pending.sessionId),
    TEXT_ENCODER.encode(JSON.stringify(pending)),
  );

export const removeDevNamedTalkPendingEnrollmentStrict = (
  secretStore: ServerSecretStore.ServerSecretStore["Service"],
  sessionId: AuthSessionId,
) => secretStore.remove(devNamedTalkPendingEnrollmentSecretKey(sessionId));

/**
 * Revokes any active Named Talk paired grant and removes pending/pre-approved enrollment records
 * for the given session. Caller MUST already hold `withNamedTalkSessionLock(secretStore, sessionId)`.
 * Propagates `SecretStoreError` so revocation never fails open or silently reports success.
 */
export const revokeDevNamedTalkStateForSessionUnlocked = Effect.fn(
  "namedTalkIngress.revokeDevNamedTalkStateForSessionUnlocked",
)(function* (
  secretStore: ServerSecretStore.ServerSecretStore["Service"],
  sessionId: AuthSessionId,
  revokedAt: IsoDateTime,
) {
  const [grantState, pendingState, preApprovalState] = yield* Effect.all([
    readDevNamedTalkPairedGrantState(secretStore, sessionId),
    readDevNamedTalkPendingEnrollmentState(secretStore, sessionId),
    readDevNamedTalkPreApprovalState(secretStore, sessionId),
  ]);
  let changed = false;
  if (grantState.status === "present") {
    if (grantState.value.revokedAt === undefined || grantState.value.revokedAt === null) {
      yield* writeDevNamedTalkPairedGrant(secretStore, {
        ...grantState.value,
        revokedAt,
      });
      changed = true;
    }
  } else if (grantState.status === "corrupt") {
    yield* removeDevNamedTalkPairedGrantStrict(secretStore, sessionId);
    changed = true;
  }
  if (pendingState.status !== "missing") {
    yield* removeDevNamedTalkPendingEnrollmentStrict(secretStore, sessionId);
    changed = true;
  }
  if (preApprovalState.status !== "missing") {
    yield* removeDevNamedTalkPreApprovalStrict(secretStore, sessionId);
    changed = true;
  }
  return changed;
});

/**
 * Serialized, fail-closed revocation of all Named Talk state for a session. Returns `true` if any
 * active grant, corrupt grant file, pending enrollment, or pre-approval was revoked/removed.
 */
export const revokeDevNamedTalkStateForSession = (
  secretStore: ServerSecretStore.ServerSecretStore["Service"],
  sessionId: AuthSessionId,
  revokedAt: IsoDateTime,
): Effect.Effect<boolean, ServerSecretStore.SecretStoreError> =>
  withNamedTalkSessionLock(
    secretStore,
    sessionId,
    revokeDevNamedTalkStateForSessionUnlocked(secretStore, sessionId, revokedAt),
  );
