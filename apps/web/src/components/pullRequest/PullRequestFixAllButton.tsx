import { useAtomValue } from "@effect/atom-react";
import { T, useGT } from "gt-react";
import { WrenchIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { pullRequestEnvironment } from "~/state/pullRequests";
import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";
import { toastManager } from "../ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { buildFixAllHandoff } from "./pullRequestDetail.logic";
import type { EnvironmentPullRequestEntry } from "@t3tools/client-runtime/pull-request-list-merge";
import { usePullRequestDetail } from "./usePullRequestDetail";
import { usePullRequestHandoffs } from "./usePullRequestActions";

// Changes being fixed. Module-wide, because a list refresh can remount a row mid-checkout and a
// second checkout of the same change would race the first.
const fixing = new Set<string>();
const LOAD_TIMEOUT_MS = 45_000;

const entryKey = (entry: EnvironmentPullRequestEntry) =>
  `${entry.environmentId} ${entry.projectId} ${entry.repository} ${entry.number}`;

/**
 * One click hands a change's conflicts, failing checks and open comments to an agent in a new
 * thread, from a fresh read of the change rather than the list's or a cached copy.
 */
export function PullRequestFixAllButton({ entry }: { entry: EnvironmentPullRequestEntry }) {
  const gt = useGT();
  const [running, setRunning] = useState(false);
  const canWrite = useAtomValue(
    pullRequestEnvironment.runAction.permissionAtom(entry.environmentId),
  );
  if (!canWrite) return null;
  const busy = running || fixing.has(entryKey(entry));
  if (running) return <FixAllRunner entry={entry} onDone={() => setRunning(false)} />;
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="destructive-outline"
            size="xs"
            className="mr-2 shrink-0"
            aria-label={gt`Fix all for #${{ number: entry.number }}`}
            disabled={busy}
            onClick={() => setRunning(true)}
          />
        }
      >
        {busy ? <Spinner size="xs" /> : <WrenchIcon aria-hidden className="size-3" />}
        <T>Fix all</T>
      </TooltipTrigger>
      <TooltipPopup>
        <T>Fix conflicts, failing checks and open comments in a new thread</T>
      </TooltipPopup>
    </Tooltip>
  );
}

function FixAllRunner({
  entry,
  onDone,
}: {
  entry: EnvironmentPullRequestEntry;
  onDone: () => void;
}) {
  const gt = useGT();
  const reference = {
    projectId: entry.projectId,
    host: entry.host,
    repository: entry.repository,
    number: entry.number,
  };
  const { detail, activity, detailQuery, activityQuery } = usePullRequestDetail(
    entry.environmentId,
    reference,
    entry,
  );
  const { startHandoff } = usePullRequestHandoffs({ environmentId: entry.environmentId, detail });
  const started = useRef(false);
  const failure = detailQuery.error ?? activityQuery.error;
  // A saved answer shows while the fresh read runs; fixing from it could miss new comments.
  const fresh = !detailQuery.isPending && !activityQuery.isPending;
  const key = entryKey(entry);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the fresh change and its comments arrive asynchronously after the click; the handoff starts once, when both are in.
  useEffect(() => {
    if (started.current) return;
    const stop = (title: string) => {
      started.current = true;
      toastManager.add({ type: "error", title, description: gt`Open it and try again.` });
      onDone();
    };
    if (failure) return stop(gt`Could not load the change to fix`);
    if (!fresh || detail === null || activity === null) {
      const timer = setTimeout(() => stop(gt`Loading the change took too long`), LOAD_TIMEOUT_MS);
      return () => clearTimeout(timer);
    }
    started.current = true;
    fixing.add(key);
    void startHandoff("fix-all", buildFixAllHandoff(detail, false)).finally(() => {
      fixing.delete(key);
      onDone();
    });
    return undefined;
  }, [activity, detail, failure, fresh, gt, key, onDone, startHandoff]);
  return (
    <Button variant="destructive-outline" size="xs" className="mr-2 shrink-0" disabled>
      <Spinner size="xs" />
      <T>Preparing...</T>
    </Button>
  );
}
