/** Content hash of a path, or null when the path is absent. */
export type PathVersion = string | null;

export type SyncAction =
  | "push"
  | "pull"
  | "delete-remote"
  | "delete-local"
  | "conflict"
  | "settled";

export interface SyncPlan {
  readonly actions: ReadonlyMap<string, SyncAction>;
  /** Deletions that wait for the user because there are too many to be routine. */
  readonly heldDeletions: ReadonlyArray<string>;
}

const MAX_ROUTINE_DELETIONS = 20;

/**
 * Compares both sides with the version they last agreed on. A one-sided change moves across. An edit
 * beats a deletion, because the deletion is the side that can be repeated. Two different edits are a
 * conflict: both versions stay where they are until the user picks.
 */
export function planSync(input: {
  readonly base: ReadonlyMap<string, string>;
  readonly local: ReadonlyMap<string, string>;
  readonly remote: ReadonlyMap<string, string>;
}): SyncPlan {
  const actions = new Map<string, SyncAction>();
  const deletions: string[] = [];
  for (const path of new Set([
    ...input.base.keys(),
    ...input.local.keys(),
    ...input.remote.keys(),
  ])) {
    const base: PathVersion = input.base.get(path) ?? null;
    const local: PathVersion = input.local.get(path) ?? null;
    const remote: PathVersion = input.remote.get(path) ?? null;
    let action: SyncAction;
    if (local === remote) action = "settled";
    else if (local === base) action = remote === null ? "delete-local" : "pull";
    else if (remote === base) action = local === null ? "delete-remote" : "push";
    else if (local === null) action = "pull";
    else if (remote === null) action = "push";
    else action = "conflict";
    actions.set(path, action);
    if (action === "delete-local" || action === "delete-remote") deletions.push(path);
  }
  const held =
    deletions.length > MAX_ROUTINE_DELETIONS ||
    (deletions.length > 1 && deletions.length === input.base.size);
  if (held) for (const path of deletions) actions.delete(path);
  return { actions, heldDeletions: held ? deletions : [] };
}
