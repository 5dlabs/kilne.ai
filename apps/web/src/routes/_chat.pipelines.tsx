import { createFileRoute } from "@tanstack/react-router";

import {
  type AnkraPipelineSearch,
  validateAnkraPipelineSearch,
} from "../components/pipelines/pipelines.logic";
import { PipelinesPage } from "../components/pipelines/PipelinesPage";

export const Route = createFileRoute("/_chat/pipelines")({
  validateSearch: (raw: Record<string, unknown>): AnkraPipelineSearch =>
    validateAnkraPipelineSearch(raw),
  component: PipelinesPage,
});
