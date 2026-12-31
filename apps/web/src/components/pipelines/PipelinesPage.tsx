import { useAtomValue } from "@effect/atom-react";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import {
  ANKRA_IDLE_POLL_INTERVAL_MS,
  isAnkraPipelineRunActive,
  matchAnkraRepositoryToProject,
} from "@t3tools/client-runtime/state/ankra-pipelines";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import {
  type AnkraMergeTrainEntry,
  type AnkraPipelineRunSummary,
  type AnkraRepository,
} from "@t3tools/contracts/ankraPipeline";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { ankraPortalRepoUrl, normalizeAnkraStepTone } from "@t3tools/shared/ankraPipeline";
import {
  AlertTriangleIcon,
  BotIcon,
  CheckIcon,
  CopyIcon,
  ExternalLinkIcon,
  GitBranchIcon,
  GitCommitHorizontalIcon,
  PlayIcon,
  RotateCcwIcon,
  SettingsIcon,
  SquareIcon,
  WorkflowIcon,
} from "lucide-react";
import { msg, T, useGT, useMessages, Var, type Msg } from "gt-react";
import { useEffect, useState } from "react";

import { useOpenLink } from "~/browser/useOpenLink";
import { isElectron } from "~/env";
import { namedClipboardTarget, writeTextToClipboard } from "~/hooks/useCopyToClipboard";
import { m as resolveMessage } from "~/i18n/messages";
import {
  LAST_USED_PROJECT_STORAGE_KEY,
  lastUsedProjectKeySchema,
  resolveDefaultProjectRef,
  useNewThreadHandler,
} from "~/hooks/useHandleNewThread";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { cn } from "~/lib/utils";
import { ankraPipelinesEnvironment } from "~/state/ankraPipelines";
import { useProjects } from "~/state/entities";
import { useEnvironments } from "~/state/environments";
import { useEnvironmentQuery } from "~/state/query";
import { useAtomCommand } from "~/state/use-atom-command";
import { writeHandoffToComposer } from "../pullRequest/usePullRequestActions";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "../ui/alert";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { RefreshIcon } from "../ui/refresh-icon";
import { ScrollArea } from "../ui/scroll-area";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { SidebarInset } from "../ui/sidebar";
import { Skeleton } from "../ui/skeleton";
import { toastManager } from "../ui/toast";
import {
  WorkspaceBreadcrumb,
  WorkspaceBreadcrumbItem,
  WorkspaceBreadcrumbSeparator,
} from "../WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import type { AddToMergeTrainInput } from "./AnkraAddToMergeTrainDialog";
import { AnkraDispatchDialog } from "./AnkraDispatchDialog";
import { AnkraMergeTrainView } from "./AnkraMergeTrainView";
import { AnkraPipelineStatusIcon } from "./AnkraPipelineStatusIcon";
import { AnkraRunExtrasTabs } from "./AnkraRunExtrasTabs";
import { AnkraStageGraph } from "./AnkraStageGraph";
import { AnkraStepLogsPanel } from "./AnkraStepLogsPanel";
import { isMergeTrainActive } from "./mergeTrain.logic";
import {
  type AnkraPipelineSearchPatch,
  type AnkraPipelineTab,
  ankraToneBadgeVariant,
  buildFixPromptFromRun,
  formatStepDuration,
  isAnkraRunFailing,
  isAnkraRunRunning,
  pickDefaultStepForRun,
  resolveAuthorityBannerInfo,
  resolveInitialAnkraSelection,
  validateAnkraPipelineSearch,
} from "./pipelines.logic";

const LIVE_RUNNING_POLL_MS = 3_000;
const TRIGGER_OPTIONS = [
  "all",
  "pull_request",
  "merge_train",
  "push",
  "schedule",
  "manual",
  "rerun",
] as const;
const STATUS_OPTIONS = ["all", "queued", "running", "concluded"] as const;

const DETAIL_TABS: ReadonlyArray<{ readonly id: AnkraPipelineTab; readonly label: string | Msg }> =
  [
    { id: "summary", label: msg("Summary") },
    { id: "logs", label: msg("Jobs & Logs") },
    { id: "artifacts", label: msg("Artifacts") },
    { id: "tests", label: msg("Tests") },
    { id: "findings", label: msg("Findings") },
  ];

function commandErrorMessage(result: Parameters<typeof squashAtomCommandFailure>[0]): string {
  const error = squashAtomCommandFailure(result);
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message;
  }
  return resolveMessage(msg("Pipeline action failed."));
}

export function PipelinesPage() {
  const gt = useGT();
  const m = useMessages();
  const rawSearch = useSearch({ strict: false }) as Record<string, unknown>;
  const search = validateAnkraPipelineSearch(rawSearch);
  const navigate = useNavigate();
  const openLink = useOpenLink(null);
  const newThread = useNewThreadHandler();
  const { environments } = useEnvironments();
  const projects = useProjects();
  const [lastUsedProjectKey] = useLocalStorage(
    LAST_USED_PROJECT_STORAGE_KEY,
    null,
    lastUsedProjectKeySchema,
  );
  const [dispatchOpen, setDispatchOpen] = useState(false);
  const [livePollingEnabled, setLivePollingEnabled] = useState(true);
  const [copiedCommand, setCopiedCommand] = useState(false);
  const [mutatingAction, setMutatingAction] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const defaultProjectRef = resolveDefaultProjectRef(projects, [], lastUsedProjectKey, true);
  const activeProject =
    defaultProjectRef !== null
      ? (projects.find(
          (project) =>
            project.environmentId === defaultProjectRef.environmentId &&
            project.id === defaultProjectRef.projectId,
        ) ?? null)
      : null;

  const connectedEnvironments = environments.filter(
    (environment) => environment.serverConfig !== null,
  );
  const candidateEnvironments =
    connectedEnvironments.length > 0 ? connectedEnvironments : environments;

  const selectedEnvironmentId: EnvironmentId | null =
    (search.environmentId &&
    candidateEnvironments.some((env) => env.environmentId === search.environmentId)
      ? search.environmentId
      : activeProject &&
          candidateEnvironments.some((env) => env.environmentId === activeProject.environmentId)
        ? activeProject.environmentId
        : candidateEnvironments[0]?.environmentId) ?? null;

  const updateSearch = (patch: AnkraPipelineSearchPatch) => {
    const next: Record<string, unknown> = {
      ...search,
      ...patch,
    };
    const cleaned = validateAnkraPipelineSearch(next);
    void navigate({
      to: "/pipelines",
      search: cleaned,
      replace: true,
    });
  };

  const repositoriesQuery = useEnvironmentQuery(
    selectedEnvironmentId
      ? ankraPipelinesEnvironment.listRepositories({
          environmentId: selectedEnvironmentId,
          input: {},
        })
      : null,
  );

  const repositories = repositoriesQuery.data?.repositories ?? [];
  const configured = repositoriesQuery.data?.configured ?? true;
  const isNotConfiguredFailure =
    repositoriesQuery.failure !== null &&
    typeof repositoriesQuery.failure === "object" &&
    "reason" in repositoriesQuery.failure &&
    repositoriesQuery.failure.reason === "not-configured";
  const showUnconfiguredState =
    selectedEnvironmentId !== null &&
    ((repositoriesQuery.isSuccess && !configured) || isNotConfiguredFailure);

  const selectedRepo: AnkraRepository | null = resolveInitialAnkraSelection({
    repositories,
    activeProject:
      activeProject && activeProject.environmentId === selectedEnvironmentId ? activeProject : null,
    requestedRepoId: search.repoId ?? null,
  });

  const isTrainView = search.view === "train";
  const mergeTrainQuery = useEnvironmentQuery(
    selectedEnvironmentId && selectedRepo && isTrainView
      ? ankraPipelinesEnvironment.getMergeTrain({
          environmentId: selectedEnvironmentId,
          input: { repositoryId: selectedRepo.id },
        })
      : null,
  );

  const runsQuery = useEnvironmentQuery(
    selectedEnvironmentId && selectedRepo && !isTrainView
      ? ankraPipelinesEnvironment.listRuns({
          environmentId: selectedEnvironmentId,
          input: {
            repositoryId: selectedRepo.id,
            limit: 40,
            ...(search.branch ? { branch: search.branch } : {}),
            ...(search.trigger ? { trigger: search.trigger } : {}),
            ...(search.status ? { status: search.status } : {}),
          },
        })
      : null,
  );

  const runs = runsQuery.data?.runs ?? [];
  const selectedRunId = search.runId ?? runs[0]?.id ?? null;

  const runDetailQuery = useEnvironmentQuery(
    selectedEnvironmentId && selectedRepo && selectedRunId && !isTrainView
      ? ankraPipelinesEnvironment.getRun({
          environmentId: selectedEnvironmentId,
          input: {
            repositoryId: selectedRepo.id,
            runId: selectedRunId,
          },
        })
      : null,
  );
  // A linked run can be older than the listed page or outside its filters.
  const selectedRunSummary: AnkraPipelineRunSummary | null =
    runs.find((run) => run.id === selectedRunId) ??
    (runDetailQuery.data?.id === selectedRunId ? runDetailQuery.data : null);

  const authorityQuery = useEnvironmentQuery(
    selectedEnvironmentId && selectedRepo && configured
      ? ankraPipelinesEnvironment.listAuthorityRequests({
          environmentId: selectedEnvironmentId,
          input: {
            repositoryId: selectedRepo.id,
          },
        })
      : null,
  );

  const runDetail = runDetailQuery.data;
  const activeTab: AnkraPipelineTab = search.tab ?? "summary";
  const selectedStep = pickDefaultStepForRun(runDetail, search.stepId ?? null);

  const stepLogsQuery = useEnvironmentQuery(
    selectedEnvironmentId &&
      selectedRepo &&
      selectedRunSummary &&
      selectedStep &&
      activeTab === "logs"
      ? ankraPipelinesEnvironment.getStepLogs({
          environmentId: selectedEnvironmentId,
          input: {
            repositoryId: selectedRepo.id,
            runId: selectedRunSummary.id,
            stepId: selectedStep.id,
          },
        })
      : null,
  );

  const extrasNeeded =
    activeTab === "artifacts" || activeTab === "tests" || activeTab === "findings";
  const runExtrasQuery = useEnvironmentQuery(
    selectedEnvironmentId && selectedRepo && selectedRunSummary && extrasNeeded
      ? ankraPipelinesEnvironment.getRunExtras({
          environmentId: selectedEnvironmentId,
          input: {
            repositoryId: selectedRepo.id,
            runId: selectedRunSummary.id,
          },
        })
      : null,
  );

  const canDispatch = useAtomValue(
    ankraPipelinesEnvironment.dispatchRun.permissionAtom(selectedEnvironmentId),
  );
  const canRerun = useAtomValue(
    ankraPipelinesEnvironment.rerun.permissionAtom(selectedEnvironmentId),
  );
  const canCancel = useAtomValue(
    ankraPipelinesEnvironment.cancel.permissionAtom(selectedEnvironmentId),
  );

  const runDispatch = useAtomCommand(ankraPipelinesEnvironment.dispatchRun);
  const runRerun = useAtomCommand(ankraPipelinesEnvironment.rerun);
  const runCancel = useAtomCommand(ankraPipelinesEnvironment.cancel);
  const canChangeTrain = useAtomValue(
    ankraPipelinesEnvironment.addToMergeTrain.permissionAtom(selectedEnvironmentId),
  );
  const runAddToTrain = useAtomCommand(ankraPipelinesEnvironment.addToMergeTrain);
  const runRemoveFromTrain = useAtomCommand(ankraPipelinesEnvironment.removeFromMergeTrain);
  const runMoveToTrainFront = useAtomCommand(ankraPipelinesEnvironment.moveToMergeTrainFront);

  const anyRunActive =
    isMergeTrainActive(mergeTrainQuery.data) ||
    runs.some((run) => isAnkraPipelineRunActive(run.status)) ||
    (runDetail !== null && isAnkraPipelineRunActive(runDetail.status));
  const selectedRunActive = isAnkraRunRunning(runDetail?.status ?? selectedRunSummary?.status);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives live elapsed duration timers while active pipeline runs are displayed
  useEffect(() => {
    if (!anyRunActive) return;
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1_000);
    return () => window.clearInterval(timer);
  }, [anyRunActive]);

  const refreshAll = () => {
    repositoriesQuery.refresh();
    runsQuery.refresh();
    runDetailQuery.refresh();
    authorityQuery.refresh();
    mergeTrainQuery.refresh();
    if (activeTab === "logs") {
      stepLogsQuery.refresh();
    }
    if (extrasNeeded) {
      runExtrasQuery.refresh();
    }
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- polls active runs every 3s and idle runs every 30s
  useEffect(() => {
    if (!livePollingEnabled || !selectedEnvironmentId || !selectedRepo || showUnconfiguredState) {
      return;
    }
    const intervalMs = anyRunActive ? LIVE_RUNNING_POLL_MS : ANKRA_IDLE_POLL_INTERVAL_MS;
    const timer = window.setInterval(() => {
      runsQuery.refresh();
      runDetailQuery.refresh();
      authorityQuery.refresh();
      mergeTrainQuery.refresh();
      if (activeTab === "logs") {
        stepLogsQuery.refresh();
      }
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [
    activeTab,
    anyRunActive,
    authorityQuery,
    livePollingEnabled,
    mergeTrainQuery,
    runDetailQuery,
    runsQuery,
    selectedEnvironmentId,
    selectedRepo,
    showUnconfiguredState,
    stepLogsQuery,
  ]);

  const handleDispatch = async (input: {
    readonly repositoryId: string;
    readonly ref?: string;
    readonly headSha?: string;
    readonly fullRun?: boolean;
    readonly reason?: string;
  }) => {
    if (!selectedEnvironmentId) {
      return { ok: false as const, error: gt`No connected environment selected.` };
    }
    const result = await runDispatch({
      environmentId: selectedEnvironmentId,
      input,
    });
    if (AsyncResult.isSuccess(result)) {
      updateSearch({
        repoId: result.value.repositoryId,
        runId: result.value.id,
        tab: "summary",
      });
      toastManager.add({
        type: "success",
        title: gt`Dispatched run #${{ runNumber: result.value.runNumber }}`,
      });
      return { ok: true as const, run: result.value };
    }
    const causeError =
      result._tag === "Failure" ? commandErrorMessage(result) : gt`Failed to dispatch workflow.`;
    return { ok: false as const, error: causeError };
  };

  const handleRerun = async (failedOnly: boolean) => {
    if (!selectedEnvironmentId || !selectedRepo || !selectedRunSummary || mutatingAction !== null) {
      return;
    }
    setMutatingAction(failedOnly ? "rerun-failed" : "rerun-all");
    const result = await runRerun({
      environmentId: selectedEnvironmentId,
      input: {
        repositoryId: selectedRepo.id,
        runId: selectedRunSummary.id,
        failedOnly,
      },
    });
    setMutatingAction(null);
    if (AsyncResult.isSuccess(result)) {
      updateSearch({ runId: result.value.id, tab: "summary" });
      toastManager.add({
        type: "success",
        title: failedOnly
          ? gt`Rerunning failed steps (#${{ runNumber: result.value.runNumber }})`
          : gt`Rerunning all steps (#${{ runNumber: result.value.runNumber }})`,
      });
    } else if (result._tag === "Failure") {
      toastManager.add({
        type: "error",
        title: gt`Could not rerun the pipeline`,
        description: commandErrorMessage(result),
      });
    }
  };

  const handleCancel = async () => {
    if (!selectedEnvironmentId || !selectedRepo || !selectedRunSummary || mutatingAction !== null) {
      return;
    }
    setMutatingAction("cancel");
    const result = await runCancel({
      environmentId: selectedEnvironmentId,
      input: {
        repositoryId: selectedRepo.id,
        runId: selectedRunSummary.id,
      },
    });
    setMutatingAction(null);
    if (AsyncResult.isSuccess(result)) {
      toastManager.add({
        type: "info",
        title: gt`Cancelled run #${{ runNumber: selectedRunSummary.runNumber }}`,
      });
    } else if (result._tag === "Failure") {
      toastManager.add({
        type: "error",
        title: gt`Could not cancel the run`,
        description: commandErrorMessage(result),
      });
    }
  };

  const handleAddToTrain = async (input: AddToMergeTrainInput): Promise<string | null> => {
    if (!selectedEnvironmentId || !selectedRepo) return gt`No connected environment selected.`;
    const result = await runAddToTrain({
      environmentId: selectedEnvironmentId,
      input: { repositoryId: selectedRepo.id, ...input },
    });
    if (result._tag === "Failure") {
      mergeTrainQuery.refresh();
      return commandErrorMessage(result);
    }
    toastManager.add({
      type: "success",
      title: `#${input.pullRequestNumber} is on the merge train`,
    });
    return null;
  };

  const handleTrainEntryAction = async (
    entry: AnkraMergeTrainEntry,
    run: typeof runRemoveFromTrain,
    titles: { readonly success: string; readonly failure: string },
  ) => {
    if (!selectedEnvironmentId || !selectedRepo) return;
    const result = await run({
      environmentId: selectedEnvironmentId,
      input: { repositoryId: selectedRepo.id, entryId: entry.id },
    });
    if (result._tag === "Failure") {
      mergeTrainQuery.refresh();
      toastManager.add({
        type: "error",
        title: titles.failure,
        description: commandErrorMessage(result),
      });
      return;
    }
    toastManager.add({ type: "success", title: titles.success });
  };

  const handleSendFailureToAgent = async () => {
    if (!selectedRunSummary) return;
    const prompt = buildFixPromptFromRun(
      selectedRepo,
      selectedRunSummary,
      selectedStep,
      stepLogsQuery.data?.lines ?? [],
    );

    const envProjects = selectedEnvironmentId
      ? projects.filter(
          (project) =>
            project.environmentId === selectedEnvironmentId && project.archivedAt == null,
        )
      : [];
    const matchedProject =
      (selectedRepo ? matchAnkraRepositoryToProject([selectedRepo], activeProject) : null) !==
        null && activeProject?.environmentId === selectedEnvironmentId
        ? activeProject
        : (envProjects.find(
            (project) =>
              selectedRepo !== null &&
              matchAnkraRepositoryToProject([selectedRepo], project) !== null,
          ) ??
          envProjects[0] ??
          null);

    if (matchedProject) {
      const session = await newThread(
        scopeProjectRef(matchedProject.environmentId, matchedProject.id),
        selectedRunSummary.headBranch ? { branch: selectedRunSummary.headBranch } : undefined,
      ).then(
        (res) => res,
        () => null,
      );
      if (session !== null) {
        writeHandoffToComposer(session.draftId, { prompt });
        toastManager.add({
          type: "success",
          title: gt`Failure details added to composer`,
          description: gt`Opened a draft thread in ${{ projectTitle: matchedProject.title }}.`,
        });
        return;
      }
    }

    const copied = await writeTextToClipboard(
      prompt,
      namedClipboardTarget("pipeline failure prompt"),
    ).catch(() => false);
    toastManager.add({
      type: copied ? "success" : "error",
      title: copied ? gt`Copied failure summary` : gt`Could not open a Kiln thread`,
      description: copied
        ? gt`No matching project thread could be opened, so the prompt was copied to your clipboard.`
        : gt`Open a project in Kiln or copy the step logs manually.`,
    });
  };

  const handleCopyApproveCommand = (command: string) => {
    void writeTextToClipboard(command, namedClipboardTarget("Ankra approve command")).then((ok) => {
      if (!ok) return;
      setCopiedCommand(true);
      toastManager.add({ type: "success", title: gt`Copied approve command` });
      window.setTimeout(() => setCopiedCommand(false), 2_000);
    });
  };

  const authorityBanner = resolveAuthorityBannerInfo({
    run: runDetail ?? selectedRunSummary,
    authorityRequests: authorityQuery.data?.requests ?? [],
    repositoryId: selectedRepo?.id ?? null,
  });

  const portalBaseUrl = repositoriesQuery.data?.baseUrl ?? "https://platform.ankra.app";
  const isRefreshing =
    repositoriesQuery.isPending ||
    runsQuery.isPending ||
    runDetailQuery.isPending ||
    mergeTrainQuery.isPending ||
    stepLogsQuery.isPending ||
    runExtrasQuery.isPending;

  const hasFailedSteps = (runDetail?.steps ?? []).some(
    (step) => normalizeAnkraStepTone(step.status, step.outcome).tone === "failure",
  );
  const canSendFailure =
    selectedRunSummary !== null && (isAnkraRunFailing(selectedRunSummary) || hasFailedSteps);

  const selectedRunTone = selectedRunSummary
    ? normalizeAnkraStepTone(
        runDetail?.status ?? selectedRunSummary.status,
        runDetail?.outcome ?? selectedRunSummary.outcome,
      )
    : null;

  const extrasCounts = {
    artifacts: runExtrasQuery.data?.artifacts.length,
    tests: runExtrasQuery.data?.tests?.counts.total,
    findings: runExtrasQuery.data?.findings.length,
  };

  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background text-foreground">
        <WorkspacePageHeader electron={isElectron} className="border-b border-border">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <WorkspaceBreadcrumb ariaLabel={gt`Pipelines breadcrumb`} className="min-w-0">
              <WorkspaceBreadcrumbItem>
                <span className="inline-flex items-center gap-1.5">
                  <WorkflowIcon className="size-4 text-muted-foreground" />
                  <span>
                    <T>Pipelines</T>
                  </span>
                </span>
              </WorkspaceBreadcrumbItem>

              {candidateEnvironments.length > 1 && selectedEnvironmentId ? (
                <>
                  <WorkspaceBreadcrumbSeparator />
                  <WorkspaceBreadcrumbItem>
                    <Select
                      value={selectedEnvironmentId}
                      onValueChange={(value) => {
                        if (!value) return;
                        updateSearch({
                          environmentId: EnvironmentId.make(value),
                          repoId: undefined,
                          runId: undefined,
                          stepId: undefined,
                        });
                      }}
                    >
                      <SelectTrigger
                        aria-label={gt`Pipeline environment`}
                        size="compact"
                        variant="ghost"
                        className="w-auto min-w-0"
                      >
                        <SelectValue>
                          {candidateEnvironments.find(
                            (env) => env.environmentId === selectedEnvironmentId,
                          )?.label ?? selectedEnvironmentId}
                        </SelectValue>
                      </SelectTrigger>
                      <SelectPopup align="start">
                        {candidateEnvironments.map((environment) => (
                          <SelectItem
                            key={environment.environmentId}
                            value={environment.environmentId}
                          >
                            {environment.label}
                          </SelectItem>
                        ))}
                      </SelectPopup>
                    </Select>
                  </WorkspaceBreadcrumbItem>
                </>
              ) : null}

              {selectedRepo ? (
                <>
                  <WorkspaceBreadcrumbSeparator />
                  <WorkspaceBreadcrumbItem className="min-w-0">
                    <Select
                      value={selectedRepo.id}
                      onValueChange={(value) => {
                        if (!value) return;
                        updateSearch({ repoId: value, runId: undefined, stepId: undefined });
                      }}
                    >
                      <SelectTrigger
                        aria-label={gt`Ankra repository`}
                        size="compact"
                        variant="ghost"
                        className="w-auto min-w-0"
                      >
                        <SelectValue>
                          {selectedRepo.owner}/{selectedRepo.name}
                        </SelectValue>
                      </SelectTrigger>
                      <SelectPopup align="start">
                        {repositories.map((repo) => (
                          <SelectItem key={repo.id} value={repo.id}>
                            {repo.owner}/{repo.name}
                          </SelectItem>
                        ))}
                      </SelectPopup>
                    </Select>
                  </WorkspaceBreadcrumbItem>
                </>
              ) : null}
            </WorkspaceBreadcrumb>

            {selectedRepo ? (
              <div className="hidden items-center gap-1.5 md:flex">
                <Badge variant="outline" size="sm">
                  {selectedRepo.defaultBranch}
                </Badge>
                {selectedRepo.clusterId ? (
                  <Badge variant="secondary" size="sm">
                    {selectedRepo.clusterId}
                  </Badge>
                ) : null}
                {selectedRepo.mergeTrainEnabled ? (
                  <Badge variant="info" size="sm">
                    <T>Merge train</T>
                  </Badge>
                ) : null}
              </div>
            ) : null}

            <div className="ms-auto flex shrink-0 items-center gap-2">
              {selectedRepo && !showUnconfiguredState ? (
                <Button
                  type="button"
                  size="xs"
                  variant={livePollingEnabled ? "secondary" : "outline"}
                  aria-pressed={livePollingEnabled}
                  data-ankra-polling-indicator=""
                  onClick={() => setLivePollingEnabled((enabled) => !enabled)}
                >
                  {livePollingEnabled ? (
                    anyRunActive ? (
                      <T>Live · 3s</T>
                    ) : (
                      <T>Auto · 30s</T>
                    )
                  ) : (
                    <T>Polling paused</T>
                  )}
                </Button>
              ) : null}

              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                aria-label={gt`Refresh pipelines`}
                disabled={!selectedEnvironmentId}
                onClick={refreshAll}
              >
                <RefreshIcon size="sm" refreshing={isRefreshing} />
              </Button>

              {selectedRepo && !showUnconfiguredState ? (
                <>
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    disabled={!canDispatch}
                    onClick={() => setDispatchOpen(true)}
                  >
                    <PlayIcon />
                    <T>Dispatch workflow</T>
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    onClick={() =>
                      void openLink(
                        ankraPortalRepoUrl(
                          portalBaseUrl,
                          selectedRepo.id,
                          selectedRepo.organisationId,
                        ),
                      )
                    }
                  >
                    <T>Open in Ankra</T>
                    <ExternalLinkIcon />
                  </Button>
                </>
              ) : null}
            </div>
          </div>
        </WorkspacePageHeader>

        {selectedRepo && !showUnconfiguredState ? (
          <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-2">
            <div role="group" aria-label={gt`Pipelines view`} className="flex gap-1">
              <Button
                type="button"
                size="xs"
                variant={isTrainView ? "ghost" : "secondary"}
                aria-pressed={!isTrainView}
                onClick={() => updateSearch({ view: undefined })}
              >
                <T>Runs</T>
              </Button>
              <Button
                type="button"
                size="xs"
                variant={isTrainView ? "secondary" : "ghost"}
                aria-pressed={isTrainView}
                onClick={() => updateSearch({ view: "train" })}
              >
                <T>Merge train</T>
              </Button>
            </div>
          </div>
        ) : null}

        {selectedRepo && !showUnconfiguredState && !isTrainView ? (
          <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-2">
            <div className="w-48">
              <Input
                type="search"
                size="compact"
                aria-label={gt`Filter runs by branch`}
                placeholder={gt`Filter branch...`}
                value={search.branch ?? ""}
                onChange={(event) =>
                  updateSearch({
                    branch: event.target.value.trim().length > 0 ? event.target.value : undefined,
                    runId: undefined,
                    stepId: undefined,
                  })
                }
              />
            </div>

            <Select
              value={search.trigger ?? "all"}
              onValueChange={(value) =>
                updateSearch({
                  trigger: value && value !== "all" ? value : undefined,
                  runId: undefined,
                  stepId: undefined,
                })
              }
            >
              <SelectTrigger
                aria-label={gt`Filter by trigger`}
                size="compact"
                className="w-36 min-w-0"
              >
                <SelectValue>
                  {search.trigger ? gt`Trigger: ${{ trigger: search.trigger }}` : gt`All triggers`}
                </SelectValue>
              </SelectTrigger>
              <SelectPopup align="start">
                {TRIGGER_OPTIONS.map((option) => (
                  <SelectItem key={option} value={option}>
                    {option === "all" ? <T>All triggers</T> : option}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>

            <Select
              value={search.status ?? "all"}
              onValueChange={(value) =>
                updateSearch({
                  status: value && value !== "all" ? value : undefined,
                  runId: undefined,
                  stepId: undefined,
                })
              }
            >
              <SelectTrigger
                aria-label={gt`Filter by status`}
                size="compact"
                className="w-36 min-w-0"
              >
                <SelectValue>
                  {search.status ? gt`Status: ${{ status: search.status }}` : gt`All statuses`}
                </SelectValue>
              </SelectTrigger>
              <SelectPopup align="start">
                {STATUS_OPTIONS.map((option) => (
                  <SelectItem key={option} value={option}>
                    {option === "all" ? <T>All statuses</T> : option}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          </div>
        ) : null}

        {selectedEnvironmentId === null ? (
          <div className="flex flex-1 items-center justify-center p-8 text-sm text-muted-foreground">
            <T>Connect a T3 Code environment to inspect Ankra pipelines.</T>
          </div>
        ) : showUnconfiguredState ? (
          <div className="flex flex-1 items-center justify-center p-6">
            <div className="max-w-md space-y-4 rounded-xl border border-border bg-card p-6 text-center">
              <div className="mx-auto flex size-10 items-center justify-center rounded-full bg-warning-surface text-warning">
                <SettingsIcon className="size-5" />
              </div>
              <div className="space-y-1.5">
                <h2 className="font-semibold text-base text-foreground">
                  <T>Configure Ankra Pipelines</T>
                </h2>
                <p className="text-sm text-muted-foreground">
                  <T>
                    Add an Ankra API token in Settings to inspect pipeline runs, live DAG stages,
                    logs, and authority approvals.
                  </T>
                </p>
              </div>
              <Button
                type="button"
                onClick={() => void navigate({ to: "/settings/source-control" })}
              >
                <SettingsIcon />
                <T>Configure Ankra Token in Settings</T>
              </Button>
            </div>
          </div>
        ) : repositoriesQuery.error ? (
          <div className="p-6">
            <Alert variant="error">
              <AlertTitle>
                <T>Failed to load Ankra repositories</T>
              </AlertTitle>
              <AlertDescription>{repositoriesQuery.error}</AlertDescription>
              <AlertAction>
                <Button type="button" size="xs" variant="outline" onClick={refreshAll}>
                  <T>Retry</T>
                </Button>
              </AlertAction>
            </Alert>
          </div>
        ) : repositoriesQuery.isPending && repositories.length === 0 ? (
          <div className="grid flex-1 grid-cols-1 gap-4 p-6 md:grid-cols-[20rem_1fr]">
            <div className="space-y-2">
              <Skeleton className="h-16 w-full" />
              <Skeleton className="h-16 w-full" />
              <Skeleton className="h-16 w-full" />
            </div>
            <Skeleton className="h-72 w-full" />
          </div>
        ) : repositories.length === 0 ? (
          <div className="flex flex-1 items-center justify-center p-8 text-sm text-muted-foreground">
            <T>No Ankra repositories found for this environment.</T>
          </div>
        ) : isTrainView && selectedRepo ? (
          <AnkraMergeTrainView
            key={`${selectedEnvironmentId}:${selectedRepo.id}`}
            repository={selectedRepo}
            train={mergeTrainQuery.data}
            isPending={mergeTrainQuery.isPending}
            error={mergeTrainQuery.error}
            nowMs={Math.max(nowMs, mergeTrainQuery.dataUpdatedAt)}
            canChange={canChangeTrain}
            onRetry={() => mergeTrainQuery.refresh()}
            onAdd={handleAddToTrain}
            onRemove={(entry) =>
              handleTrainEntryAction(entry, runRemoveFromTrain, {
                success: `Removed #${entry.pullRequestNumber} from the merge train`,
                failure: `Could not remove #${entry.pullRequestNumber}`,
              })
            }
            onMoveToFront={(entry) =>
              handleTrainEntryAction(entry, runMoveToTrainFront, {
                success: `Moved #${entry.pullRequestNumber} to the front`,
                failure: `Could not move #${entry.pullRequestNumber}`,
              })
            }
            onOpenRun={(runId) =>
              updateSearch({
                view: undefined,
                runId,
                stepId: undefined,
                tab: "summary",
                branch: undefined,
                trigger: undefined,
                status: undefined,
              })
            }
            onOpenPullRequest={(number) =>
              void openLink(
                `https://github.com/${encodeURIComponent(selectedRepo.owner)}/${encodeURIComponent(selectedRepo.name)}/pull/${number}`,
              )
            }
            onOpenPortal={() =>
              void openLink(
                ankraPortalRepoUrl(portalBaseUrl, selectedRepo.id, selectedRepo.organisationId),
              )
            }
          />
        ) : (
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            {authorityBanner ? (
              <div className="border-b border-border px-4 py-2.5">
                <Alert variant="warning" data-ankra-authority-banner="">
                  <AlertTriangleIcon />
                  <AlertTitle>
                    {authorityBanner.definitionId ? (
                      <T>
                        Authority approval required · <Var>{authorityBanner.definitionId}</Var>
                      </T>
                    ) : (
                      <T>Authority approval required</T>
                    )}
                  </AlertTitle>
                  <AlertDescription>
                    <div className="space-y-2">
                      <p>{authorityBanner.reasonLabel}</p>
                      {authorityBanner.sections.length > 0 ? (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-xs font-medium">
                            <T>Protected sections:</T>
                          </span>
                          {authorityBanner.sections.map((section) => (
                            <Badge key={section} variant="warning" size="sm">
                              {section}
                            </Badge>
                          ))}
                        </div>
                      ) : null}
                      {authorityBanner.approveCommand ? (
                        <div className="flex flex-wrap items-center gap-2 pt-0.5">
                          <code className="rounded bg-background/80 px-2 py-1 font-mono text-xs text-foreground">
                            {authorityBanner.approveCommand}
                          </code>
                          <Button
                            type="button"
                            size="xs"
                            variant="outline"
                            onClick={() =>
                              authorityBanner.approveCommand &&
                              handleCopyApproveCommand(authorityBanner.approveCommand)
                            }
                          >
                            {copiedCommand ? <CheckIcon /> : <CopyIcon />}
                            {copiedCommand ? <T>Copied</T> : <T>Copy command</T>}
                          </Button>
                          {authorityBanner.portalUrl ? (
                            <Button
                              type="button"
                              size="xs"
                              variant="warning-outline"
                              onClick={() =>
                                authorityBanner.portalUrl &&
                                void openLink(authorityBanner.portalUrl)
                              }
                            >
                              <T>Open in Ankra Approvals</T>
                              <ExternalLinkIcon />
                            </Button>
                          ) : null}
                        </div>
                      ) : authorityBanner.portalUrl ? (
                        <div>
                          <Button
                            type="button"
                            size="xs"
                            variant="warning-outline"
                            onClick={() =>
                              authorityBanner.portalUrl && void openLink(authorityBanner.portalUrl)
                            }
                          >
                            <T>Open in Ankra Approvals</T>
                            <ExternalLinkIcon />
                          </Button>
                        </div>
                      ) : null}
                    </div>
                  </AlertDescription>
                </Alert>
              </div>
            ) : null}

            <div className="flex min-h-0 flex-1 flex-col overflow-hidden md:flex-row">
              <aside className="flex max-h-64 shrink-0 flex-col border-b border-border md:max-h-none md:w-80 md:border-r md:border-b-0 lg:w-96">
                <div className="flex items-center justify-between border-b border-border px-3 py-2 text-xs font-medium text-muted-foreground">
                  <span>
                    <T>
                      Runs (<Var>{runs.length}</Var>)
                    </T>
                  </span>
                  {search.branch || search.trigger || search.status ? (
                    <button
                      type="button"
                      className="cursor-pointer text-xs text-foreground hover:underline"
                      onClick={() =>
                        updateSearch({
                          branch: undefined,
                          trigger: undefined,
                          status: undefined,
                        })
                      }
                    >
                      <T>Clear filters</T>
                    </button>
                  ) : null}
                </div>

                <ScrollArea className="min-h-0 flex-1">
                  {runsQuery.error ? (
                    <div className="p-3">
                      <Alert variant="error">
                        <AlertDescription>{runsQuery.error}</AlertDescription>
                      </Alert>
                    </div>
                  ) : runsQuery.isPending && runs.length === 0 ? (
                    <div className="space-y-2 p-3">
                      <Skeleton className="h-14 w-full" />
                      <Skeleton className="h-14 w-full" />
                      <Skeleton className="h-14 w-full" />
                    </div>
                  ) : runs.length === 0 ? (
                    <div className="p-6 text-center text-xs text-muted-foreground">
                      <T>No pipeline runs matched these filters.</T>
                    </div>
                  ) : (
                    <div className="divide-y divide-border" data-ankra-runs-list="">
                      {runs.map((run) => {
                        const isSelected = run.id === selectedRunSummary?.id;
                        const duration = formatStepDuration(run.startedAt, run.finishedAt, nowMs);
                        const title =
                          run.displayTitle ??
                          (run.pullRequestNumber !== null
                            ? gt`PR #${{ pullRequestNumber: run.pullRequestNumber }}`
                            : gt`Run #${{ runNumber: run.runNumber }}`);

                        return (
                          <button
                            key={run.id}
                            type="button"
                            data-ankra-run-item={run.id}
                            aria-current={isSelected ? "true" : undefined}
                            onClick={() =>
                              updateSearch({
                                runId: run.id,
                                stepId: undefined,
                              })
                            }
                            className={cn(
                              "flex w-full cursor-pointer items-start gap-2.5 px-3 py-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                              isSelected ? "bg-accent/70" : "hover:bg-accent/35",
                            )}
                          >
                            <div className="mt-0.5">
                              <AnkraPipelineStatusIcon status={run.status} outcome={run.outcome} />
                            </div>
                            <div className="min-w-0 flex-1 space-y-1">
                              <div className="flex items-center justify-between gap-2">
                                <span className="min-w-0 flex-1 truncate font-medium text-xs text-foreground">
                                  {title}
                                </span>
                                <span className="shrink-0 font-mono text-xs text-muted-foreground tabular-nums">
                                  #{run.runNumber}
                                </span>
                              </div>
                              <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                                <Badge variant="outline" size="sm">
                                  {run.trigger}
                                </Badge>
                                {run.pullRequestNumber !== null ? (
                                  <Badge variant="secondary" size="sm">
                                    <T>
                                      PR #<Var>{run.pullRequestNumber}</Var>
                                    </T>
                                  </Badge>
                                ) : null}
                                <span className="truncate font-mono">
                                  {run.headBranch ?? run.triggerRef}
                                </span>
                              </div>
                              <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                                <span className="truncate font-mono">
                                  {run.headSha.slice(0, 7)}
                                  {run.requestedBy ? ` · ${run.requestedBy}` : ""}
                                </span>
                                {duration ? (
                                  <span className="shrink-0 tabular-nums">{duration}</span>
                                ) : null}
                              </div>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </ScrollArea>
              </aside>

              <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
                {selectedRunSummary === null ? (
                  <div className="flex flex-1 items-center justify-center p-8 text-sm text-muted-foreground">
                    {runDetailQuery.error ??
                      (runDetailQuery.isPending
                        ? gt`Loading run...`
                        : gt`Select a pipeline run to inspect its DAG stages, logs, and artifacts.`)}
                  </div>
                ) : (
                  <>
                    <div className="flex flex-col gap-3 border-b border-border px-4 py-3">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <AnkraPipelineStatusIcon
                              status={runDetail?.status ?? selectedRunSummary.status}
                              outcome={runDetail?.outcome ?? selectedRunSummary.outcome}
                            />
                            <h2 className="font-semibold text-base text-foreground">
                              #{selectedRunSummary.runNumber} ·{" "}
                              {selectedRunSummary.displayTitle ?? selectedRunSummary.triggerRef}
                            </h2>
                            {selectedRunTone ? (
                              <Badge
                                variant={ankraToneBadgeVariant(selectedRunTone.tone)}
                                size="sm"
                              >
                                {selectedRunTone.label}
                              </Badge>
                            ) : null}
                            {selectedRunSummary.authorityState ? (
                              <Badge variant="warning" size="sm">
                                {selectedRunSummary.authorityState}
                              </Badge>
                            ) : null}
                          </div>

                          <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                            <span className="inline-flex items-center gap-1 font-mono">
                              <GitBranchIcon className="size-3.5" />
                              {selectedRunSummary.headBranch ?? selectedRunSummary.triggerRef}
                            </span>
                            <span className="inline-flex items-center gap-1 font-mono">
                              <GitCommitHorizontalIcon className="size-3.5" />
                              {selectedRunSummary.headSha.slice(0, 7)}
                            </span>
                            <span>
                              <T>
                                Trigger: <Var>{selectedRunSummary.trigger}</Var>
                              </T>
                            </span>
                            {selectedRunSummary.requestedBy ? (
                              <span>
                                <T>
                                  By <Var>{selectedRunSummary.requestedBy}</Var>
                                </T>
                              </span>
                            ) : null}
                            {formatStepDuration(
                              selectedRunSummary.startedAt,
                              selectedRunSummary.finishedAt,
                              nowMs,
                            ) ? (
                              <span className="tabular-nums">
                                <T>
                                  Duration:{" "}
                                  <Var>
                                    {formatStepDuration(
                                      selectedRunSummary.startedAt,
                                      selectedRunSummary.finishedAt,
                                      nowMs,
                                    )}
                                  </Var>
                                </T>
                              </span>
                            ) : null}
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <Button
                            type="button"
                            size="xs"
                            variant="outline"
                            disabled={
                              !canRerun ||
                              mutatingAction !== null ||
                              selectedRunActive ||
                              !hasFailedSteps
                            }
                            onClick={() => void handleRerun(true)}
                          >
                            <RotateCcwIcon />
                            <T>Rerun failed</T>
                          </Button>
                          <Button
                            type="button"
                            size="xs"
                            variant="outline"
                            disabled={!canRerun || mutatingAction !== null || selectedRunActive}
                            onClick={() => void handleRerun(false)}
                          >
                            <RotateCcwIcon />
                            <T>Rerun all</T>
                          </Button>
                          {selectedRunActive ? (
                            <Button
                              type="button"
                              size="xs"
                              variant="destructive-outline"
                              disabled={!canCancel || mutatingAction !== null}
                              onClick={() => void handleCancel()}
                            >
                              <SquareIcon />
                              <T>Cancel</T>
                            </Button>
                          ) : null}
                          {canSendFailure ? (
                            <Button
                              type="button"
                              size="xs"
                              variant="default"
                              onClick={() => void handleSendFailureToAgent()}
                            >
                              <BotIcon />
                              <T>Send failure to Kiln agent</T>
                            </Button>
                          ) : null}
                          <Button
                            type="button"
                            size="xs"
                            variant="ghost"
                            onClick={() => void openLink(selectedRunSummary.portalUrl)}
                          >
                            <ExternalLinkIcon />
                            <T>Portal</T>
                          </Button>
                        </div>
                      </div>

                      {selectedRunSummary.errorMessage || runDetail?.fullRunMessage ? (
                        <p className="rounded-md border border-error/30 bg-error-surface/50 px-3 py-1.5 text-xs text-error-foreground">
                          {runDetail?.fullRunMessage ?? selectedRunSummary.errorMessage}
                        </p>
                      ) : null}

                      <div
                        role="tablist"
                        aria-label={gt`Pipeline run views`}
                        className="flex flex-wrap gap-1"
                      >
                        {DETAIL_TABS.map((tab) => {
                          const isActive = activeTab === tab.id;
                          const count =
                            tab.id === "artifacts"
                              ? extrasCounts.artifacts
                              : tab.id === "tests"
                                ? extrasCounts.tests
                                : tab.id === "findings"
                                  ? extrasCounts.findings
                                  : undefined;
                          return (
                            <button
                              key={tab.id}
                              type="button"
                              role="tab"
                              aria-selected={isActive}
                              onClick={() => updateSearch({ tab: tab.id })}
                              className={cn(
                                "inline-flex cursor-pointer items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                                isActive
                                  ? "bg-accent text-accent-foreground"
                                  : "text-muted-foreground hover:bg-accent/40 hover:text-foreground",
                              )}
                            >
                              <span>{m(tab.label)}</span>
                              {count !== undefined && count > 0 ? (
                                <Badge variant="secondary" size="sm">
                                  {count}
                                </Badge>
                              ) : null}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {activeTab === "logs" ? (
                      <div className="flex min-h-0 flex-1 flex-col p-4">
                        <AnkraStepLogsPanel
                          steps={runDetail?.steps ?? []}
                          selectedStepId={selectedStep?.id ?? null}
                          onSelectStep={(stepId) => updateSearch({ stepId, tab: "logs" })}
                          logs={stepLogsQuery.data}
                          isPending={stepLogsQuery.isPending || runDetailQuery.isPending}
                          error={stepLogsQuery.error}
                          onRetry={() => stepLogsQuery.refresh()}
                          nowMs={nowMs}
                          isRunActive={selectedRunActive}
                        />
                      </div>
                    ) : (
                      <ScrollArea className="min-h-0 flex-1">
                        <div className="p-4">
                          {activeTab === "summary" ? (
                            runDetailQuery.error ? (
                              <Alert variant="error">
                                <AlertTitle>
                                  <T>Failed to load run details</T>
                                </AlertTitle>
                                <AlertDescription>{runDetailQuery.error}</AlertDescription>
                                <AlertAction>
                                  <Button
                                    type="button"
                                    size="xs"
                                    variant="outline"
                                    onClick={() => runDetailQuery.refresh()}
                                  >
                                    <T>Retry</T>
                                  </Button>
                                </AlertAction>
                              </Alert>
                            ) : runDetailQuery.isPending && runDetail === null ? (
                              <Skeleton className="h-52 w-full" />
                            ) : (
                              <AnkraStageGraph
                                steps={runDetail?.steps ?? []}
                                selectedStepId={selectedStep?.id ?? null}
                                onSelectStep={(stepId) => updateSearch({ stepId, tab: "logs" })}
                                nowMs={nowMs}
                              />
                            )
                          ) : (
                            <AnkraRunExtrasTabs
                              activeTab={activeTab}
                              extras={runExtrasQuery.data}
                              steps={runDetail?.steps ?? []}
                              isPending={runExtrasQuery.isPending}
                              error={runExtrasQuery.error}
                              onRetry={() => runExtrasQuery.refresh()}
                              onJumpToStep={(stepId) => updateSearch({ stepId, tab: "logs" })}
                            />
                          )}
                        </div>
                      </ScrollArea>
                    )}
                  </>
                )}
              </main>
            </div>
          </div>
        )}
      </div>

      <AnkraDispatchDialog
        open={dispatchOpen}
        onOpenChange={setDispatchOpen}
        repository={selectedRepo}
        defaultRef={search.branch ?? selectedRepo?.defaultBranch ?? "main"}
        canDispatch={canDispatch}
        onDispatch={handleDispatch}
      />
    </SidebarInset>
  );
}
