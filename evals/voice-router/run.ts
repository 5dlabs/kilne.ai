#!/usr/bin/env node
// An eval script: plain Node, wall-clock timestamps for the map it builds.
// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-date -- An eval script: plain Node, wall-clock timestamps for the map it builds.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";
import {
  ROUTER_MODEL_TIMEOUT_MS,
  VOICE_ROUTER_ANSWER_PROMPT,
  routeUtterance,
} from "../../apps/livekit-agent/src/voiceRouter.ts";
import {
  createOpenAiCompatibleAnswerModel,
  loadVoiceRouterLlmConfig,
  probeVoiceRouterLlm,
} from "../../apps/livekit-agent/src/voiceRouterModel.ts";
import { cases, type Case } from "./cases.ts";
import { grade } from "./grade.ts";

const { values } = NodeUtil.parseArgs({
  options: {
    out: { type: "string" },
    "base-url": { type: "string" },
    model: { type: "string" },
    case: { type: "string", multiple: true },
    samples: { type: "string", default: "3" },
    "timeout-ms": { type: "string", default: String(ROUTER_MODEL_TIMEOUT_MS) },
  },
});
const samples = Number(values.samples);
const timeoutMs = Number(values["timeout-ms"]);
const selected = values.case ? cases.filter((entry) => values.case!.includes(entry.id)) : cases;
if (!values.out || !selected.length || !Number.isSafeInteger(samples) || samples < 1) {
  throw new Error(
    "Use --out <directory> [--base-url <url>] [--model <id>] [--case <id>] [--samples <n>].",
  );
}
const outDirectory = values.out;
// The worker's own env names and defaults (a local Ollama endpoint), with flags on top.
const config = {
  ...loadVoiceRouterLlmConfig(process.env),
  ...(values["base-url"] ? { baseUrl: values["base-url"].replace(/\/+$/, "") } : {}),
  ...(values.model ? { model: values.model } : {}),
};
const probe = await probeVoiceRouterLlm(config);
if (!probe.available) {
  throw new Error(`No model at ${config.baseUrl} (${probe.reason}). Start one or pass --base-url.`);
}
const model = createOpenAiCompatibleAnswerModel(config);

const pad = (value: number) => String(value).padStart(2, "0");
const clock = (ms: number) => {
  const date = new Date(ms);
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
};
const mapFor = (entry: Case, nowMs: number) => ({
  version: 1,
  builtAt: nowMs - 2_000,
  text: entry.sections
    .map((section) =>
      [`## ${section.name} (as of ${clock(nowMs - section.ageMs)})`, ...section.lines].join("\n"),
    )
    .join("\n"),
  sections: entry.sections.map((section) => ({ name: section.name, asOf: nowMs - section.ageMs })),
  tasks: [],
  // Without structured identity the router asks the model, which is what this eval measures.
  where: null,
  who: null,
});

const rows = [];
for (const entry of selected) {
  for (let sample = 0; sample < samples; sample++) {
    const nowMs = Date.now();
    const started = performance.now();
    const decision = await routeUtterance({
      text: entry.text,
      nowMs,
      hasActiveVoiceTurn: false,
      nowMap: mapFor(entry, nowMs),
      answerEnabled: true,
      model,
      timeoutMs,
    });
    const latencyMs = Math.round(performance.now() - started);
    rows.push({ case: entry.id, sample, decision, latencyMs, ...grade(entry.expect, decision) });
  }
}

NodeFS.mkdirSync(outDirectory, { recursive: true });
NodeFS.writeFileSync(
  NodePath.join(outDirectory, "results.ndjson"),
  rows.map((row) => JSON.stringify(row)).join("\n") + "\n",
);
const lines = [
  `model ${config.model} at ${config.baseUrl}, prompt ${VOICE_ROUTER_ANSWER_PROMPT.split(/\s+/).length} words, timeout ${timeoutMs} ms`,
  "",
  "| case | passes | median ms | reasons |",
  "|---|---|---|---|",
];
for (const entry of selected) {
  const own = rows.filter((row) => row.case === entry.id);
  const passes = own.filter((row) => row.pass).length;
  const latencies = own.map((row) => row.latencyMs).toSorted((a, b) => a - b);
  const median = latencies[Math.floor(latencies.length / 2)];
  const verdict = passes > own.length / 2 ? "" : " FAIL";
  const reasons = [...new Set(own.map((row) => row.reason))].join("; ");
  lines.push(`| ${entry.id}${verdict} | ${passes}/${own.length} | ${median} | ${reasons} |`);
}
const summary = lines.join("\n") + "\n";
NodeFS.writeFileSync(NodePath.join(outDirectory, "summary.md"), summary);
process.stdout.write(summary);
