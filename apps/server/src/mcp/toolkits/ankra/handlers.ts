import { type AnkraPipelineError, OrchestratorMcpFailure } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import * as AnkraPipelineService from "../../../ankra/AnkraPipelineService.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { AnkraToolkit } from "./tools.ts";

const mapAnkraError = (error: AnkraPipelineError) =>
  new OrchestratorMcpFailure({
    code:
      error.reason === "not-found"
        ? "run_not_found"
        : error.reason === "not-configured" ||
            error.reason === "unauthenticated" ||
            error.reason === "forbidden"
          ? "capability_denied"
          : error.reason === "conflict"
            ? "invalid_request"
            : "orchestration_error",
    message: error.message,
  });

const handlers = {
  ankra_list_repositories: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      const ankra = yield* AnkraPipelineService.AnkraPipelineService;
      return yield* ankra.listRepositories(input).pipe(Effect.mapError(mapAnkraError));
    }),
  ),
  ankra_list_runs: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      const ankra = yield* AnkraPipelineService.AnkraPipelineService;
      return yield* ankra.listRuns(input).pipe(Effect.mapError(mapAnkraError));
    }),
  ),
  ankra_get_run: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      const ankra = yield* AnkraPipelineService.AnkraPipelineService;
      return yield* ankra.getRun(input).pipe(Effect.mapError(mapAnkraError));
    }),
  ),
  ankra_get_step_logs: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      const ankra = yield* AnkraPipelineService.AnkraPipelineService;
      return yield* ankra.getStepLogs(input).pipe(Effect.mapError(mapAnkraError));
    }),
  ),
} satisfies McpToolAccess.Handlers<typeof AnkraToolkit.tools>;

export const layer = McpToolAccess.toLayer(AnkraToolkit, handlers);
