import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, expect, it } from "@effect/vitest";
import {
  DEFAULT_ANKRA_BASE_URL,
  DEFAULT_SERVER_SETTINGS,
  SecretProviderId,
  type ServerSettings,
} from "@t3tools/contracts";
import * as SecretResolver from "@t3tools/secret-provider-core/server/SecretResolver";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";
import { FetchHttpClient, HttpClient, HttpClientResponse } from "effect/http";

import * as ServerSettingsService from "../serverSettings.ts";
import * as AnkraPipelineService from "./AnkraPipelineService.ts";

function makeSettings(ankra?: Partial<ServerSettings["ankra"]>): ServerSettings {
  return {
    ...DEFAULT_SERVER_SETTINGS,
    ankra: {
      ...DEFAULT_SERVER_SETTINGS.ankra,
      ...ankra,
    },
  };
}

function runWithService<A, E, R>(
  effect: Effect.Effect<A, E, R | AnkraPipelineService.AnkraPipelineService>,
  options?: {
    readonly settings?: ServerSettings;
    readonly env?: NodeJS.ProcessEnv;
    readonly homeDir?: string;
    readonly ankraYaml?: string | null;
    readonly secretValues?: Readonly<Record<string, string | undefined>>;
    readonly httpHandler?: (
      request: Parameters<Parameters<typeof HttpClient.make>[0]>[0],
    ) => Effect.Effect<Response, never, never>;
  },
) {
  const homeDir = options?.homeDir ?? "/home/ankra-test";
  const yamlPath = `${homeDir}/.ankra.yaml`;

  const client = HttpClient.make((request) =>
    (options?.httpHandler
      ? options.httpHandler(request)
      : Effect.die(`Unexpected HTTP request: ${request.method} ${request.url}`)
    ).pipe(Effect.map((response) => HttpClientResponse.fromWeb(request, response))),
  );

  const fsLayer = Layer.succeed(
    FileSystem.FileSystem,
    FileSystem.makeNoop({
      readFileString: (filePath) => {
        if (
          filePath === yamlPath &&
          options?.ankraYaml !== undefined &&
          options.ankraYaml !== null
        ) {
          return Effect.succeed(options.ankraYaml);
        }
        return Effect.fail(new Error(`ENOENT: ${filePath}`) as never);
      },
    }),
  );

  const resolverLayer = Layer.mock(SecretResolver.SecretResolver)({
    read: (refs) => Effect.succeed(refs.map((ref) => options?.secretValues?.[ref.reference])),
    label: (id) => Effect.succeed(String(id)),
    invalidate: () => Effect.void,
  });

  const serviceLayer = AnkraPipelineService.layer.pipe(
    Layer.provide(
      Layer.merge(
        Layer.mergeAll(
          Layer.mock(ServerSettingsService.ServerSettingsService)({
            getSettings: Effect.succeed(options?.settings ?? makeSettings()),
          }),
          Layer.succeed(HttpClient.HttpClient, client),
          resolverLayer,
          NodeServices.layer,
          NodeCrypto.layer,
        ),
        fsLayer,
      ),
    ),
  );

  return effect.pipe(
    Effect.provide(serviceLayer),
    Effect.provideService(HostProcess.Environment, options?.env ?? {}),
    Effect.provideService(HostProcess.HomeDirectory, homeDir),
  );
}

it.effect("parses top-level Ankra YAML scalars while ignoring indented keys", () =>
  Effect.sync(() => {
    const parsed = AnkraPipelineService.parseAnkraYamlConfig(
      [
        "---",
        "nested:",
        "  token: ak_nested_ignored",
        '  base-url: "https://nested.ignored.test"',
        'token: "ak_top_level" # inline comment',
        "base-url: 'https://ankra.internal.test/'",
      ].join("\n"),
    );
    assert.deepStrictEqual(parsed, {
      token: "ak_top_level",
      baseUrl: "https://ankra.internal.test",
    });
  }),
);

it.effect("enforces token precedence: settings literal -> env -> ~/.ankra.yaml", () =>
  Effect.gen(function* () {
    const fromSettings = yield* runWithService(
      Effect.flatMap(AnkraPipelineService.AnkraPipelineService, (s) => s.listRepositories({})),
      {
        settings: makeSettings({ apiToken: "ak_settings" }),
        env: { ANKRA_API_TOKEN: "ak_env" },
        ankraYaml: "token: ak_yaml\nbase-url: https://yaml.ankra.test\n",
        httpHandler: (req) =>
          Effect.sync(() => {
            expect(req.headers.authorization).toBe("Bearer ak_settings");
            expect(req.url).toBe(
              `${DEFAULT_ANKRA_BASE_URL}/api/v1/org/pipelines/repositories?limit=100`,
            );
            return Response.json({ repositories: [] });
          }),
      },
    );
    assert.strictEqual(fromSettings.authSource, "settings");
    assert.isTrue(fromSettings.configured);

    const fromEnv = yield* runWithService(
      Effect.flatMap(AnkraPipelineService.AnkraPipelineService, (s) => s.listRepositories({})),
      {
        settings: makeSettings({ baseUrl: "https://custom.ankra.test/" }),
        env: { ANKRA_API_TOKEN: "ak_env" },
        ankraYaml: "token: ak_yaml\nbase-url: https://yaml.ankra.test\n",
        httpHandler: (req) =>
          Effect.sync(() => {
            expect(req.headers.authorization).toBe("Bearer ak_env");
            expect(req.url).toBe(
              "https://custom.ankra.test/api/v1/org/pipelines/repositories?limit=100",
            );
            return Response.json({ repositories: [] });
          }),
      },
    );
    assert.strictEqual(fromEnv.authSource, "env");
    assert.strictEqual(fromEnv.baseUrl, "https://custom.ankra.test");

    const fromYaml = yield* runWithService(
      Effect.flatMap(AnkraPipelineService.AnkraPipelineService, (s) => s.listRepositories({})),
      {
        ankraYaml: "token: ak_yaml\nbase-url: https://yaml.ankra.test/\n",
        httpHandler: (req) =>
          Effect.sync(() => {
            expect(req.headers.authorization).toBe("Bearer ak_yaml");
            expect(req.url).toBe(
              "https://yaml.ankra.test/api/v1/org/pipelines/repositories?limit=100",
            );
            return Response.json({ repositories: [] });
          }),
      },
    );
    assert.strictEqual(fromYaml.authSource, "cli-config");
    assert.strictEqual(fromYaml.baseUrl, "https://yaml.ankra.test");
  }),
);

it.effect(
  "returns empty unconfigured state on listRepositories and fails other operations cleanly",
  () =>
    Effect.gen(function* () {
      const unconfigured = yield* runWithService(
        Effect.gen(function* () {
          const svc = yield* AnkraPipelineService.AnkraPipelineService;
          const listed = yield* svc.listRepositories({});
          const err = yield* svc.listRuns({ repositoryId: "repo-1" }).pipe(Effect.flip);
          return { listed, err };
        }),
      );
      assert.deepStrictEqual(unconfigured.listed, {
        configured: false,
        baseUrl: DEFAULT_ANKRA_BASE_URL,
        authSource: "none",
        repositories: [],
      });
      assert.strictEqual(unconfigured.err._tag, "AnkraPipelineError");
      assert.strictEqual(unconfigured.err.reason, "not-configured");

      const disabled = yield* runWithService(
        Effect.flatMap(AnkraPipelineService.AnkraPipelineService, (s) => s.listRepositories({})),
        {
          settings: makeSettings({ enabled: false, apiToken: "ak_ignored_when_disabled" }),
          env: { ANKRA_API_TOKEN: "ak_env_ignored" },
        },
      );
      assert.isFalse(disabled.configured);
      assert.strictEqual(disabled.authSource, "none");
    }),
);

it.effect(
  "fails with unauthenticated instead of falling back when a secret reference is unresolved",
  () =>
    Effect.gen(function* () {
      const settingsWithRef = {
        ...makeSettings({
          apiToken: {
            provider: SecretProviderId.make("personal"),
            reference: "op://Private/Ankra/token",
          },
        }),
        secretProviders: {
          personal: { kind: "one_password" as const, label: "Personal", config: {} },
        },
      };

      const err = yield* runWithService(
        Effect.flatMap(AnkraPipelineService.AnkraPipelineService, (s) => s.listRepositories({})),
        {
          settings: settingsWithRef,
          env: { ANKRA_API_TOKEN: "ak_env_must_not_be_used" },
          ankraYaml: "token: ak_yaml_must_not_be_used\n",
          secretValues: {},
        },
      ).pipe(Effect.flip);

      assert.strictEqual(err._tag, "AnkraPipelineError");
      assert.strictEqual(err.reason, "unauthenticated");

      const resolved = yield* runWithService(
        Effect.flatMap(AnkraPipelineService.AnkraPipelineService, (s) => s.listRepositories({})),
        {
          settings: settingsWithRef,
          secretValues: { "op://Private/Ankra/token": "ak_from_1p" },
          httpHandler: (req) =>
            Effect.sync(() => {
              expect(req.headers.authorization).toBe("Bearer ak_from_1p");
              return Response.json({ repositories: [] });
            }),
        },
      );
      assert.strictEqual(resolved.authSource, "settings");
      assert.isTrue(resolved.configured);
    }),
);

it.effect(
  "decodes repositories, runs, details, tolerant extras, authority requests, and HTTP errors",
  () =>
    runWithService(
      Effect.gen(function* () {
        const svc = yield* AnkraPipelineService.AnkraPipelineService;

        const repos = yield* svc.listRepositories({
          provider: "github",
          owner: "acme",
          name: "web",
        });
        assert.strictEqual(repos.repositories.length, 1);
        assert.deepStrictEqual(repos.repositories[0], {
          id: "repo-1",
          organisationId: "org-1",
          provider: "github",
          owner: "acme",
          name: "web",
          credentialName: "acme-bot",
          defaultBranch: "main",
          applicationId: "app-1",
          clusterId: null,
          mergeTrainEnabled: true,
          workspacesOnly: false,
          updatedAt: "2026-12-01T00:00:00Z",
          lastTrigger: "pull_request",
        });

        const runs = yield* svc.listRuns({ repositoryId: "repo-1", limit: 10, status: "running" });
        assert.strictEqual(runs.nextCursor, "cursor-2");
        assert.strictEqual(
          runs.runs[0]?.portalUrl,
          "https://platform.ankra.app/next/pipelines/repo-1/runs/run-1?org=org-1",
        );

        const detail = yield* svc.getRun({ repositoryId: "repo-1", runId: "run-1" });
        assert.strictEqual(detail.steps.length, 1);
        assert.deepStrictEqual(detail.steps[0]?.dependsOn, ["build"]);
        assert.strictEqual(detail.fullRunMessage, "All steps scheduled");

        const extras = yield* svc.getRunExtras({ repositoryId: "repo-1", runId: "run-1" });
        assert.strictEqual(extras.artifacts.length, 1);
        assert.isNull(extras.tests);
        assert.deepStrictEqual(extras.findings, []);

        const authority = yield* svc.listAuthorityRequests({
          repositoryId: "repo-1",
          status: "pending",
        });
        assert.strictEqual(authority.requests[0]?.id, "auth-1");

        const conflict = yield* svc
          .cancel({ repositoryId: "repo-1", runId: "run-done" })
          .pipe(Effect.flip);
        assert.strictEqual(conflict.reason, "conflict");
        assert.strictEqual(conflict.statusCode, 409);

        const rateLimited = yield* svc
          .rerun({ repositoryId: "repo-1", runId: "run-rate" })
          .pipe(Effect.flip);
        assert.strictEqual(rateLimited.reason, "rate-limited");
        assert.strictEqual(rateLimited.statusCode, 429);
      }),
      {
        settings: makeSettings({ apiToken: "ak_test" }),
        httpHandler: (req) =>
          Effect.sync(() => {
            const url = new URL(req.url);
            if (url.pathname === "/api/v1/org/pipelines/repositories") {
              return Response.json({
                repositories: [
                  {
                    id: "repo-1",
                    organisation_id: "org-1",
                    provider: "github",
                    owner: "acme",
                    name: "web",
                    credential_name: "acme-bot",
                    default_branch: "main",
                    application_id: "app-1",
                    cluster_id: null,
                    merge_train_enabled: true,
                    workspaces_only: false,
                    updated_at: "2026-12-01T00:00:00Z",
                    last_trigger: { kind: "pull_request" },
                  },
                ],
              });
            }
            if (url.pathname === "/api/v1/org/pipeline-repositories/repo-1/pipeline-runs") {
              return Response.json({
                next_cursor: "cursor-2",
                runs: [
                  {
                    id: "run-1",
                    run_id: "umbrella-exec-1",
                    organisation_id: "org-1",
                    repository_id: "repo-1",
                    run_number: 42,
                    trigger: "pull_request",
                    trigger_ref: "refs/pull/42/head",
                    head_sha: "abc1234",
                    status: "in_progress",
                  },
                ],
              });
            }
            if (url.pathname === "/api/v1/org/pipeline-repositories/repo-1/pipeline-runs/run-1") {
              return Response.json({
                id: "run-1",
                run_id: "umbrella-exec-1",
                organisation_id: "org-1",
                repository_id: "repo-1",
                run_number: 42,
                status: "concluded",
                outcome: "success",
                full_run_message: "All steps scheduled",
                steps: [
                  {
                    id: "step-1",
                    step_key: "test",
                    display_name: "Tests",
                    depends_on: ["build"],
                    status: "concluded",
                    outcome: "success",
                    exit_code: 0,
                    cache_result: "miss",
                  },
                ],
              });
            }
            if (
              url.pathname ===
              "/api/v1/org/pipeline-repositories/repo-1/pipeline-runs/run-1/artifacts"
            ) {
              return Response.json({
                artifacts: [
                  {
                    id: "art-1",
                    kind: "report",
                    name: "summary.json",
                    content_type: "application/json",
                    size_bytes: 128,
                    status: "uploaded",
                  },
                ],
              });
            }
            if (
              url.pathname ===
                "/api/v1/org/pipeline-repositories/repo-1/pipeline-runs/run-1/tests" ||
              url.pathname ===
                "/api/v1/org/pipeline-repositories/repo-1/pipeline-runs/run-1/findings"
            ) {
              return new Response(null, { status: 404 });
            }
            if (url.pathname === "/api/v1/org/pipelines/authority-requests") {
              return Response.json({
                authority_requests: [
                  {
                    id: "auth-1",
                    repository_id: "repo-1",
                    status: "pending",
                    sections: ["deploy"],
                    created_at: "2026-12-01T00:00:00Z",
                  },
                ],
              });
            }
            if (url.pathname.endsWith("/run-done/cancel")) {
              return new Response(null, { status: 409 });
            }
            if (url.pathname.endsWith("/run-rate/rerun")) {
              return new Response(null, { status: 429 });
            }
            return new Response(null, { status: 500 });
          }),
      },
    ),
);

it.effect("parses live SSE step logs including plain fallback and nextSeq", () =>
  runWithService(
    Effect.gen(function* () {
      const svc = yield* AnkraPipelineService.AnkraPipelineService;
      const result = yield* svc.getStepLogs({
        repositoryId: "repo-1",
        runId: "run-1",
        stepId: "step-1",
        fromSeq: 10,
      });
      assert.deepStrictEqual(result, {
        stepId: "step-1",
        source: "stream",
        lines: [
          { seq: 10, line: "Running build...", stream: "stdout" },
          { line: "plain line fallback" },
          { seq: 12, line: "Done", stream: "stderr" },
        ],
        nextSeq: 13,
        retentionExpired: false,
        note: null,
      });
    }),
    {
      settings: makeSettings({ apiToken: "ak_test" }),
      httpHandler: (req) =>
        Effect.sync(() => {
          const url = new URL(req.url);
          expect(url.searchParams.get("replay")).toBe("true");
          expect(url.searchParams.get("follow")).toBe("false");
          expect(url.searchParams.get("from_seq")).toBe("10");
          const sse = [
            'data: {"line":"Running build...","seq":10,"stream":"stdout"}',
            "",
            "event: heartbeat",
            "data: {}",
            "",
            "data: plain line fallback",
            "",
            'data: {"line":"Done","seq":12,"stream":"stderr"}',
            "",
            "data: [DONE]",
          ].join("\n");
          return new Response(sse, {
            status: 200,
            headers: { "content-type": "text/event-stream" },
          });
        }),
    },
  ),
);

it.effect("falls back to archived step_log artifact and strips Authorization on 302 redirect", () =>
  runWithService(
    Effect.gen(function* () {
      const svc = yield* AnkraPipelineService.AnkraPipelineService;
      const archived = yield* svc.getStepLogs({
        repositoryId: "repo-1",
        runId: "run-1",
        stepId: "step-archived",
      });
      assert.deepStrictEqual(archived, {
        stepId: "step-archived",
        source: "artifact",
        lines: [{ line: "archived line 1" }, { line: "archived line 2" }],
        retentionExpired: false,
        note: null,
      });

      const expired = yield* svc.getStepLogs({
        repositoryId: "repo-1",
        runId: "run-1",
        stepId: "step-expired",
      });
      assert.deepStrictEqual(expired, {
        stepId: "step-expired",
        source: "unavailable",
        lines: [],
        retentionExpired: true,
        note: "Step logs aged out of Ankra retention.",
      });

      const pending = yield* svc.getStepLogs({
        repositoryId: "repo-1",
        runId: "run-1",
        stepId: "step-pending",
      });
      assert.deepStrictEqual(pending, {
        stepId: "step-pending",
        source: "unavailable",
        lines: [],
        retentionExpired: false,
        note: "Logs not available yet for this step.",
      });
    }),
    {
      settings: makeSettings({ apiToken: "ak_test" }),
      httpHandler: (req) =>
        Effect.gen(function* () {
          const url = new URL(req.url);
          const init = yield* Effect.serviceOption(FetchHttpClient.RequestInit);
          if (url.pathname.endsWith("/steps/step-archived/logs")) {
            return new Response(null, { status: 404 });
          }
          if (url.pathname.endsWith("/steps/step-expired/logs")) {
            return new Response(null, { status: 410 });
          }
          if (url.pathname.endsWith("/steps/step-pending/logs")) {
            return new Response(null, { status: 404 });
          }
          if (url.pathname.endsWith("/pipeline-runs/run-1/artifacts")) {
            return Response.json({
              artifacts: [
                {
                  id: "art-step-log",
                  run_id: "run-1",
                  step_id: "step-archived",
                  kind: "step_log",
                  name: "step-archived.log",
                  content_type: "text/plain",
                  size_bytes: 32,
                  status: "uploaded",
                },
              ],
            });
          }
          if (url.pathname.endsWith("/artifacts/art-step-log/download")) {
            expect(init._tag === "Some" ? init.value.redirect : undefined).toBe("manual");
            expect(req.headers.authorization).toBe("Bearer ak_test");
            return new Response(null, {
              status: 302,
              headers: {
                location:
                  "https://storage.example.test/presigned/step-archived.log?X-Amz-Signature=sig",
              },
            });
          }
          if (url.origin === "https://storage.example.test") {
            expect(init._tag === "Some" ? init.value.redirect : undefined).toBe("manual");
            expect(req.headers.authorization).toBeUndefined();
            return new Response("archived line 1\narchived line 2\n", { status: 200 });
          }
          return new Response(null, { status: 500 });
        }),
    },
  ),
);

it.effect("dispatches, reruns, and cancels pipeline runs with expected payloads and queries", () =>
  runWithService(
    Effect.gen(function* () {
      const svc = yield* AnkraPipelineService.AnkraPipelineService;
      const dispatched = yield* svc.dispatchRun({
        repositoryId: "repo-1",
        ref: "refs/heads/main",
        headSha: "sha1",
        fullRun: true,
        reason: "Manual run",
      });
      assert.strictEqual(dispatched.status, "queued");

      const rerun = yield* svc.rerun({
        repositoryId: "repo-1",
        runId: "run-1",
        failedOnly: true,
        fullRun: false,
      });
      assert.strictEqual(rerun.id, "run-2");
      assert.strictEqual(rerun.runId, "umbrella-exec-2");

      const cancelled = yield* svc.cancel({
        repositoryId: "repo-1",
        runId: "run-2",
        force: true,
      });
      assert.strictEqual(cancelled.outcome, "cancelled");
    }),
    {
      settings: makeSettings({ apiToken: "ak_test" }),
      httpHandler: (req) =>
        Effect.sync(() => {
          const url = new URL(req.url);
          if (req.method === "POST" && url.pathname.endsWith("/pipeline-runs")) {
            return Response.json({
              id: "run-new",
              run_id: "umbrella-exec-new",
              repository_id: "repo-1",
              run_number: 5,
              status: "queued",
            });
          }
          if (req.method === "POST" && url.pathname.endsWith("/run-1/rerun")) {
            expect(url.searchParams.get("failed_only")).toBe("true");
            expect(url.searchParams.get("full_run")).toBe("false");
            return Response.json({
              run: {
                id: "run-2",
                run_id: "umbrella-exec-2",
                repository_id: "repo-1",
                run_number: 6,
                status: "running",
              },
            });
          }
          if (req.method === "POST" && url.pathname.endsWith("/run-2/cancel")) {
            expect(url.searchParams.get("force")).toBe("true");
            return Response.json({
              id: "run-2",
              run_id: "umbrella-exec-2",
              repository_id: "repo-1",
              run_number: 6,
              status: "concluded",
              outcome: "cancelled",
            });
          }
          return new Response(null, { status: 404 });
        }),
    },
  ),
);

it.effect(
  "matches and caches PR builds cleanly, and surfaces headSha mismatches and errors safely",
  () =>
    Effect.gen(function* () {
      let repoLookupCount = 0;

      const matchedBuild = yield* runWithService(
        Effect.gen(function* () {
          const svc = yield* AnkraPipelineService.AnkraPipelineService;
          const first = yield* svc.findPullRequestBuild({
            repository: "acme/web",
            headSha: "aaaa1111",
            pullRequestNumber: 77,
          });
          // Second call within 5 minutes reuses cached repository lookup.
          yield* TestClock.adjust("4 minutes");
          const second = yield* svc.findPullRequestBuild({
            repository: "acme/web",
            headSha: "aaaa1111",
            pullRequestNumber: 77,
          });
          assert.deepStrictEqual(second, first);

          // Cache expires after 5 minutes.
          yield* TestClock.adjust("2 minutes");
          const mismatched = yield* svc.findPullRequestBuild({
            repository: "acme/web",
            headSha: "bbbb2222",
            pullRequestNumber: 77,
          });
          return { first, mismatched };
        }),
        {
          settings: makeSettings({ apiToken: "ak_test" }),
          httpHandler: (req) =>
            Effect.sync(() => {
              const url = new URL(req.url);
              if (url.pathname === "/api/v1/org/pipelines/repositories") {
                repoLookupCount += 1;
                return Response.json({
                  repositories: [
                    {
                      id: "repo-1",
                      organisation_id: "org-1",
                      owner: "acme",
                      name: "web",
                    },
                  ],
                });
              }
              if (url.pathname === "/api/v1/org/pipeline-repositories/repo-1/pipeline-runs") {
                if (url.searchParams.get("head_sha") === "bbbb2222") {
                  return Response.json({ runs: [] });
                }
                return Response.json({
                  runs: [
                    {
                      id: "run-77",
                      run_id: "umbrella-exec-77",
                      organisation_id: "org-1",
                      repository_id: "repo-1",
                      run_number: 77,
                      head_sha: "aaaa1111",
                      pull_request_number: 77,
                      status: "concluded",
                      outcome: "success",
                      started_at: "2026-12-01T00:00:00Z",
                      finished_at: "2026-12-01T00:00:15Z",
                    },
                  ],
                });
              }
              if (
                url.pathname === "/api/v1/org/pipeline-repositories/repo-1/pipeline-runs/run-77"
              ) {
                return Response.json({
                  id: "run-77",
                  run_id: "umbrella-exec-77",
                  organisation_id: "org-1",
                  repository_id: "repo-1",
                  run_number: 77,
                  head_sha: "aaaa1111",
                  pull_request_number: 77,
                  status: "concluded",
                  outcome: "success",
                  started_at: "2026-12-01T00:00:00Z",
                  finished_at: "2026-12-01T00:00:15Z",
                  steps: [
                    {
                      id: "step-build",
                      display_name: "Build",
                      status: "concluded",
                      outcome: "success",
                      started_at: "2026-12-01T00:00:00Z",
                      finished_at: "2026-12-01T00:00:10Z",
                    },
                  ],
                });
              }
              return new Response(null, { status: 404 });
            }),
        },
      );

      assert.strictEqual(repoLookupCount, 2);
      assert.strictEqual(matchedBuild.first?.commit, "verified");
      assert.strictEqual(matchedBuild.first?.status, "success");
      assert.strictEqual(matchedBuild.first?.jobsSource, "ci");
      assert.strictEqual(matchedBuild.first?.jobs.length, 1);
      assert.strictEqual(matchedBuild.first?.durationMs, 15000);

      assert.strictEqual(matchedBuild.mismatched?.commit, "mismatched");
      assert.strictEqual(matchedBuild.mismatched?.jobsSource, "none");
      assert.deepStrictEqual(matchedBuild.mismatched?.jobs, []);
      assert.include(matchedBuild.mismatched?.jobsDetail ?? "", "aaaa111");

      const failedGracefully = yield* runWithService(
        Effect.flatMap(AnkraPipelineService.AnkraPipelineService, (s) =>
          s.findPullRequestBuild({
            repository: "acme/web",
            headSha: "cccc3333",
            pullRequestNumber: 88,
          }),
        ),
        {
          settings: makeSettings({ apiToken: "ak_test" }),
          httpHandler: () => Effect.succeed(new Response(null, { status: 500 })),
        },
      );
      assert.isNull(failedGracefully);
    }),
);

// Shaped after PipelineMergeTrain in https://platform.ankra.app/openapi.json; not captured traffic.
const trainEntry = (overrides: Record<string, unknown> = {}) => ({
  id: "entry-412",
  pull_request_number: 412,
  pull_request_head_sha: "a".repeat(40),
  pull_request_title: "fix: cache",
  pull_request_author_login: "octocat",
  base_branch: "main",
  parent_pull_request_number: null,
  status: "testing",
  position: 7,
  attempt: 2,
  pipeline_run_id: null,
  tested_by_run_id: "run-415",
  tested_by_pull_request_number: 415,
  merge_commit_sha: null,
  reason: null,
  reason_text: null,
  detail: null,
  requested_by: "user:1",
  requested_via: "portal",
  enqueued_at: "2026-12-27T10:00:00Z",
  finished_at: null,
  updated_at: "2026-12-27T10:01:00Z",
  side_lane_since: null,
  ...overrides,
});

const trainBody = (entries: ReadonlyArray<unknown>) => ({
  repository_id: "repo-1",
  settings: { enabled: true, max_cars: 3, max_cars_auto: true, auto_admit: "shadow" },
  entries,
  front_car: null,
  recent: [
    trainEntry({
      id: "entry-400",
      pull_request_number: 400,
      status: "evicted",
      reason: "run_failed",
      reason_text: "Its test run failed",
      finished_at: "2026-12-27T09:00:00Z",
    }),
  ],
  auto_admit_decisions: [],
  main: { is_red: true, summary: "main is red since 09:00" },
});

it.effect("reads the merge train in Ankra's order and rejects a queue it cannot fully read", () =>
  Effect.gen(function* () {
    const read = (body: unknown) =>
      runWithService(
        Effect.flatMap(AnkraPipelineService.AnkraPipelineService, (s) =>
          s.getMergeTrain({ repositoryId: "repo/1" }),
        ),
        {
          settings: makeSettings({ apiToken: "ak_test" }),
          httpHandler: (req) =>
            Effect.sync(() => {
              expect(`${req.method} ${req.url}`).toBe(
                `GET ${DEFAULT_ANKRA_BASE_URL}/api/v1/org/pipeline-repositories/repo%2F1/merge-train`,
              );
              return Response.json(body);
            }),
        },
      );

    const train = yield* read(
      trainBody([
        trainEntry(),
        trainEntry({ id: "entry-9", pull_request_number: 9, status: "future_status" }),
      ]),
    );
    expect(train).toMatchObject({
      enabled: true,
      maxCars: 3,
      isMaxCarsAuto: true,
      isBaseRed: true,
      baseRedSummary: "main is red since 09:00",
    });
    expect(train.entries.map((entry) => [entry.pullRequestNumber, entry.status])).toEqual([
      [412, "testing"],
      [9, "unknown"],
    ]);
    expect(train.entries[0]).toMatchObject({
      testedByRunId: "run-415",
      testedByPullRequestNumber: 415,
    });
    expect(train.recent[0]).toMatchObject({ status: "evicted", reasonText: "Its test run failed" });

    for (const body of [{ entries: [] }, trainBody([trainEntry(), { id: "entry-broken" }])]) {
      const error = yield* read(body).pipe(Effect.flip);
      expect(error.reason).toBe("invalid-response");
    }
  }),
);

it.effect("sends merge train actions and surfaces Ankra's refusal without leaking a 401 body", () =>
  Effect.gen(function* () {
    const requests: Array<{ readonly line: string; readonly body: unknown }> = [];
    const responses: Array<Response> = [
      Response.json(trainEntry({ status: "queued" }), { status: 201 }),
      Response.json(trainEntry()),
      Response.json(trainEntry({ status: "cancelled" })),
      Response.json(
        { detail: "pull request #412 carries needs-human; remove the label to add it" },
        { status: 409 },
      ),
      new Response("<html>bad gateway</html>", { status: 502 }),
      Response.json({ detail: "token ak_test is invalid" }, { status: 401 }),
    ];
    yield* runWithService(
      Effect.gen(function* () {
        const svc = yield* AnkraPipelineService.AnkraPipelineService;
        const target = { repositoryId: "repo-1", entryId: "entry-412" };
        const add = { repositoryId: "repo-1", pullRequestNumber: 412 };
        yield* svc.addToMergeTrain({
          ...add,
          headSha: "a".repeat(40),
          readdReason: "main was fixed in #7380",
        });
        yield* svc.moveToMergeTrainFront(target);
        const removed = yield* svc.removeFromMergeTrain(target);
        expect(removed.status).toBe("cancelled");

        const held = yield* svc.addToMergeTrain(add).pipe(Effect.flip);
        expect(held.reason).toBe("conflict");
        expect(held.message).toBe(
          "pull request #412 carries needs-human; remove the label to add it",
        );
        const gateway = yield* svc.addToMergeTrain(add).pipe(Effect.flip);
        expect(gateway.message).toBe("Ankra API request failed with HTTP 502.");
        const denied = yield* svc.addToMergeTrain(add).pipe(Effect.flip);
        expect(denied.message).toBe("Ankra rejected the API token.");
      }),
      {
        settings: makeSettings({ apiToken: "ak_test" }),
        httpHandler: (req) =>
          Effect.sync(() => {
            const body =
              req.body._tag === "Uint8Array" ? new TextDecoder().decode(req.body.body) : "";
            requests.push({
              line: `${req.method} ${new URL(req.url).pathname}`,
              body: body === "" ? null : JSON.parse(body),
            });
            return responses.shift() ?? new Response(null, { status: 500 });
          }),
      },
    );
    const base = "/api/v1/org/pipeline-repositories/repo-1/merge-train/entries";
    expect(requests.slice(0, 4)).toEqual([
      {
        line: `POST ${base}`,
        body: {
          pull_request_number: 412,
          head_sha: "a".repeat(40),
          readd_reason: "main was fixed in #7380",
        },
      },
      { line: `POST ${base}/entry-412/front`, body: null },
      { line: `DELETE ${base}/entry-412`, body: null },
      { line: `POST ${base}`, body: { pull_request_number: 412 } },
    ]);
  }),
);
