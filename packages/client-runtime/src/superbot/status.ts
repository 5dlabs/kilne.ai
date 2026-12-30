import type { EnvironmentThreadShell } from "../state/models.ts";
import {
  connectionStatusText,
  type EnvironmentConnectionPresentation,
} from "../connection/index.ts";
import type {
  OrchestrationV2Run,
  ServerProvider,
  SourceControlDiscoveryResult,
  ThreadEntireTrailHandoff,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import { mSource, msg } from "gt-i18n";

export type StatusLevel =
  | "verified"
  | "configured"
  | "unverified"
  | "disconnected"
  | "error"
  | "not_configured";

export interface StatusReport {
  readonly level: StatusLevel;
  readonly summary: string;
  readonly evidence: ReadonlyArray<string>;
}

/** Provider checks are pushed every few minutes; older ones no longer describe the provider. */
export const PROVIDER_CHECK_STALE_MS = 10 * 60_000;

function disconnected(connection: EnvironmentConnectionPresentation): StatusReport | null {
  return connection.phase === "connected"
    ? null
    : {
        level: "disconnected",
        summary: mSource(msg("Environment is not connected, so nothing current can be checked.")),
        evidence: [`Connection: ${connectionStatusText(connection)}`],
      };
}

export interface ExecutionHarnessStatus {
  readonly configured: StatusReport;
  readonly lastExecution: StatusReport;
  readonly current: StatusReport;
}

type HarnessThread = Pick<
  EnvironmentThreadShell,
  "providerInstanceId" | "providerInstanceHistory" | "latestRun" | "runtime"
>;

/** The run records from thread detail; only these name the provider a run actually used. */
export type HarnessRun = Pick<OrchestrationV2Run, "id" | "providerInstanceId">;

/**
 * Provider identity comes only from the run record; `providerInstanceHistory` is first-use order.
 * Clients get no idle transport heartbeat, so only an in-progress turn can verify a connection.
 */
export function executionHarnessStatus(input: {
  readonly connection: EnvironmentConnectionPresentation;
  readonly nowMs: number;
  readonly thread: HarnessThread;
  /** Null while thread detail has not loaded. */
  readonly runs: ReadonlyArray<HarnessRun> | null;
  readonly provider: ServerProvider | undefined;
}): ExecutionHarnessStatus {
  const { provider, thread } = input;
  const name = provider
    ? `${provider.displayName ?? provider.instanceId} (${provider.driver})`
    : thread.providerInstanceId;
  const checkAgeMs = provider ? input.nowMs - Date.parse(provider.checkedAt) : Number.NaN;
  const checkFuture = checkAgeMs < 0;
  const checkStale = !(checkAgeMs >= 0 && checkAgeMs <= PROVIDER_CHECK_STALE_MS);
  const configured: StatusReport = !provider
    ? {
        level: "not_configured",
        summary: mSource(
          msg`Provider instance ${{ instanceId: thread.providerInstanceId }} is not configured on this environment.`,
        ),
        evidence: [],
      }
    : {
        level:
          !provider.enabled || provider.status === "disabled"
            ? "not_configured"
            : provider.status === "error"
              ? "error"
              : "configured",
        summary:
          !provider.enabled || provider.status === "disabled"
            ? mSource(msg`${{ name }} is disabled.`)
            : provider.status === "error"
              ? `${name}: ${provider.message ?? "provider check failed"}`
              : mSource(msg`Configured Kilne Harness: ${{ name }}.`),
        evidence: [
          `Provider check: ${provider.status} at ${provider.checkedAt}${checkFuture ? " (future-dated)" : checkStale ? " (stale)" : ""}`,
          `Sign-in: ${provider.auth.status}`,
          `Version: ${provider.installedVersion ?? provider.version ?? "unknown"}`,
        ],
      };

  const run = thread.latestRun;
  const ranOn =
    run === null
      ? null
      : (input.runs?.find((entry) => entry.id === run.runId)?.providerInstanceId ?? null);
  const lastExecution: StatusReport =
    run === null
      ? {
          level: "unverified",
          summary: mSource(msg("No run has been observed for this chat.")),
          evidence: [],
        }
      : {
          level: run.status === "failed" ? "error" : "unverified",
          summary:
            ranOn !== null && ranOn !== thread.providerInstanceId
              ? mSource(
                  msg`Last run (${{ status: run.status }}) used ${{ ranOn }}, not the configured ${{ configured: thread.providerInstanceId }}.`,
                )
              : run.completedAt
                ? mSource(
                    msg`Last run ${{ status: run.status }} at ${{ completedAt: run.completedAt }}. This is history, not a live connection.`,
                  )
                : mSource(
                    msg`Last run ${{ status: run.status }}. This is history, not a live connection.`,
                  ),
          evidence: [
            `Run: ${run.runId}`,
            `Ran on: ${ranOn ?? "unknown (run record not loaded)"}`,
            ...(thread.providerInstanceHistory.length > 0
              ? [`Providers used in this chat: ${thread.providerInstanceHistory.join(", ")}`]
              : []),
            ...(run.startedAt ? [`Started: ${run.startedAt}`] : []),
            ...(thread.runtime?.lastError ? [`Error: ${thread.runtime.lastError}`] : []),
          ],
        };

  const current = ((): StatusReport => {
    const offline = disconnected(input.connection);
    if (offline) return offline;
    if (configured.level !== "configured") return configured;
    const runtime = thread.runtime;
    const activity = runtime?.activeRunId && runtime.lastError === null ? runtime.status : null;
    if (activity === "preparing" || activity === "queued" || activity === "starting")
      return {
        level: "unverified",
        summary: mSource(msg`Run is ${{ activity }}; the provider has not started a turn yet.`),
        evidence: [],
      };
    if ((activity !== "running" && activity !== "waiting") || run?.turnEnded)
      return {
        level: "unverified",
        summary: mSource(
          msg(
            "No turn is in progress. T3 reports no provider connection between runs, so it cannot be verified now.",
          ),
        ),
        evidence: [],
      };
    const activeRunId = runtime?.activeRunId;
    if (run === null || run.runId !== activeRunId)
      return {
        level: "unverified",
        summary: mSource(
          msg("The active run is not the latest run, so its state cannot be attributed."),
        ),
        evidence: [`Active run: ${activeRunId}`, `Latest run: ${run?.runId ?? "none"}`],
      };
    if (ranOn === null)
      return {
        level: "unverified",
        summary: mSource(msg`A turn is ${{ activity }}, but the provider it runs on is unknown.`),
        evidence: [`Active run: ${activeRunId}`],
      };
    if (ranOn !== thread.providerInstanceId)
      return {
        level: "unverified",
        summary: mSource(
          msg`A turn is ${{ activity }} on ${{ ranOn }}, not the configured provider.`,
        ),
        evidence: [`Active run: ${activeRunId}`],
      };
    if (run.status !== "running" && run.status !== "waiting")
      return {
        level: "unverified",
        summary: mSource(msg`The latest run record reports ${{ status: run.status }}.`),
        evidence: [`Active run: ${activeRunId}`],
      };
    const missing = [
      provider?.instanceId !== ranOn || provider.status !== "ready" || !provider.installed
        ? "a ready provider check"
        : null,
      checkStale ? "a recent provider check" : null,
      provider?.auth.status !== "authenticated" ? "a confirmed sign-in" : null,
    ].filter((entry) => entry !== null);
    return missing.length > 0
      ? {
          level: "unverified",
          summary: mSource(
            msg`A turn is ${{ activity }}, but this lacks ${{ missing: missing.join(", ") }}.`,
          ),
          evidence: [],
        }
      : {
          level: "verified",
          summary:
            activity === "waiting"
              ? mSource(msg`${{ name }} is waiting for input in a turn now.`)
              : mSource(msg`${{ name }} is running a turn now.`),
          evidence: [`Active run: ${activeRunId} on ${ranOn}`, "As of the server's latest update."],
        };
  })();
  return { configured, lastExecution, current };
}

/** The Entire CLI reporting a sign-in proves neither server reachability nor that a run was recorded. */
export function entireTrailStatus(input: {
  readonly connection: EnvironmentConnectionPresentation;
  readonly discovery: SourceControlDiscoveryResult | null;
  readonly error: string | null;
}): StatusReport {
  const offline = disconnected(input.connection);
  if (offline) return offline;
  if (input.error)
    return {
      level: "unverified",
      summary: mSource(msg("Could not check Entire.")),
      evidence: [input.error],
    };
  if (!input.discovery)
    return { level: "unverified", summary: mSource(msg("Checking Entire…")), evidence: [] };
  const entire = input.discovery.sourceControlProviders.find((item) => item.kind === "entire");
  if (!entire || entire.status === "missing")
    return {
      level: "not_configured",
      summary: mSource(msg("Entire CLI is not installed on this environment.")),
      evidence: entire ? [entire.installHint] : [],
    };
  const account = Option.getOrNull(entire.auth.account);
  const evidence = [
    `CLI: ${Option.getOrElse(entire.version, () => "version unknown")}`,
    `Sign-in: ${entire.auth.status}${account ? ` as ${account}` : ""}`,
    "Entire server reachability and per-run trail capture are not checked here.",
  ];
  switch (entire.auth.status) {
    case "authenticated":
      return {
        level: "configured",
        summary: mSource(msg("Entire CLI reports a signed-in account.")),
        evidence,
      };
    case "unauthenticated":
      return {
        level: "not_configured",
        summary: mSource(msg("Entire CLI reports no signed-in account.")),
        evidence,
      };
    case "unknown":
      return {
        level: "unverified",
        summary: mSource(msg("Entire CLI is installed; sign-in is unknown.")),
        evidence,
      };
  }
}

export function entireTrailHandoffLabel(
  handoff: ThreadEntireTrailHandoff | null | undefined,
): string | null {
  switch (handoff?.status) {
    case "requested":
      return mSource(msg`Handing off ${{ branch: handoff.branch }} to an Entire Trail`);
    case "started":
      return mSource(
        msg`Handed off ${{ branch: handoff.branch }} to Entire; Trail not yet confirmed`,
      );
    case "verified":
      return mSource(msg`Handed off to Entire Trail #${{ trailNumber: handoff.trailNumber }}`);
    case "failed":
      return mSource(msg`Entire handoff failed: ${{ reason: handoff.reason }}`);
    case undefined:
      return null;
  }
}
