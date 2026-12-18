import type { AnkraPipelineRunStep } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  ankraPortalRepoUrl,
  ankraPortalRunUrl,
  buildAnkraStageGraph,
  normalizeAnkraStepTone,
  parseAnsiLogLine,
  parseGitHubSlugFromRemoteUrl,
} from "./ankraPipeline.ts";

function makeStep(
  stepKey: string,
  dependsOn: ReadonlyArray<string> = [],
  overrides: Partial<AnkraPipelineRunStep> = {},
): AnkraPipelineRunStep {
  return {
    id: `step-${stepKey}`,
    runId: "run-1",
    stage: stepKey,
    stepKey,
    displayName: stepKey,
    kind: "run",
    dependsOn: [...dependsOn],
    status: "concluded",
    outcome: "success",
    exitCode: 0,
    attempt: 1,
    timeoutSeconds: 600,
    startedAt: "2026-12-11T00:00:00Z",
    finishedAt: "2026-12-11T00:01:00Z",
    cacheResult: null,
    errorClass: null,
    errorMessage: null,
    ...overrides,
  };
}

describe("parseAnsiLogLine", () => {
  it("parses standard and bright foreground colors, bold, dim, and resets", () => {
    expect(parseAnsiLogLine("")).toEqual([]);
    expect(parseAnsiLogLine("plain text")).toEqual([{ text: "plain text" }]);
    expect(
      parseAnsiLogLine(
        "\u001b[1;31mFAIL\u001b[0m \u001b[2;92mok\u001b[22m still-green\u001b[39m normal",
      ),
    ).toEqual([
      { text: "FAIL", fg: "red", bold: true },
      { text: " " },
      { text: "ok", fg: "bright-green", dim: true },
      { text: " still-green", fg: "bright-green" },
      { text: " normal" },
    ]);
  });

  it("handles bare ESC[m reset and ignores 24-bit/256-color SGR arguments without leaking bold/dim", () => {
    expect(
      parseAnsiLogLine("\u001b[1;38;2;1;2;3mtruecolor\u001b[m \u001b[38;5;2mindexed\u001b[0m"),
    ).toEqual([{ text: "truecolor", bold: true }, { text: " indexed" }]);
  });

  it("strips non-SGR control sequences, OSC links, carriage returns, and incomplete escapes safely", () => {
    expect(
      parseAnsiLogLine(
        "\u001b[2K\u001b]8;;https://example.com\u0007click\u001b]8;;\u001b\\\r <script>alert(1)</script>\t\u001b[3",
      ),
    ).toEqual([{ text: "click <script>alert(1)</script>\t" }]);
  });
});

describe("buildAnkraStageGraph", () => {
  it("assigns topological columns and edges for a multi-stage pipeline DAG", () => {
    const graph = buildAnkraStageGraph([
      makeStep("checkout"),
      makeStep("install", ["checkout"]),
      makeStep("lint", ["install"]),
      makeStep("typecheck", ["install"]),
      makeStep("build", ["install", "typecheck"]),
      makeStep("rust", ["checkout"]),
    ]);

    expect(graph.hasCycle).toBe(false);
    expect(graph.columns.map((column) => column.nodes.map((node) => node.stepKey))).toEqual([
      ["checkout"],
      ["install", "rust"],
      ["lint", "typecheck"],
      ["build"],
    ]);
    expect(graph.edges).toEqual([
      { fromStepKey: "checkout", toStepKey: "install" },
      { fromStepKey: "install", toStepKey: "lint" },
      { fromStepKey: "install", toStepKey: "typecheck" },
      { fromStepKey: "install", toStepKey: "build" },
      { fromStepKey: "typecheck", toStepKey: "build" },
      { fromStepKey: "checkout", toStepKey: "rust" },
    ]);
    expect(graph.nodes.find((node) => node.stepKey === "build")).toMatchObject({
      column: 3,
      row: 0,
      dependsOn: ["install", "typecheck"],
    });
  });

  it("breaks dependency cycles safely and ignores unknown dependencies", () => {
    const graph = buildAnkraStageGraph([
      makeStep("root", ["missing-step"]),
      makeStep("a", ["root", "b"]),
      makeStep("b", ["a"]),
      makeStep("leaf", ["b"]),
    ]);

    expect(graph.hasCycle).toBe(true);
    expect(graph.nodes.map((node) => [node.stepKey, node.column])).toEqual([
      ["root", 0],
      ["a", 1],
      ["b", 2],
      ["leaf", 3],
    ]);
  });

  it("handles empty inputs and keeps the highest attempt on duplicate step keys", () => {
    expect(buildAnkraStageGraph([])).toEqual({
      columns: [],
      nodes: [],
      edges: [],
      hasCycle: false,
    });

    const graph = buildAnkraStageGraph([
      makeStep("test", [], { attempt: 1, outcome: "failure" }),
      makeStep("test", [], { attempt: 2, outcome: "success" }),
    ]);
    expect(graph.nodes).toHaveLength(1);
    expect(graph.nodes[0]?.step.attempt).toBe(2);
    expect(graph.nodes[0]?.step.outcome).toBe("success");
  });
});

describe("normalizeAnkraStepTone", () => {
  it.each([
    ["concluded", "success", { label: "Passed", tone: "success" }],
    ["concluded", "failure", { label: "Failed", tone: "failure" }],
    ["concluded", "timed_out", { label: "Timed out", tone: "failure" }],
    ["concluded", "infra_error", { label: "Infra error", tone: "failure" }],
    ["concluded", "cancelled", { label: "Cancelled", tone: "cancelled" }],
    ["concluded", "superseded", { label: "Superseded", tone: "cancelled" }],
    ["concluded", "skipped", { label: "Skipped", tone: "skipped" }],
    ["concluded", "action_required", { label: "Action required", tone: "warning" }],
    ["concluded", "neutral", { label: "Neutral", tone: "warning" }],
    ["running", null, { label: "Running", tone: "running" }],
    ["in_progress", null, { label: "Running", tone: "running" }],
    ["queued", null, { label: "Queued", tone: "queued" }],
    ["pending", null, { label: "Pending", tone: "queued" }],
    ["blocked", null, { label: "Blocked", tone: "blocked" }],
    ["skipped", null, { label: "Skipped", tone: "skipped" }],
    ["concluded", null, { label: "Concluded", tone: "warning" }],
    ["unknown", null, { label: "Unknown", tone: "warning" }],
  ] as const)("maps (%s, %s) to %o", (status, outcome, expected) => {
    expect(normalizeAnkraStepTone(status, outcome)).toEqual(expected);
  });
});

describe("parseGitHubSlugFromRemoteUrl", () => {
  it.each([
    ["https://github.com/5dlabs/kilne.ai.git", { owner: "5dlabs", name: "kilne.ai" }],
    [
      "https://x-access-token:secret@github.com/5dlabs/kilne.ai",
      { owner: "5dlabs", name: "kilne.ai" },
    ],
    ["https://GITHUB.COM/octocat/hello-world/", { owner: "octocat", name: "hello-world" }],
    ["git@github.com:5dlabs/kilne.ai.git", { owner: "5dlabs", name: "kilne.ai" }],
    ["git@github.com:octocat/repo", { owner: "octocat", name: "repo" }],
    ["ssh://git@github.com/5dlabs/kilne.ai.git", { owner: "5dlabs", name: "kilne.ai" }],
    ["ssh://git@ssh.github.com:443/5dlabs/kilne.ai.git", { owner: "5dlabs", name: "kilne.ai" }],
    ["github.com:5dlabs/kilne.ai.git", { owner: "5dlabs", name: "kilne.ai" }],
    ["https://gitlab.com/5dlabs/kilne.ai.git", null],
    ["git@bitbucket.org:5dlabs/kilne.ai.git", null],
    ["https://github.com/5dlabs/kilne.ai/tree/main", null],
    ["/Users/edge/t3code", null],
    ["", null],
  ] as const)("parses %s", (remoteUrl, expected) => {
    expect(parseGitHubSlugFromRemoteUrl(remoteUrl)).toEqual(expected);
  });
});

describe("Ankra portal URL builders", () => {
  it("builds repository and run URLs with and without organisationId", () => {
    expect(ankraPortalRepoUrl("https://platform.ankra.app/", "repo 1")).toBe(
      "https://platform.ankra.app/next/pipelines/repo%201",
    );
    expect(ankraPortalRepoUrl("https://ankra.example/", "repo-1", "org-1")).toBe(
      "https://ankra.example/next/pipelines/repo-1?org=org-1",
    );
    expect(ankraPortalRunUrl("", "repo-1", "run-1")).toBe(
      "https://platform.ankra.app/next/pipelines/repo-1/runs/run-1",
    );
    expect(ankraPortalRunUrl("https://platform.ankra.app", "repo-1", "run-1", "org-1")).toBe(
      "https://platform.ankra.app/next/pipelines/repo-1/runs/run-1?org=org-1",
    );
  });
});
