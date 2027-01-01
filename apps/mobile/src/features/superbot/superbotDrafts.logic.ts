import { msg } from "gt-react-native";

import { m } from "../../i18n/messages";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { buildSuperbotTurnPayload } from "@t3tools/shared/superbotTaskPicker";
import type { EnvironmentId, ModelSelection, ThreadId } from "@t3tools/contracts";

import { scopedThreadKey } from "../../lib/scopedEntities";
import type { QueuedThreadMessage } from "../../state/thread-outbox-model";
import { superbotQueuedMessage } from "./superbotTarget.logic";

type DraftTarget = Pick<EnvironmentThreadShell, "environmentId" | "id">;

export interface WatchedSuperbotThread {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly title: string;
}

export const superbotDraftKey = (thread: DraftTarget) =>
  scopedThreadKey(thread.environmentId, thread.id);

/** Drafts and in-flight sends per scoped thread, so switching targets keeps each one's text. */
export function createSuperbotDraftStore() {
  let drafts: ReadonlyMap<string, string> = new Map();
  const sending = new Set<string>();
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const listener of listeners) listener();
  };
  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    draft: (key: string) => drafts.get(key) ?? "",
    isSending: (key: string) => sending.has(key),
    setDraft(key: string, text: string) {
      if ((drafts.get(key) ?? "") === text) return;
      const next = new Map(drafts);
      if (text === "") next.delete(key);
      else next.set(key, text);
      drafts = next;
      notify();
    },
    /** Clears only if the draft is still exactly what was submitted; later edits survive. */
    clearIfUnchanged(key: string, submitted: string) {
      if (drafts.get(key) === submitted) this.setDraft(key, "");
    },
    setSending(key: string, value: boolean) {
      if (value) sending.add(key);
      else sending.delete(key);
      notify();
    },
  };
}

export type SuperbotDraftStore = ReturnType<typeof createSuperbotDraftStore>;

export type SuperbotSendResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly error: string };

/** Sends the target's current draft. A failure keeps the draft; success clears it only if unchanged. */
export async function sendSuperbotDraft(input: {
  readonly store: SuperbotDraftStore;
  readonly thread: DraftTarget;
  readonly watched?: WatchedSuperbotThread | null;
  readonly modelSelection?: ModelSelection | undefined;
  readonly enqueue: (message: QueuedThreadMessage) => Promise<void>;
  readonly newId: () => string;
  readonly now: () => string;
}): Promise<SuperbotSendResult | null> {
  const { store, thread } = input;
  const key = superbotDraftKey(thread);
  const draftText = store.draft(key);
  if (store.isSending(key) || draftText.trim().length === 0) return null;
  store.setSending(key, true);
  try {
    const watched = input.watched ?? null;
    const validWatched =
      watched !== null &&
      watched.environmentId === thread.environmentId &&
      watched.threadId !== thread.id
        ? watched
        : null;
    const { text, context } = buildSuperbotTurnPayload({
      text: draftText.trim(),
      selection: validWatched
        ? {
            kind: "selected",
            option: {
              environmentId: validWatched.environmentId,
              threadId: validWatched.threadId,
              projectId: null,
              projectName: null,
              title: validWatched.title,
              updatedAt: "",
              progress: { status: "idle", label: m(msg("Idle")), tone: "idle" },
            },
          }
        : { kind: "none" },
    });
    await input.enqueue(
      superbotQueuedMessage({
        thread,
        text,
        ...(context ? { context } : {}),
        ...(input.modelSelection ? { modelSelection: input.modelSelection } : {}),
        messageId: input.newId(),
        commandId: input.newId(),
        createdAt: input.now(),
      }),
    );
    store.clearIfUnchanged(key, draftText);
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "" };
  } finally {
    store.setSending(key, false);
  }
}
