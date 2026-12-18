import {
  AnkraGetRunInput,
  AnkraGetStepLogsInput,
  AnkraListRepositoriesInput,
  AnkraListRepositoriesResult,
  AnkraListRunsInput,
  AnkraListRunsResult,
  AnkraPipelineRunDetail,
  AnkraPipelineStepLogsResult,
  OrchestratorMcpEnvironmentTarget,
  OrchestratorMcpFailure,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { Tool, Toolkit } from "effect/ai";

import * as AnkraPipelineService from "../../../ankra/AnkraPipelineService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

const shared = {
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    AnkraPipelineService.AnkraPipelineService,
  ],
};

const AnkraListRepositoriesTool = Tool.make("ankra_list_repositories", {
  ...shared,
  description: "List Ankra pipeline repositories configured on this server.",
  parameters: Schema.Struct({
    environmentId: OrchestratorMcpEnvironmentTarget,
    ...AnkraListRepositoriesInput.fields,
  }),
  success: AnkraListRepositoriesResult,
})
  .annotate(Tool.Title, "List Ankra repositories")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, true);

const AnkraListRunsTool = Tool.make("ankra_list_runs", {
  ...shared,
  description: "List Ankra pipeline runs for a repository.",
  parameters: Schema.Struct({
    environmentId: OrchestratorMcpEnvironmentTarget,
    ...AnkraListRunsInput.fields,
  }),
  success: AnkraListRunsResult,
})
  .annotate(Tool.Title, "List Ankra pipeline runs")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, true);

const AnkraGetRunTool = Tool.make("ankra_get_run", {
  ...shared,
  description: "Get one Ankra pipeline run and its step statuses.",
  parameters: Schema.Struct({
    environmentId: OrchestratorMcpEnvironmentTarget,
    ...AnkraGetRunInput.fields,
  }),
  success: AnkraPipelineRunDetail,
})
  .annotate(Tool.Title, "Get Ankra pipeline run")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, true);

const AnkraGetStepLogsTool = Tool.make("ankra_get_step_logs", {
  ...shared,
  description: "Read replay or archived logs for one Ankra pipeline step.",
  parameters: Schema.Struct({
    environmentId: OrchestratorMcpEnvironmentTarget,
    ...AnkraGetStepLogsInput.fields,
  }),
  success: AnkraPipelineStepLogsResult,
})
  .annotate(Tool.Title, "Get Ankra step logs")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, true);

export const AnkraToolkit = Toolkit.make(
  AnkraListRepositoriesTool,
  AnkraListRunsTool,
  AnkraGetRunTool,
  AnkraGetStepLogsTool,
);
