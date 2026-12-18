import {
  EnvironmentId,
  PositiveInt,
  ProjectId,
  SourceControlProviderKind,
  type AnkraPipelineAuthorityRequest,
  type AnkraPipelineRunDetail,
  type AnkraPipelineRunSummary,
  type AnkraPipelineStepLogsResult,
  type AnkraRepository,
  type PullRequestDetailView,
} from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

const state = vi.hoisted(() => ({
  envId: "env-ankra-test" as EnvironmentId,
  configured: true,
  canWrite: true,
  repositories: [] as ReadonlyArray<AnkraRepository>,
  runs: [] as ReadonlyArray<AnkraPipelineRunSummary>,
  runDetails: {} as Record<string, AnkraPipelineRunDetail>,
  stepLogs: {} as Record<string, AnkraPipelineStepLogsResult>,
  authorityRequests: [] as ReadonlyArray<AnkraPipelineAuthorityRequest>,
  dispatchSpy: vi.fn(),
  rerunSpy: vi.fn(),
  cancelSpy: vi.fn(),
  openLinkSpy: vi.fn(),
  newThreadSpy: vi.fn(),
}));

type TestScenarioState = typeof state;

vi.mock(import("~/state/environments"), async (original) => ({
  ...(await original()),
  useEnvironments: () => ({
    isReady: true,
    networkStatus: "online",
    environments: [
      {
        environmentId: state.envId,
        label: "Local Host",
        serverConfig: {},
      } as never,
    ],
    presentationById: new Map(),
  }),
}));

vi.mock(import("~/state/entities"), async (original) => ({
  ...(await original()),
  useProjects: () => [],
}));

vi.mock(import("~/hooks/useHandleNewThread"), async (original) => ({
  ...(await original()),
  useNewThreadHandler: () => state.newThreadSpy,
}));

vi.mock(import("~/browser/useOpenLink"), () => ({
  useOpenLink: () => state.openLinkSpy,
}));

vi.mock(import("~/state/ankraPipelines"), async () => {
  const { Atom } = await import("effect/reactivity");
  const allowedAtom = Atom.make(true);
  const deniedAtom = Atom.make(false);
  return {
    ankraPipelinesEnvironment: {
      listRepositories: (target: unknown) =>
        ({ __ankraQuery: "listRepositories", target }) as never,
      listRuns: (target: unknown) => ({ __ankraQuery: "listRuns", target }) as never,
      getRun: (target: unknown) => ({ __ankraQuery: "getRun", target }) as never,
      getStepLogs: (target: unknown) => ({ __ankraQuery: "getStepLogs", target }) as never,
      getRunExtras: (target: unknown) => ({ __ankraQuery: "getRunExtras", target }) as never,
      listAuthorityRequests: (target: unknown) =>
        ({ __ankraQuery: "listAuthorityRequests", target }) as never,
      dispatchRun: {
        label: "dispatchRun",
        permissionAtom: () => (state.canWrite ? allowedAtom : deniedAtom),
      } as never,
      rerun: {
        label: "rerun",
        permissionAtom: () => (state.canWrite ? allowedAtom : deniedAtom),
      } as never,
      cancel: {
        label: "cancel",
        permissionAtom: () => (state.canWrite ? allowedAtom : deniedAtom),
      } as never,
    },
  };
});

vi.mock(import("~/state/query"), async (original) => ({
  ...(await original()),
  useEnvironmentQuery: ((descriptor: unknown) => {
    const refresh = () => {};
    if (!descriptor || typeof descriptor !== "object" || !("__ankraQuery" in descriptor)) {
      return {
        data: null,
        dataUpdatedAt: 0,
        error: null,
        failure: null,
        isPending: false,
        isSuccess: false,
        refresh,
      };
    }
    const q = descriptor as {
      readonly __ankraQuery: string;
      readonly target: { readonly input?: Record<string, unknown> };
    };
    const input = q.target?.input ?? {};

    let data: unknown = null;
    if (q.__ankraQuery === "listRepositories") {
      data = {
        configured: state.configured,
        baseUrl: "https://platform.ankra.app",
        authSource: state.configured ? "settings" : "none",
        repositories: state.configured ? state.repositories : [],
      };
    } else if (q.__ankraQuery === "listRuns") {
      data = { runs: state.runs, nextCursor: null };
    } else if (q.__ankraQuery === "getRun") {
      const runId = String(input.runId ?? "");
      data = state.runDetails[runId] ?? null;
    } else if (q.__ankraQuery === "getStepLogs") {
      const stepId = String(input.stepId ?? "");
      data = state.stepLogs[stepId] ?? null;
    } else if (q.__ankraQuery === "getRunExtras") {
      data = { artifacts: [], tests: null, findings: [] };
    } else if (q.__ankraQuery === "listAuthorityRequests") {
      data = { requests: state.authorityRequests };
    }

    return {
      data,
      dataUpdatedAt: 1,
      error: null,
      failure: null,
      isPending: false,
      isSuccess: true,
      refresh,
    };
  }) as never,
}));

vi.mock(import("~/state/use-atom-command"), async (original) => ({
  ...(await original()),
  useAtomCommand: ((cmd: { readonly label?: string }) => {
    if (cmd.label === "dispatchRun") return state.dispatchSpy;
    if (cmd.label === "rerun") return state.rerunSpy;
    if (cmd.label === "cancel") return state.cancelSpy;
    return () => Promise.resolve({ _tag: "Initial", waiting: false });
  }) as never,
}));

import { render } from "../../../test/render";
import { PullRequestChecksTab } from "../pullRequest/PullRequestChecksTab";
import { SidebarProvider } from "../ui/sidebar";
import { PipelinesPage } from "./PipelinesPage";

function makeRepo(): AnkraRepository {
  return {
    id: "repo-1",
    organisationId: "org-1",
    provider: "github",
    owner: "acme",
    name: "t3code",
    credentialName: "github-app",
    defaultBranch: "main",
    applicationId: null,
    clusterId: "eu-west-1",
    mergeTrainEnabled: true,
    workspacesOnly: false,
    updatedAt: "2026-12-11T00:00:00.000Z",
    lastTrigger: null,
  };
}

function makeFailedDetail(): AnkraPipelineRunDetail {
  return {
    id: "run-42",
    runId: "umbrella-exec-42",
    organisationId: "org-1",
    repositoryId: "repo-1",
    applicationId: null,
    definitionId: "def-auth",
    runNumber: 42,
    trigger: "pull_request",
    triggerRef: "refs/pull/101/merge",
    headSha: "deadbeef123456",
    baseSha: "cafebabe",
    pullRequestNumber: 101,
    status: "concluded",
    outcome: "failure",
    errorClass: "StepFailed",
    errorMessage: "Test suite exited with code 1",
    requestedBy: "octocat",
    authorityState: "changed_on_head",
    authorityDefinitionId: "def-auth",
    queuedAt: "2026-12-11T10:00:00.000Z",
    startedAt: "2026-12-11T10:00:02.000Z",
    finishedAt: "2026-12-11T10:01:02.000Z",
    displayTitle: "feat: pipelines ui",
    headBranch: "feat/pipelines",
    portalUrl: "https://platform.ankra.app/next/pipelines/repo-1/runs/run-42?org=org-1",
    fullRunMessage: null,
    steps: [
      {
        id: "step-checkout",
        runId: "run-42",
        stage: "prepare",
        stepKey: "checkout",
        displayName: "Checkout",
        kind: "command",
        dependsOn: [],
        status: "concluded",
        outcome: "success",
        exitCode: 0,
        attempt: 1,
        timeoutSeconds: 120,
        startedAt: "2026-12-11T10:00:02.000Z",
        finishedAt: "2026-12-11T10:00:05.000Z",
        cacheResult: "hit",
        errorClass: null,
        errorMessage: null,
      },
      {
        id: "step-test",
        runId: "run-42",
        stage: "verify",
        stepKey: "test-web",
        displayName: "Web unit tests",
        kind: "command",
        dependsOn: ["checkout"],
        status: "concluded",
        outcome: "failure",
        exitCode: 1,
        attempt: 1,
        timeoutSeconds: 600,
        startedAt: "2026-12-11T10:00:06.000Z",
        finishedAt: "2026-12-11T10:00:50.000Z",
        cacheResult: "miss",
        errorClass: "AssertionError",
        errorMessage: "Expected PipelinesPage to pass",
      },
    ],
  };
}

function setup(overrides: Partial<TestScenarioState> = {}) {
  const detail = makeFailedDetail();
  state.configured = true;
  state.canWrite = true;
  state.repositories = [makeRepo()];
  state.runs = [detail];
  state.runDetails = { [detail.id]: detail };
  state.stepLogs = {
    "step-test": {
      stepId: "step-test",
      source: "stream",
      lines: [
        { seq: 1, line: "\u001b[32mRunning vitest suite...\u001b[0m", stream: "stdout" },
        { seq: 2, line: "\u001b[31merror: 1 test failed\u001b[0m", stream: "stderr" },
      ],
      retentionExpired: false,
      note: null,
    },
  };
  state.authorityRequests = [
    {
      id: "auth-1",
      repositoryId: "repo-1",
      applicationId: null,
      definitionId: "def-auth",
      status: "pending",
      headSha: "deadbeef123456",
      sections: ["build", "deploy"],
      createdAt: "2026-12-11T10:00:00.000Z",
      portalUrl: "https://platform.ankra.app/approvals/auth-1",
    },
  ];
  state.dispatchSpy.mockReset();
  state.rerunSpy.mockReset();
  state.cancelSpy.mockReset();
  state.openLinkSpy.mockReset();
  state.newThreadSpy.mockReset();
  state.rerunSpy.mockResolvedValue({ _tag: "Success", value: detail });
  state.cancelSpy.mockResolvedValue({ _tag: "Success", value: detail });
  state.openLinkSpy.mockResolvedValue(undefined);
  Object.assign(state, overrides);
}

it("renders runs, DAG stages, authority warning, and ANSI step logs on step click", async () => {
  setup();
  await using screen = await render(
    <SidebarProvider>
      <PipelinesPage />
    </SidebarProvider>,
    { router: "/pipelines" },
  );

  await expect.element(screen.getByText("#42")).toBeInTheDocument();
  await expect.element(screen.getByText("PR #101")).toBeInTheDocument();

  const banner = screen.container.querySelector("[data-ankra-authority-banner]");
  expect(banner).not.toBeNull();
  expect(banner?.textContent).toContain("def-auth");
  expect(banner?.textContent).toContain("ankra pipeline definitions approve def-auth");

  const testStepCard = screen.container.querySelector('[data-ankra-step-card="test-web"]');
  expect(testStepCard).not.toBeNull();
  await userEvent.click(testStepCard as HTMLElement);

  await expect
    .element(screen.getByRole("tab", { name: "Jobs & Logs" }))
    .toHaveAttribute("aria-selected", "true");

  await expect.element(screen.getByText("Running vitest suite...")).toBeInTheDocument();
  await expect.element(screen.getByText("error: 1 test failed")).toBeInTheDocument();

  const errorSpan = screen.getByText("error: 1 test failed");
  expect(errorSpan.element().className).toContain("text-error-foreground");
  expect(screen.container.textContent).not.toContain("\u001b[31m");

  await userEvent.click(screen.getByRole("button", { name: "Jump to first error" }));
  const lineNode = screen.container.querySelector('[data-line-index="1"]');
  expect(lineNode?.className).toContain("bg-warning-surface/70");

  await userEvent.click(screen.getByRole("button", { name: "Rerun failed" }));
  expect(state.rerunSpy).toHaveBeenCalledWith({
    environmentId: EnvironmentId.make(state.envId),
    input: {
      repositoryId: "repo-1",
      runId: "run-42",
      failedOnly: true,
    },
  });
});

it("disables mutation controls when sourceControl:write permission is absent", async () => {
  const runningDetail: AnkraPipelineRunDetail = {
    ...makeFailedDetail(),
    status: "running",
    outcome: null,
    finishedAt: null,
  };
  setup({
    canWrite: false,
    runs: [runningDetail],
    runDetails: { [runningDetail.id]: runningDetail },
    authorityRequests: [],
  });

  await using screen = await render(
    <SidebarProvider>
      <PipelinesPage />
    </SidebarProvider>,
    { router: "/pipelines" },
  );

  await expect.element(screen.getByRole("button", { name: "Dispatch workflow" })).toBeDisabled();
  await expect.element(screen.getByRole("button", { name: "Rerun failed" })).toBeDisabled();
  await expect.element(screen.getByRole("button", { name: "Rerun all" })).toBeDisabled();
  await expect.element(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
});

it("shows Settings CTA when Ankra API token is unconfigured", async () => {
  setup({ configured: false, repositories: [], runs: [] });

  await using screen = await render(
    <SidebarProvider>
      <PipelinesPage />
    </SidebarProvider>,
    { router: "/pipelines" },
  );

  const configureButton = screen.getByRole("button", {
    name: "Configure Ankra Token in Settings",
  });
  await expect.element(configureButton).toBeInTheDocument();
  await userEvent.click(configureButton);

  await vi.waitFor(() =>
    expect(screen.router?.state.location.pathname).toBe("/settings/source-control"),
  );
});

it("navigates in-app from PullRequestChecksTab Ankra build to /pipelines", async () => {
  setup();
  const detail: PullRequestDetailView = {
    provider: SourceControlProviderKind.make("github"),
    projectId: ProjectId.make("project-1"),
    projectTitle: "Project One",
    workspaceRoot: "/workspace",
    repository: "acme/t3code",
    number: 101,
    title: "feat: pipelines ui",
    body: "",
    url: "https://github.com/acme/t3code/pull/101",
    author: { login: "alice", name: null, avatarUrl: null },
    viewer: "alice",
    state: "open",
    isDraft: false,
    mergeability: "mergeable",
    additions: 10,
    deletions: 2,
    changedFiles: 2,
    headBranch: "feat/pipelines",
    baseBranch: "main",
    createdAt: "2026-12-11T00:00:00.000Z",
    updatedAt: "2026-12-11T00:00:00.000Z",
    mergedAt: null,
    closedAt: null,
    reviewers: [],
    labels: [],
    checks: [],
    comments: [],
    commentCount: 0,
    commentsTruncated: false,
    reviewThreads: [],
    commits: [],
    mergeCapabilities: { merge: true, squash: true, rebase: true },
    capabilities: {
      diff: true,
      comment: true,
      search: true,
      actions: [],
      mergeMethods: ["squash"],
      review: { inlineComment: false, reply: false, resolve: false, verdicts: [] },
      reviewers: { request: false, listCandidates: false },
      edit: { changeRequest: true, comment: true },
    },
    viewerPermissions: {
      actions: [],
      comment: true,
      resolve: false,
      verdicts: [],
      requestReviewers: false,
    },
    pipeline: {
      headSha: "deadbeef123456",
      gates: [],
      buildsDetail: null,
      builds: [
        {
          system: "Ankra",
          name: "Ankra CI",
          status: "failure",
          url: "https://platform.ankra.app/next/pipelines/repo-1/runs/run-42?org=org-1",
          number: PositiveInt.make(42),
          durationMs: 60_000,
          commit: "verified",
          jobs: [],
          jobsSource: "ci",
          jobsDetail: null,
        },
      ],
    },
  };

  await using screen = await render(
    <PullRequestChecksTab detail={detail} threadRef={null} scrollerRef={() => {}} />,
    { router: "/pull-requests" },
  );

  const openPipelinesBtn = screen.getByRole("button", { name: "Open in Pipelines" });
  await expect.element(openPipelinesBtn).toBeInTheDocument();
  await expect.element(screen.getByRole("button", { name: "Open in Ankra" })).toBeInTheDocument();

  await userEvent.click(openPipelinesBtn);
  await vi.waitFor(() => {
    expect(screen.router?.state.location.pathname).toBe("/pipelines");
    expect(screen.router?.state.location.search).toEqual({
      repoId: "repo-1",
      runId: "run-42",
      branch: "feat/pipelines",
    });
  });
  void page;
});
