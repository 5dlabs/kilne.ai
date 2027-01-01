import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ProviderInstanceConfig } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import { readCodexSetupMode } from "@t3tools/client-runtime/provider-instance-settings";

export interface ProviderEnvironmentOptionLike {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly pinned?: boolean;
}

function compareProviderEnvironmentBaseOrder(
  left: ProviderEnvironmentOptionLike,
  right: ProviderEnvironmentOptionLike,
  primaryEnvironmentId: EnvironmentId | null,
): number {
  const leftIsPrimary = left.environmentId === primaryEnvironmentId;
  const rightIsPrimary = right.environmentId === primaryEnvironmentId;
  if (leftIsPrimary !== rightIsPrimary) {
    return leftIsPrimary ? -1 : 1;
  }
  return (
    left.label.localeCompare(right.label) ||
    String(left.environmentId).localeCompare(String(right.environmentId))
  );
}

export function buildProviderEnvironmentOptions<T extends ProviderEnvironmentOptionLike>(
  environments: ReadonlyArray<T>,
  primaryEnvironmentId: EnvironmentId | null,
  environmentIds?: readonly EnvironmentId[],
): ReadonlyArray<T> {
  const allowed = environmentIds ? new Set(environmentIds) : null;
  return environments
    .filter((environment) => !allowed || allowed.has(environment.environmentId))
    .toSorted((left, right) => {
      const leftPinned = left.pinned === true;
      const rightPinned = right.pinned === true;
      if (leftPinned !== rightPinned) {
        return leftPinned ? -1 : 1;
      }
      return compareProviderEnvironmentBaseOrder(left, right, primaryEnvironmentId);
    });
}

export function resolveSelectedProviderEnvironmentId(
  environments: ReadonlyArray<ProviderEnvironmentOptionLike>,
  selectedEnvironmentId: EnvironmentId | null,
  primaryEnvironmentId: EnvironmentId | null,
): EnvironmentId | null {
  if (
    selectedEnvironmentId !== null &&
    environments.some((environment) => environment.environmentId === selectedEnvironmentId)
  ) {
    return selectedEnvironmentId;
  }
  if (
    primaryEnvironmentId !== null &&
    environments.some((environment) => environment.environmentId === primaryEnvironmentId)
  ) {
    return primaryEnvironmentId;
  }
  return (
    environments.toSorted((left, right) =>
      compareProviderEnvironmentBaseOrder(left, right, primaryEnvironmentId),
    )[0]?.environmentId ?? null
  );
}

function readConfiguredBinaryPath(config: unknown): string {
  if (config === null || typeof config !== "object" || !("binaryPath" in config)) return "";
  return typeof config.binaryPath === "string" ? config.binaryPath.trim() : "";
}

/**
 * Returns true when an existing-mode Codex instance with no custom binary path
 * failed its post-enable probe because `codex` is not installed, so Kilne
 * should adopt managed mode to auto-install and launch ChatGPT sign-in.
 */
export function shouldAdoptManagedCodexAfterEnable(input: {
  readonly instance: ProviderInstanceConfig;
  readonly liveProvider: Pick<ServerProvider, "enabled" | "installed" | "status"> | undefined;
}): boolean {
  if (input.instance.driver !== "codex") return false;
  if (readCodexSetupMode(input.instance.config) !== "existing") return false;
  const binaryPath = readConfiguredBinaryPath(input.instance.config);
  if (binaryPath !== "" && binaryPath !== "codex") return false;
  return (
    input.liveProvider?.enabled === true &&
    input.liveProvider.installed === false &&
    input.liveProvider.status === "error"
  );
}

/**
 * Returns true when a pending post-enable Codex probe has settled without
 * needing automatic managed-mode adoption (for example, Codex is installed or
 * a custom binaryPath failed probing).
 */
export function shouldClearCodexEnableProbe(input: {
  readonly instance: ProviderInstanceConfig;
  readonly liveProvider: Pick<ServerProvider, "enabled" | "installed" | "status"> | undefined;
}): boolean {
  if (input.instance.driver !== "codex") return true;
  if (readCodexSetupMode(input.instance.config) !== "existing") return true;
  if (input.liveProvider?.enabled !== true) return false;
  if (!input.liveProvider.installed && input.liveProvider.status === "warning") return false;
  return !shouldAdoptManagedCodexAfterEnable(input);
}

/**
 * Starts managed Codex setup only once the managed provider snapshot confirms
 * it can install and is not already authenticated.
 */
export function shouldStartManagedCodexSetup(
  liveProvider: Pick<ServerProvider, "auth" | "setup"> | undefined,
): boolean {
  return (
    liveProvider?.setup?.canInstall === true &&
    liveProvider.auth.status !== "unknown" &&
    liveProvider.auth.status !== "authenticated"
  );
}

export function withManagedCodexSetup(instance: ProviderInstanceConfig): ProviderInstanceConfig {
  return {
    ...instance,
    enabled: true,
    config: {
      ...(instance.config !== null && typeof instance.config === "object" ? instance.config : {}),
      enabled: true,
      setupMode: "managed",
    },
  };
}
