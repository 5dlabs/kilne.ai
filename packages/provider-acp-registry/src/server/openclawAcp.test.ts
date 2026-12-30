import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { makeOpenClawInterruptionWatch } from "./openclawAcp.ts";

const reply = (sessionId: string, text: string) => ({
  sessionId,
  update: {
    sessionUpdate: "agent_message_chunk" as const,
    content: { type: "text" as const, text },
  },
});

const runTurn = (
  watch: ReturnType<typeof makeOpenClawInterruptionWatch>,
  sessionId: string,
  chunks: ReadonlyArray<ReturnType<typeof reply>>,
) =>
  Effect.gen(function* () {
    const check = yield* watch.watchPromptOutcome(sessionId);
    for (const chunk of chunks) watch.normalizeSessionUpdate(chunk);
    return yield* check({ stopReason: "end_turn" });
  });

it.effect("fails a turn whose only reply is OpenClaw's interruption notice", () =>
  Effect.gen(function* () {
    const watch = makeOpenClawInterruptionWatch();
    const failure = yield* runTurn(watch, "s1", [
      reply("s1", "[OpenClaw interruption] Explicit auth order for openai "),
      reply("s1", "has no usable profiles."),
    ]);
    assert.deepStrictEqual(failure, {
      failure: {
        class: "provider_error",
        message: "Explicit auth order for openai has no usable profiles.",
        code: "openclaw_interruption",
        retryable: null,
      },
      threadDisposition: "reusable",
    });
  }),
);

it.effect.each([
  ["an ordinary reply", [reply("s1", "Done. [OpenClaw interruption] is a marker it prints.")]],
  ["another session's notice", [reply("s2", "[OpenClaw interruption] Gateway closed.")]],
  ["no reply", []],
] as const)("completes a turn with %s", ([, chunks]) =>
  Effect.gen(function* () {
    const watch = makeOpenClawInterruptionWatch();
    assert.isUndefined(yield* runTurn(watch, "s1", chunks));
  }),
);

it.effect("judges each turn by its own reply", () =>
  Effect.gen(function* () {
    const watch = makeOpenClawInterruptionWatch();
    // Replayed history before a prompt is not part of the next turn.
    watch.normalizeSessionUpdate(reply("s1", "[OpenClaw interruption] stale"));
    assert.isDefined(
      yield* runTurn(watch, "s1", [reply("s1", "[OpenClaw interruption] No usable profiles.")]),
    );
    assert.isUndefined(yield* runTurn(watch, "s1", [reply("s1", "Recovered.")]));
  }),
);
