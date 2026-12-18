import { createAnkraPipelineEnvironmentAtoms } from "@t3tools/client-runtime/state/ankra-pipelines";

import { connectionAtomRuntime } from "../connection/runtime";

export const ankraPipelinesEnvironment = createAnkraPipelineEnvironmentAtoms(connectionAtomRuntime);
