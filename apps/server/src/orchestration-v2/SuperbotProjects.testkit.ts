import { EventId, type ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import * as SecretResolver from "@t3tools/secret-provider-core/server/SecretResolver";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as ServerConfig from "../config.ts";
import * as CheckpointStore from "../checkpointing/CheckpointStore.ts";
import * as GitWorkflow from "../git/GitWorkflowService.ts";
import * as ManagedProjectFolders from "../project/ManagedProjectFolders.ts";
import * as ProjectCloneTracker from "../project/ProjectCloneTracker.ts";
import * as RuntimeLayer from "./runtimeLayer.ts";
import * as ProjectEnrichmentService from "../project/ProjectEnrichmentService.ts";
import * as ProjectFaviconResolver from "../project/ProjectFaviconResolver.ts";
import * as RepositoryIdentityResolver from "../project/RepositoryIdentityResolver.ts";
import * as WorkspacePaths from "../workspace/WorkspacePaths.ts";
import * as T3ProjectFileLoader from "../project/T3ProjectFileLoader.ts";
import * as ProjectSetupScriptRunner from "../project/ProjectSetupScriptRunner.ts";
import * as WorktreeSetupTracker from "../project/WorktreeSetupTracker.ts";
import * as DocumentText from "../provider/DocumentText.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as HttpClient from "effect/http/HttpClient";
import * as TestSourceControlHost from "@t3tools/source-control-testing/TestSourceControlHost";
import * as SourceControlProviderRegistry from "../sourceControl/SourceControlProviderRegistry.ts";
import * as SourceControlRepositoryService from "../sourceControl/SourceControlRepositoryService.ts";
import * as ProviderInstallationGate from "../provider/ProviderInstallationGate.ts";
import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as TerminalManager from "../terminal/Manager.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as VcsDriverRegistry from "../vcs/VcsDriverRegistry.ts";
import * as VcsProcess from "../vcs/VcsProcess.ts";
import * as TaskFolderStore from "../workspace/TaskFolderStore.ts";
import * as LayoutCommandApprovals from "../workspace/LayoutCommandApprovals.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import * as TaskFolders from "../workspace/TaskFolders.ts";
import * as ProjectStore from "./ProjectStore.ts";

const services = Layer.mergeAll(
  DocumentText.layer,
  IdAllocator.layer,
  ProjectStore.layer,
  T3ProjectFileLoader.layer,
  WorkspacePaths.layer,
  VcsProcess.layer,
  ProcessRunner.layer,
  ManagedPolicy.layerTest(),
  WorktreeSetupTracker.layer,
  TestSourceControlHost.layer(),
  ProviderInstanceRegistry.layerEmpty,
  ProviderInstallationGate.layer,
  SecretResolver.layer({ drivers: [], secretProviders: Effect.succeed({}) }),
  ProviderRegistry.layerEmpty,
  Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make(() => Effect.die("Superbot tests should not send HTTP requests")),
  ),
);
export const superbotProjects = Layer.mergeAll(
  ProjectCloneTracker.layer,
  TextGeneration.layer,
  TaskFolders.layer,
  ProjectSetupScriptRunner.layer,
  ManagedProjectFolders.layer,
  CheckpointStore.layer,
).pipe(
  Layer.provideMerge(
    Layer.mergeAll(
      Layer.effect(
        TerminalManager.TerminalManager,
        Effect.flatMap(ServerConfig.ServerConfig, (config) =>
          TerminalManager.makeWithOptions({
            logsDir: config.terminalLogsDir,
            ptyAdapter: {
              spawn: () => Effect.die("Superbot tests should not spawn a terminal"),
            },
          }),
        ),
      ),
      RuntimeLayer.layerProjectService,
      SourceControlRepositoryService.layer,
      GitWorkflow.layerGitOnly,
      TaskFolderStore.layer,
      LayoutCommandApprovals.layer,
    ),
  ),
  Layer.provideMerge(
    Layer.effect(
      SourceControlProviderRegistry.SourceControlProviderRegistry,
      SourceControlProviderRegistry.makeWithProviders([]),
    ),
  ),
  Layer.provideMerge(ProjectEnrichmentService.layer),
  Layer.provideMerge(
    Layer.mergeAll(
      GitVcsDriver.layer,
      VcsDriverRegistry.layer,
      RepositoryIdentityResolver.layer,
      ProjectFaviconResolver.layer,
    ),
  ),
  Layer.provideMerge(services),
);

export const seedSuperbotProject = Effect.fn("seedSuperbotProject")(function* (
  projectId: ProjectId,
  cwd: string,
  modelSelection: ModelSelection,
) {
  const projects = yield* ProjectStore.ProjectStoreV2;
  const createdAt = "2026-01-01T00:00:00.000Z";
  yield* projects.apply({
    sequence: 0,
    eventId: EventId.make(`seed:${projectId}`),
    aggregateKind: "project",
    aggregateId: projectId,
    occurredAt: createdAt,
    commandId: null,
    causationEventId: null,
    correlationId: null,
    metadata: {},
    type: "project.created",
    payload: {
      projectId,
      title: "monorepo",
      workspaceRoot: cwd,
      defaultModelSelection: modelSelection,
      scripts: [],
      createdAt,
      updatedAt: createdAt,
    },
  });
});
