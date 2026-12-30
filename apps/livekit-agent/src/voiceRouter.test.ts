import { describe, expect, it } from "vite-plus/test";
import type { NowMap } from "./t3ThreadClientTypes.ts";
import {
  NULL_MEMORY_RECALL,
  VOICE_ROUTER_ANSWER_PROMPT,
  routeUtterance,
  type AnswerModel,
} from "./voiceRouter.ts";

const NOW = 1_000_000_000;

const task = (threadId: string, status = "running") => ({
  threadId,
  title: `Task ${threadId}`,
  status,
  runId: `run-${threadId}`,
});

const map = (overrides: Partial<NowMap> = {}): NowMap => ({
  version: 1,
  builtAt: NOW - 5_000,
  text: "## who (as of 10:00:00)\nSuperbot runs gpt-6-luna.\n## work (as of 10:00:00)\nTask a: running",
  sections: [
    { name: "who", asOf: NOW - 600_000 },
    { name: "work", asOf: NOW - 11 * 60_000 },
  ],
  tasks: [task("a")],
  // An older server's map: no structured identity, so model questions use the fast model.
  where: null,
  who: null,
  ...overrides,
});

const identityMap = (overrides: Partial<NowMap> = {}) =>
  map({
    // Identity facts never expire, so even an old map answers them.
    builtAt: NOW - 10 * 60_000,
    where: {
      environment: "local",
      project: "acme/app",
      thread: "Superbot",
      branch: "main",
      worktree: null,
    },
    who: { superbot: { provider: "Codex", model: "gpt-6-luna" }, workers: [] },
    tasks: [task("a"), task("b"), task("c", "idle")],
    ...overrides,
  });

const replying = (reply: unknown): AnswerModel => ({
  complete: async () => (typeof reply === "string" ? reply : JSON.stringify(reply)),
});
const answer = (cites: ReadonlyArray<string>, confidence = 0.9) =>
  replying({ kind: "answer", answer: "I'm running gpt-6-luna.", cites, confidence });
const hanging: AnswerModel = { complete: () => new Promise<string>(() => undefined) };
const failing: AnswerModel = {
  complete: () => Promise.reject(new Error("connection refused")),
};

describe("routeUtterance", () => {
  it.each([
    ["filler is dropped", { text: "um" }, { route: "drop", reason: "noise" }],
    [
      "Superbot's own words are dropped as echo",
      { text: "i will yield the floor now", isEcho: () => true },
      { route: "drop", reason: "echo" },
    ],
    [
      "cancel targets the active voice turn first",
      { text: "Cancel it.", hasActiveVoiceTurn: true },
      { route: "command", target: { kind: "active_turn" } },
    ],
    [
      "cancel targets the single running task",
      { text: "okay kill it", nowMap: map({ tasks: [task("a"), task("b", "idle")] }) },
      {
        route: "command",
        target: { kind: "task", threadId: "a", runId: "run-a", title: "Task a" },
      },
    ],
    [
      "cancel with two running tasks hands off",
      { text: "abort", nowMap: map({ tasks: [task("a"), task("b")] }) },
      { route: "handoff", reason: "command_ambiguous" },
    ],
    [
      "cancel with nothing running hands off",
      { text: "cancel that", nowMap: map({ tasks: [] }) },
      { route: "handoff", reason: "command_no_target" },
    ],
    ["pause has no service method", { text: "pause" }, { route: "handoff" }],
    ...(
      [
        ["Superbot, what project are you in right now?", "I'm in the acme/app project.", "project"],
        ["what thread is this", "This is the Superbot thread.", "thread"],
        ["which branch are you on", "I'm on the main branch.", "branch"],
        ["what model are you using", "I'm running gpt-6-luna on Codex.", "model"],
        ["which tasks are running", "2 tasks are running: Task a and Task b.", "tasks"],
      ] as const
    ).map(
      ([text, spoken, kind]) =>
        [
          `identity without a model: ${text}`,
          { text, nowMap: identityMap(), answerEnabled: false },
          { route: "answer", answer: spoken, reason: `identity:${kind}`, narrate: false },
        ] as const,
    ),
    [
      "a missing identity field is said, not guessed",
      {
        text: "hey superbot what branch are we on",
        nowMap: identityMap({
          where: {
            environment: "local",
            project: "acme/app",
            thread: "Superbot",
            branch: null,
            worktree: null,
          },
        }),
      },
      { route: "answer", answer: "I don't have the branch for this thread.", narrate: false },
    ],
    [
      "an identity question without a map hands off",
      { text: "what project are you in", nowMap: null },
      { route: "handoff", reason: "map_missing" },
    ],
    [
      "identity mixed with work hands off",
      { text: "what branch are you on, and fix the test", nowMap: identityMap() },
      { route: "handoff", effort: "heavy" },
    ],
    [
      "a status question is answered from the map",
      { text: "What model are you using?", model: answer(["who"]) },
      { route: "answer", answer: "I'm running gpt-6-luna.", cites: ["who"], confidence: 0.9 },
    ],
    [
      "a fenced model reply still parses",
      {
        text: "what model are you using",
        model: replying(
          '```json\n{"kind":"answer","answer":"I use gpt-6-luna.","cites":["who"],"confidence":0.8}\n```',
        ),
      },
      { route: "answer", answer: "I use gpt-6-luna." },
    ],
    [
      "a cite of a section the map lacks hands off",
      { text: "what's the project?", model: answer(["where"]) },
      { route: "handoff", reason: "cite_missing" },
    ],
    [
      "a cite of a stale section hands off",
      { text: "what are the tasks doing?", model: answer(["work"]) },
      { route: "handoff", reason: "cite_stale" },
    ],
    [
      "low model confidence hands off",
      { text: "what model are you using", model: answer(["who"], 0.5) },
      { route: "handoff", reason: "low_confidence" },
    ],
    [
      "the model choosing to hand off is honoured",
      { text: "what's the status of the build task", model: replying({ kind: "handoff" }) },
      { route: "handoff", reason: "model_handoff" },
    ],
    [
      "a model timeout hands off",
      { text: "what model are you using", model: hanging, timeoutMs: 0 },
      { route: "handoff", reason: "model_timeout" },
    ],
    [
      "a model error hands off",
      { text: "what model are you using", model: failing },
      { route: "handoff", reason: "model_error" },
    ],
    [
      "no fast model means no answer route",
      { text: "what model are you using", answerEnabled: false },
      { route: "handoff", reason: "answer_model_unavailable" },
    ],
    [
      "recall hands off while memory is not wired",
      { text: "What did we decide about the cache?" },
      { route: "handoff", reason: "recall_unavailable", effort: "light", narrate: false },
    ],
    [
      "a work request is a heavy, narrated handoff",
      { text: "Fix the failing test in the server", model: answer(["who"]) },
      { route: "handoff", effort: "heavy", narrate: true },
    ],
    [
      "a mic check is a light handoff with no narration",
      { text: "Can you hear me?", model: answer(["who"]) },
      { route: "handoff", effort: "light", narrate: false },
    ],
    [
      "a short save request is work",
      { text: "Save it as revised.txt" },
      { route: "handoff", effort: "heavy", narrate: true },
    ],
    [
      "copy that is only an acknowledgement",
      { text: "copy that" },
      { route: "handoff", effort: "light", narrate: false },
    ],
    [
      "a status question may mention a copy",
      { text: "is there a copy of the repo", answerEnabled: false },
      { route: "handoff", reason: "answer_model_unavailable" },
    ],
    ...(
      [
        ["Save as revised.txt instead.", "correction"],
        ["Actually, use the staging server", "correction"],
        ["No, don't touch the tests", "correction"],
        ["wait, call it revised.txt", "correction"],
        ["Sorry, I meant the staging server", "correction"],
        ["Change it to revised.txt", "correction"],
        ["Instead of main, use the release branch", "correction"],
        ["Also check the error logs", "default"],
        ["Actually, also check the error logs", "default"],
        ["When you're done, run the tests instead", "default"],
        ["Actually, fix the login page", "default"],
        ["Fix the login page", "default"],
        ["Okay, use the staging server", "default"],
        ["I'll do it myself instead", "default"],
        ["Should we use the staging server instead?", "default"],
        ["no", "default"],
      ] as const
    ).map(
      ([text, reason]) =>
        [
          `while a voice turn runs, ${reason}: ${text}`,
          { text, hasActiveVoiceTurn: true },
          { route: "handoff", reason },
        ] as const,
    ),
    [
      "correction wording with nothing running is a normal request",
      { text: "Save as revised.txt instead." },
      { route: "handoff", reason: "default" },
    ],
    [
      "cancel wins over correction wording",
      { text: "no, cancel that", hasActiveVoiceTurn: true },
      { route: "command", target: { kind: "active_turn" } },
    ],
  ] as const)("%s", async (_name, input, expected) => {
    const decision = await routeUtterance({
      nowMs: NOW,
      hasActiveVoiceTurn: false,
      nowMap: map(),
      answerEnabled: true,
      model: failing,
      memory: NULL_MEMORY_RECALL,
      ...input,
    });
    expect(decision).toMatchObject(expected);
  });

  it("sends the shared prompt and the map, and nothing for a rules-only route", async () => {
    const seen: Array<{ system: string; user: string }> = [];
    const model: AnswerModel = {
      complete: async ({ system, user }) => {
        seen.push({ system, user });
        return JSON.stringify({ kind: "handoff" });
      },
    };
    const base = {
      nowMs: NOW,
      hasActiveVoiceTurn: false,
      nowMap: map(),
      answerEnabled: true,
      model,
    };
    await routeUtterance({ ...base, text: "can you hear me" });
    expect(seen).toEqual([]);
    await routeUtterance({ ...base, text: "what model are you using" });
    expect(seen).toEqual([
      {
        system: VOICE_ROUTER_ANSWER_PROMPT,
        user: expect.stringContaining("Superbot runs gpt-6-luna.") as unknown as string,
      },
    ]);
  });
});
