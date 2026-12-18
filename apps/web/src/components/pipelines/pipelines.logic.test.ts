import {
  EnvironmentId,
  type AnkraPipelineAuthorityRequest,
  type AnkraPipelineRunDetail,
  type AnkraPipelineRunStep,
  type AnkraPipelineRunSummary,
  type AnkraRepository,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  buildFixPromptFromRun,
  extractAnkraRefFromUrl,
  findFirstErrorLineIndex,
  formatStepDuration,
  pickDefaultStepForRun,
  resolveAuthorityBannerInfo,
  resolveInitialAnkraSelection,
  validateAnkraPipelineSearch,
} from "./pipelines.logic";

function makeRepo(overrides: Partial<AnkraRepository> = {}): AnkraRepository {
  return {
    id: "repo-1",
    organisationId: "org-1",
    provider: "github",
    owner: "acme",
    name: "t3code",
    credentialName: "github-app",
    defaultBranch: "main",
    applicationId: null,
    clusterId: "prod-eu",
    mergeTrainEnabled: true,
    workspacesOnly: false,
    updatedAt: "2026-12-11T00:00:00.000Z",
    lastTrigger: null,
    ...overrides,
  };
}

function makeRun(overrides: Partial<AnkraPipelineRunSummary> = {}): AnkraPipelineRunSummary {
  return {
    id: "run-42",
    runId: "umbrella-exec-42",
    organisationId: "org-1",
    repositoryId: "repo-1",
    applicationId: null,
    definitionId: "def-9",
    runNumber: 42,
    trigger: "pull_request",
    triggerRef: "refs/pull/101/merge",
    headSha: "deadbeef1234567890",
    baseSha: "cafebabe",
    pullRequestNumber: 101,
    status: "concluded",
    outcome: "failure",
    errorClass: "StepFailed",
    errorMessage: "Unit tests failed",
    requestedBy: "octocat",
    authorityState: null,
    authorityDefinitionId: null,
    queuedAt: "2026-12-11T10:00:00.000Z",
    startedAt: "2026-12-11T10:00:05.000Z",
    finishedAt: "2026-12-11T10:01:10.000Z",
    displayTitle: "feat: pipelines UI",
    headBranch: "feat/pipelines",
    portalUrl: "https://platform.ankra.app/next/pipelines/repo-1/runs/run-42?org=org-1",
    ...overrides,
  };
}

function makeStep(overrides: Partial<AnkraPipelineRunStep> = {}): AnkraPipelineRunStep {
  return {
    id: "step-test",
    runId: "run-42",
    stage: "verify",
    stepKey: "test",
    displayName: "Unit tests",
    kind: "command",
    dependsOn: ["install"],
    status: "concluded",
    outcome: "failure",
    exitCode: 1,
    attempt: 1,
    timeoutSeconds: 600,
    startedAt: "2026-12-11T10:00:10.000Z",
    finishedAt: "2026-12-11T10:00:55.000Z",
    cacheResult: "miss",
    errorClass: "TestFailure",
    errorMessage: "1 assertion failed",
    ...overrides,
  };
}

describe("pipelines.logic", () => {
  it("resolves initial repository selection from search repoId, active project remote, or fallback", () => {
    const repoA = makeRepo({ id: "repo-a", owner: "acme", name: "alpha" });
    const repoB = makeRepo({ id: "repo-b", owner: "acme", name: "beta" });

    expect(
      resolveInitialAnkraSelection({
        repositories: [repoA, repoB],
        requestedRepoId: "repo-b",
        activeProject: {
          repositoryIdentity: {
            locator: {
              source: "git-remote",
              remoteName: "origin",
              remoteUrl: "https://github.com/acme/alpha.git",
            },
          },
        },
      })?.id,
    ).toBe("repo-b");

    expect(
      resolveInitialAnkraSelection({
        repositories: [repoA, repoB],
        requestedRepoId: "missing",
        activeProject: {
          repositoryIdentity: {
            locator: {
              source: "git-remote",
              remoteName: "origin",
              remoteUrl: "git@github.com:acme/beta.git",
            },
          },
        },
      })?.id,
    ).toBe("repo-b");

    expect(
      resolveInitialAnkraSelection({
        repositories: [repoA, repoB],
        activeProject: null,
      })?.id,
    ).toBe("repo-a");
  });

  it("formats step durations for completed and active runs", () => {
    expect(formatStepDuration(null, null, 1_000)).toBeNull();
    expect(formatStepDuration("2026-12-11T10:00:00.000Z", "2026-12-11T10:00:00.000Z", 5_000)).toBe(
      "0s",
    );
    expect(formatStepDuration("2026-12-11T10:00:00.000Z", "2026-12-11T10:00:00.450Z", 5_000)).toBe(
      "450ms",
    );
    expect(formatStepDuration("2026-12-11T10:00:00.000Z", "2026-12-11T10:01:05.000Z", 5_000)).toBe(
      "1m 5s",
    );
    expect(
      formatStepDuration("2026-12-11T10:00:00.000Z", null, Date.parse("2026-12-11T10:00:12.000Z")),
    ).toBe("12s");
  });

  it("finds the first error line index while ignoring ANSI escape codes", () => {
    expect(
      findFirstErrorLineIndex([
        { line: "\u001b[32m✓\u001b[0m lint passed" },
        { line: "Running suite..." },
        { line: "\u001b[31merror:\u001b[0m expected true to be false" },
        { line: "Exit code 1" },
      ]),
    ).toBe(2);

    expect(findFirstErrorLineIndex(["Preparing environment", "Tests FAILED in packages/web"])).toBe(
      1,
    );

    expect(findFirstErrorLineIndex(["All checks passed", "Done in 1.2s"])).toBe(-1);
  });

  it("builds a concise troubleshooting prompt from run, step, and log excerpt", () => {
    const prompt = buildFixPromptFromRun(makeRepo(), makeRun(), makeStep(), [
      { line: "Step started" },
      { line: "\u001b[31mAssertionError: expected 1 to equal 2\u001b[0m" },
    ]);

    expect(prompt).toContain("Ankra pipeline run #42 (PR #101) failed in acme/t3code.");
    expect(prompt).toContain("Commit: deadbee");
    expect(prompt).toContain("Run status: failure (run-42)");
    expect(prompt).toContain('Unit tests [test] in stage "verify" (failure, exit code 1)');
    expect(prompt).toContain("AssertionError: expected 1 to equal 2");
    expect(prompt).not.toContain("\u001b[31m");
  });

  it("extracts repoId and runId safely from Ankra portal URLs", () => {
    expect(
      extractAnkraRefFromUrl(
        "https://platform.ankra.app/next/pipelines/repo%201/runs/run-99?org=org-1#line-4",
      ),
    ).toEqual({ repoId: "repo 1", runId: "run-99" });

    expect(extractAnkraRefFromUrl("/pipelines/repo-2/runs/run-7")).toEqual({
      repoId: "repo-2",
      runId: "run-7",
    });

    expect(extractAnkraRefFromUrl("https://github.com/acme/t3code/actions/runs/123")).toBeNull();
    expect(extractAnkraRefFromUrl("not a url")).toBeNull();
  });

  it("validates route search params and picks default failing step", () => {
    expect(
      validateAnkraPipelineSearch({
        environmentId: "env-1",
        repoId: " repo-1 ",
        tab: "logs",
        branch: "",
      }),
    ).toEqual({
      environmentId: EnvironmentId.make("env-1"),
      repoId: "repo-1",
      tab: "logs",
    });

    expect(validateAnkraPipelineSearch({ tab: "bogus" })).toEqual({});

    const detail: Pick<AnkraPipelineRunDetail, "steps"> = {
      steps: [
        makeStep({ id: "s1", stepKey: "checkout", outcome: "success" }),
        makeStep({ id: "s2", stepKey: "test", outcome: "failure" }),
      ],
    };
    expect(pickDefaultStepForRun(detail)?.id).toBe("s2");
    expect(pickDefaultStepForRun(detail, "s1")?.id).toBe("s1");
  });

  it("resolves authority warning banner details from pending requests and run state", () => {
    const requests: AnkraPipelineAuthorityRequest[] = [
      {
        id: "req-1",
        repositoryId: "repo-1",
        applicationId: null,
        definitionId: "def-changed",
        status: "pending",
        headSha: "deadbeef",
        sections: ["build", "deploy"],
        createdAt: "2026-12-11T10:00:00.000Z",
        portalUrl: "https://platform.ankra.app/approvals/req-1",
      },
    ];

    const banner = resolveAuthorityBannerInfo({
      run: makeRun({ authorityState: "changed_on_head", authorityDefinitionId: "def-changed" }),
      authorityRequests: requests,
      repositoryId: "repo-1",
    });

    expect(banner).toEqual({
      definitionId: "def-changed",
      sections: ["build", "deploy"],
      portalUrl: "https://platform.ankra.app/approvals/req-1",
      approveCommand: "ankra pipeline definitions approve def-changed",
      reasonLabel: "Pipeline definition changed on head commit and requires approval.",
      pendingCount: 1,
    });

    expect(
      resolveAuthorityBannerInfo({
        run: makeRun({ status: "concluded", authorityState: null }),
        authorityRequests: [],
        repositoryId: "repo-1",
      }),
    ).toBeNull();
  });
});
