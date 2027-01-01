import { describe, expect, it } from "@effect/vitest";
import type { AnkraRepository } from "@t3tools/contracts/ankraPipeline";
import { AuthSourceControlWriteScope, type AuthSessionState } from "@t3tools/contracts/auth";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { vi } from "vite-plus/test";

import {
  AVAILABLE_CONNECTION_STATE,
  PrimaryConnectionTarget,
  type PreparedConnection,
  type SupervisorConnectionState,
} from "../connection/model.ts";
import * as EnvironmentRegistry from "../connection/registry.ts";
import * as EnvironmentSupervisor from "../connection/supervisor.ts";
import type * as RpcSession from "../rpc/session.ts";
import {
  ANKRA_ACTIVE_POLL_INTERVAL_MS,
  ANKRA_IDLE_POLL_INTERVAL_MS,
  ankraRunPollingIntervalMs,
  createAnkraPipelineEnvironmentAtoms,
  isAnkraPipelineRunActive,
  matchAnkraRepositoryToProject,
} from "./ankraPipelines.ts";

const mockSessionStateAtom = Atom.family((_id: EnvironmentId) =>
  Atom.make<AsyncResult.AsyncResult<AuthSessionState, string>>(AsyncResult.initial()),
);

// oxlint-disable-next-line t3code/no-mock-soup-in-tests -- isolates sessionStateAtom for unit testing permissionAtom wiring
vi.mock("./session.ts", () => ({
  createEnvironmentSessionAtoms: () => ({ sessionStateAtom: mockSessionStateAtom }),
}));

const ENV_ID = EnvironmentId.make("ankra-test-env");

function makeRepo(overrides: Partial<AnkraRepository> = {}): AnkraRepository {
  return {
    id: "repo-1",
    organisationId: "org-1",
    provider: "github",
    owner: "acme",
    name: "web-app",
    credentialName: "github-app",
    defaultBranch: "main",
    applicationId: null,
    clusterId: "eu-west-1",
    mergeTrainEnabled: true,
    workspacesOnly: false,
    updatedAt: "2026-12-11T00:00:00.000Z",
    lastTrigger: null,
    ...overrides,
  };
}

function makeAuthSession(scopes: NonNullable<AuthSessionState["scopes"]>): AuthSessionState {
  return {
    authenticated: true,
    auth: {
      policy: "remote-reachable",
      bootstrapMethods: [],
      sessionMethods: [],
      sessionCookieName: "test",
    },
    scopes,
    permissions: scopes,
  };
}

describe("ankraPipelines state helpers", () => {
  it("matches Ankra repositories to Kiln project remotes case-insensitively", () => {
    const repos = [
      makeRepo({ id: "repo-1", owner: "Acme", name: "Web-App" }),
      makeRepo({ id: "repo-2", owner: "other", name: "api" }),
    ];

    expect(
      matchAnkraRepositoryToProject(repos, {
        repositoryIdentity: {
          locator: {
            source: "git-remote",
            remoteName: "upstream",
            remoteUrl: "https://github.com/acme/web-app.git",
          },
          origin: {
            canonicalKey: "github.com/acme/web-app",
            remoteUrl: "git@github.com:acme/web-app.git",
          },
        },
      })?.id,
    ).toBe("repo-1");

    expect(
      matchAnkraRepositoryToProject(repos, {
        repositoryIdentity: {
          locator: {
            source: "git-remote",
            remoteName: "origin",
            remoteUrl: "https://gitlab.example.com/acme/web-app.git",
          },
          owner: "acme",
          name: "web-app",
        },
      })?.id,
    ).toBe("repo-1");

    expect(
      matchAnkraRepositoryToProject(repos, {
        repositoryIdentity: {
          locator: {
            source: "git-remote",
            remoteName: "origin",
            remoteUrl: "https://github.com/unknown/missing.git",
          },
        },
      }),
    ).toBeNull();
  });

  it("uses 5s polling for queued/running runs and 30s when idle", () => {
    expect(isAnkraPipelineRunActive("queued")).toBe(true);
    expect(isAnkraPipelineRunActive("pending")).toBe(true);
    expect(isAnkraPipelineRunActive("running")).toBe(true);
    expect(isAnkraPipelineRunActive("in_progress")).toBe(true);
    expect(isAnkraPipelineRunActive("concluded")).toBe(false);
    expect(isAnkraPipelineRunActive("blocked")).toBe(false);

    expect(ankraRunPollingIntervalMs("queued")).toBe(ANKRA_ACTIVE_POLL_INTERVAL_MS);
    expect(ankraRunPollingIntervalMs("running")).toBe(ANKRA_ACTIVE_POLL_INTERVAL_MS);
    expect(ankraRunPollingIntervalMs("concluded")).toBe(ANKRA_IDLE_POLL_INTERVAL_MS);
    expect(ankraRunPollingIntervalMs(null)).toBe(ANKRA_IDLE_POLL_INTERVAL_MS);
  });

  it.effect("wires RPC queries, permission guards, and post-mutation refresh", () =>
    Effect.scoped(
      Effect.gen(function* () {
        let listRunsCalls = 0;
        const rpcSession = {
          client: {
            [WS_METHODS.ankraListRuns]: (input: { readonly repositoryId: string }) =>
              Effect.sync(() => {
                listRunsCalls += 1;
                return {
                  runs: [
                    {
                      id: `run-${listRunsCalls}`,
                      runId: `run-${listRunsCalls}`,
                      organisationId: "org-1",
                      repositoryId: input.repositoryId,
                      applicationId: null,
                      definitionId: null,
                      runNumber: listRunsCalls,
                      trigger: "manual",
                      triggerRef: "refs/heads/main",
                      headSha: "abcdef1234567",
                      baseSha: null,
                      pullRequestNumber: null,
                      status: "running",
                      outcome: null,
                      errorClass: null,
                      errorMessage: null,
                      requestedBy: "alice",
                      authorityState: null,
                      authorityDefinitionId: null,
                      queuedAt: "2026-12-11T00:00:00.000Z",
                      startedAt: "2026-12-11T00:00:01.000Z",
                      finishedAt: null,
                      displayTitle: "CI",
                      headBranch: "main",
                      portalUrl: "https://platform.ankra.app/pipelines/repo-1/runs/run-1",
                    },
                  ],
                  nextCursor: null,
                };
              }),
            [WS_METHODS.ankraDispatchRun]: () =>
              Effect.succeed({
                id: "run-2",
                runId: "run-2",
                organisationId: "org-1",
                repositoryId: "repo-1",
                applicationId: null,
                definitionId: null,
                runNumber: 2,
                trigger: "manual",
                triggerRef: "refs/heads/main",
                headSha: "abcdef1234567",
                baseSha: null,
                pullRequestNumber: null,
                status: "queued",
                outcome: null,
                errorClass: null,
                errorMessage: null,
                requestedBy: "alice",
                authorityState: null,
                authorityDefinitionId: null,
                queuedAt: "2026-12-11T00:01:00.000Z",
                startedAt: null,
                finishedAt: null,
                displayTitle: "Manual dispatch",
                headBranch: "main",
                portalUrl: "https://platform.ankra.app/pipelines/repo-1/runs/run-2",
              }),
          },
        } as unknown as RpcSession.RpcSession;

        const supervisorState = yield* SubscriptionRef.make<SupervisorConnectionState>({
          ...AVAILABLE_CONNECTION_STATE,
          desired: true,
          network: "online",
          phase: "connected",
          attempt: 1,
          generation: 1,
        });
        const supervisorSession = yield* SubscriptionRef.make(Option.some(rpcSession));
        const streamGeneration = yield* SubscriptionRef.make(0);
        const supervisor = EnvironmentSupervisor.EnvironmentSupervisor.of({
          target: new PrimaryConnectionTarget({
            environmentId: ENV_ID,
            label: "Ankra test env",
            httpBaseUrl: "https://ankra-test.local",
            wsBaseUrl: "wss://ankra-test.local",
          }),
          state: supervisorState,
          session: supervisorSession,
          prepared: yield* SubscriptionRef.make<Option.Option<PreparedConnection>>(Option.none()),
          connect: Effect.void,
          disconnect: Effect.void,
          retryNow: Effect.void,
        } satisfies EnvironmentSupervisor.EnvironmentSupervisor["Service"]);

        const environmentRegistry = EnvironmentRegistry.EnvironmentRegistry.of({
          run: (_id: EnvironmentId, effect: Effect.Effect<unknown>) =>
            Effect.provideService(effect, EnvironmentSupervisor.EnvironmentSupervisor, supervisor),
          followStream: ((_id, stream) =>
            SubscriptionRef.changes(streamGeneration).pipe(
              Stream.switchMap(() =>
                Stream.provideService(
                  stream,
                  EnvironmentSupervisor.EnvironmentSupervisor,
                  supervisor,
                ),
              ),
            )) as EnvironmentRegistry.EnvironmentRegistry["Service"]["followStream"],
          stateChanges: () => SubscriptionRef.changes(supervisorState),
        } as unknown as EnvironmentRegistry.EnvironmentRegistry["Service"]);

        const runtime = Atom.runtime(
          Layer.succeed(EnvironmentRegistry.EnvironmentRegistry, environmentRegistry),
        );
        const atoms = createAnkraPipelineEnvironmentAtoms(runtime);
        const registry = AtomRegistry.make();
        yield* Effect.addFinalizer(() => Effect.sync(() => registry.dispose()));

        registry.mount(mockSessionStateAtom(ENV_ID));
        expect(atoms.dispatchRun.requiredScopes()).toEqual([AuthSourceControlWriteScope]);
        expect(atoms.rerun.requiredScopes()).toEqual([AuthSourceControlWriteScope]);
        expect(atoms.cancel.requiredScopes()).toEqual([AuthSourceControlWriteScope]);

        registry.set(mockSessionStateAtom(ENV_ID), AsyncResult.success(makeAuthSession([])));
        expect(registry.get(atoms.dispatchRun.permissionAtom(ENV_ID))).toBe(false);
        expect(registry.get(atoms.rerun.permissionAtom(ENV_ID))).toBe(false);
        expect(registry.get(atoms.cancel.permissionAtom(ENV_ID))).toBe(false);

        registry.set(
          mockSessionStateAtom(ENV_ID),
          AsyncResult.success(makeAuthSession([AuthSourceControlWriteScope])),
        );
        expect(registry.get(atoms.dispatchRun.permissionAtom(ENV_ID))).toBe(true);

        const listRunsAtom = atoms.listRuns({
          environmentId: ENV_ID,
          input: { repositoryId: "repo-1" },
        });
        const unmountRuns = registry.mount(listRunsAtom);
        yield* Effect.addFinalizer(() => Effect.sync(unmountRuns));

        const initialRuns = yield* AtomRegistry.getResult(registry, listRunsAtom, {
          suspendOnWaiting: true,
        }).pipe(Effect.tap(() => Effect.yieldNow));
        expect(initialRuns.runs[0]?.runNumber).toBe(1);

        const dispatchResult = yield* atoms.dispatchRun.run(registry, {
          environmentId: ENV_ID,
          input: { repositoryId: "repo-1", ref: "main" },
        });
        expect(dispatchResult.id).toBe("run-2");

        const refreshedRuns = yield* AtomRegistry.getResult(registry, listRunsAtom, {
          suspendOnWaiting: true,
        }).pipe(Effect.tap(() => Effect.yieldNow));
        expect(refreshedRuns.runs[0]?.runNumber).toBe(2);
      }),
    ),
  );
});
