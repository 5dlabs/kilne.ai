import type * as AcpSchema from "effect-acp/compat";
import * as Effect from "effect/Effect";

import { makeProviderFailure } from "@t3tools/provider-core/server/failure";

// OpenClaw (2026.11.5) reports a run it could not start, such as an auth profile
// with no usable credentials, as reply text and then ends the prompt with `end_turn`.
const OPENCLAW_INTERRUPTION_PREFIX = "[OpenClaw interruption]";
const MAX_OBSERVED_REPLY_LENGTH = 4_096;

/** Fails a turn whose reply is only OpenClaw's interruption notice. */
export function makeOpenClawInterruptionWatch() {
  const replies = new Map<string, string>();
  return {
    // The notice reports Gateway state; the `openclaw acp` bridge itself stays usable.
    preserveRuntimeOnHiddenFailure: true,
    normalizeSessionUpdate: (
      notification: AcpSchema.SessionNotification,
    ): AcpSchema.SessionNotification => {
      const update = notification.update;
      const reply = replies.get(notification.sessionId);
      if (
        reply !== undefined &&
        reply.length < MAX_OBSERVED_REPLY_LENGTH &&
        update.sessionUpdate === "agent_message_chunk" &&
        update.content.type === "text"
      ) {
        replies.set(
          notification.sessionId,
          (reply + update.content.text).slice(0, MAX_OBSERVED_REPLY_LENGTH),
        );
      }
      return notification;
    },
    watchPromptOutcome: (sessionId: string) =>
      Effect.sync(() => {
        replies.set(sessionId, "");
        return (_result: AcpSchema.PromptResponse) =>
          Effect.sync(() => {
            const reply = replies.get(sessionId)?.trim();
            replies.delete(sessionId);
            if (reply === undefined || !reply.startsWith(OPENCLAW_INTERRUPTION_PREFIX)) {
              return undefined;
            }
            return {
              failure: makeProviderFailure({
                message: reply.slice(OPENCLAW_INTERRUPTION_PREFIX.length).trim() || reply,
                code: "openclaw_interruption",
                class: "provider_error",
              }),
              threadDisposition: "reusable" as const,
            };
          });
      }),
  };
}
