import {
  type AnkraRepository,
  type EnvironmentId,
  type RepositoryIdentity,
  WS_METHODS,
  normalizeAnkraPipelineStatus,
} from "@t3tools/contracts";
import { parseGitHubSlugFromRemoteUrl } from "@t3tools/shared/ankraPipeline";
import * as Effect from "effect/Effect";
import { Atom, type AtomRegistry } from "effect/reactivity";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import { createEnvironmentRpcCommand, createEnvironmentRpcQueryAtomFamily } from "./runtime.ts";

export const ANKRA_ACTIVE_POLL_INTERVAL_MS = 5_000;
export const ANKRA_IDLE_POLL_INTERVAL_MS = 30_000;

export interface AnkraProjectMatchInput {
  readonly repositoryIdentity?:
    | Pick<RepositoryIdentity, "locator" | "origin" | "owner" | "name">
    | null
    | undefined;
}

export function isAnkraPipelineRunActive(status: string | null | undefined): boolean {
  const normalized = normalizeAnkraPipelineStatus(status);
  return normalized === "queued" || normalized === "running";
}

export function ankraRunPollingIntervalMs(status: string | null | undefined): number {
  return isAnkraPipelineRunActive(status)
    ? ANKRA_ACTIVE_POLL_INTERVAL_MS
    : ANKRA_IDLE_POLL_INTERVAL_MS;
}

function extractProjectGitHubSlug(
  project: AnkraProjectMatchInput | null | undefined,
): { readonly owner: string; readonly name: string } | null {
  const identity = project?.repositoryIdentity;
  if (!identity) return null;

  const candidates = [identity.origin?.remoteUrl, identity.locator.remoteUrl];
  for (const remoteUrl of candidates) {
    if (!remoteUrl) continue;
    const slug = parseGitHubSlugFromRemoteUrl(remoteUrl);
    if (slug !== null) return slug;
  }

  if (identity.owner && identity.name) {
    return { owner: identity.owner, name: identity.name };
  }
  return null;
}

export function matchAnkraRepositoryToProject(
  repositories: ReadonlyArray<AnkraRepository>,
  project: AnkraProjectMatchInput | null | undefined,
): AnkraRepository | null {
  const slug = extractProjectGitHubSlug(project);
  if (slug === null) return null;

  const targetOwner = slug.owner.toLowerCase();
  const targetName = slug.name.toLowerCase();
  return (
    repositories.find(
      (repo) => repo.owner.toLowerCase() === targetOwner && repo.name.toLowerCase() === targetName,
    ) ?? null
  );
}

function repoRevisionKey(environmentId: EnvironmentId, repositoryId: string): string {
  return `${environmentId}\n${repositoryId}`;
}

export function createAnkraPipelineEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  const environmentRevisionById = Atom.family((environmentId: EnvironmentId) =>
    Atom.make(0).pipe(Atom.withLabel(`environment-data:ankra:env-rev:${environmentId}`)),
  );
  const repoRevisionByKey = Atom.family((key: string) =>
    Atom.make(0).pipe(Atom.withLabel(`environment-data:ankra:repo-rev:${key}`)),
  );

  const bumpRevisions = (
    registry: AtomRegistry.AtomRegistry,
    environmentId: EnvironmentId,
    repositoryId: string,
  ) =>
    Effect.sync(() => {
      registry.update(
        repoRevisionByKey(repoRevisionKey(environmentId, repositoryId)),
        (n) => n + 1,
      );
      registry.update(environmentRevisionById(environmentId), (n) => n + 1);
    });

  return {
    listRepositories: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:ankra:list-repositories",
      tag: WS_METHODS.ankraListRepositories,
      staleTimeMs: 15_000,
      revalidateOnRemount: true,
      refreshTrigger: ({ environmentId }) => environmentRevisionById(environmentId),
    }),
    listRuns: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:ankra:list-runs",
      tag: WS_METHODS.ankraListRuns,
      staleTimeMs: 5_000,
      revalidateOnRemount: true,
      refreshTrigger: ({ environmentId, input }) =>
        repoRevisionByKey(repoRevisionKey(environmentId, input.repositoryId)),
    }),
    getRun: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:ankra:get-run",
      tag: WS_METHODS.ankraGetRun,
      staleTimeMs: 3_000,
      revalidateOnRemount: true,
      refreshTrigger: ({ environmentId, input }) =>
        repoRevisionByKey(repoRevisionKey(environmentId, input.repositoryId)),
    }),
    getStepLogs: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:ankra:get-step-logs",
      tag: WS_METHODS.ankraGetStepLogs,
      staleTimeMs: 2_000,
      revalidateOnRemount: true,
      refreshTrigger: ({ environmentId, input }) =>
        repoRevisionByKey(repoRevisionKey(environmentId, input.repositoryId)),
    }),
    getRunExtras: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:ankra:get-run-extras",
      tag: WS_METHODS.ankraGetRunExtras,
      staleTimeMs: 10_000,
      revalidateOnRemount: true,
      refreshTrigger: ({ environmentId, input }) =>
        repoRevisionByKey(repoRevisionKey(environmentId, input.repositoryId)),
    }),
    listAuthorityRequests: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:ankra:list-authority-requests",
      tag: WS_METHODS.ankraListAuthorityRequests,
      staleTimeMs: 10_000,
      revalidateOnRemount: true,
      refreshTrigger: ({ environmentId }) => environmentRevisionById(environmentId),
    }),
    dispatchRun: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:ankra:dispatch-run",
      tag: WS_METHODS.ankraDispatchRun,
      onSuccess: (target, registry) =>
        bumpRevisions(registry, target.environmentId, target.input.repositoryId),
    }),
    rerun: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:ankra:rerun",
      tag: WS_METHODS.ankraRerun,
      onSuccess: (target, registry) =>
        bumpRevisions(registry, target.environmentId, target.input.repositoryId),
    }),
    cancel: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:ankra:cancel",
      tag: WS_METHODS.ankraCancel,
      onSuccess: (target, registry) =>
        bumpRevisions(registry, target.environmentId, target.input.repositoryId),
    }),
    getMergeTrain: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:ankra:get-merge-train",
      tag: WS_METHODS.ankraGetMergeTrain,
      staleTimeMs: 3_000,
      revalidateOnRemount: true,
      refreshTrigger: ({ environmentId, input }) =>
        repoRevisionByKey(repoRevisionKey(environmentId, input.repositoryId)),
    }),
    addToMergeTrain: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:ankra:add-to-merge-train",
      tag: WS_METHODS.ankraAddToMergeTrain,
      onSuccess: (target, registry) =>
        bumpRevisions(registry, target.environmentId, target.input.repositoryId),
    }),
    removeFromMergeTrain: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:ankra:remove-from-merge-train",
      tag: WS_METHODS.ankraRemoveFromMergeTrain,
      onSuccess: (target, registry) =>
        bumpRevisions(registry, target.environmentId, target.input.repositoryId),
    }),
    moveToMergeTrainFront: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:ankra:move-to-merge-train-front",
      tag: WS_METHODS.ankraMoveToMergeTrainFront,
      onSuccess: (target, registry) =>
        bumpRevisions(registry, target.environmentId, target.input.repositoryId),
    }),
  };
}
