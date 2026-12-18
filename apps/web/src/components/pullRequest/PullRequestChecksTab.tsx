import {
  type PullRequestBuild,
  type PullRequestCheck,
  type PullRequestCheckStatus,
  type PullRequestDetailView,
  type PullRequestGate,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { sourceControlClients } from "@t3tools/client-runtime/source-control-clients";
import { formatDuration } from "@t3tools/shared/orchestrationTiming";
import { ExternalLinkIcon, ShieldCheckIcon, WorkflowIcon, WrenchIcon } from "lucide-react";
import type { ReactNode } from "react";

import { useOpenLink } from "~/browser/useOpenLink";

import { extractAnkraRefFromUrl } from "../pipelines/pipelines.logic";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { failingCiChecks } from "./pullRequestDetail.logic";
import { PullRequestCheckStatusIcon } from "./pullRequestPresentation";

type Tone = "success" | "error" | "warning" | "info" | "outline";

const STATUS_TONE: Record<PullRequestCheckStatus, Tone> = {
  success: "success",
  failure: "error",
  cancelled: "error",
  pending: "info",
  "action-required": "warning",
  skipped: "outline",
  neutral: "outline",
};

const GATE_STATUS: Record<PullRequestGate["state"], PullRequestCheckStatus> = {
  passed: "success",
  failed: "failure",
  pending: "pending",
  off: "skipped",
};

const GATE_LABEL: Record<PullRequestGate["state"], string> = {
  passed: "passed",
  failed: "failed",
  pending: "waiting",
  off: "off",
};

/** Entire's gate keys read as words: `up_to_date` is "Up to date". */
function gateName(key: string): string {
  const words = key.replaceAll("_", " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

const STATUS_WORD: Record<PullRequestCheckStatus, string> = {
  success: "passed",
  failure: "failed",
  cancelled: "cancelled",
  pending: "running",
  "action-required": "blocked",
  skipped: "skipped",
  neutral: "neutral",
};

function statusWord(status: PullRequestCheckStatus): string {
  return STATUS_WORD[status];
}

/** One stage of the way to merge, joined to the next by the rail on its left. */
function Stage({
  icon,
  title,
  badge,
  tone,
  last = false,
  children,
}: {
  icon: ReactNode;
  title: string;
  badge: string;
  tone: Tone;
  last?: boolean;
  children: ReactNode;
}) {
  return (
    <li className="relative flex gap-3">
      <span className="flex w-3 shrink-0 flex-col items-center" aria-hidden>
        <span className="mt-4 size-2 shrink-0 rounded-full border border-muted-foreground" />
        {last ? null : <span className="w-px flex-1 bg-border" />}
      </span>
      <div className="mb-3 min-w-0 flex-1 rounded-lg border bg-card/40">
        <div className="flex min-w-0 items-center gap-2 px-3 py-2">
          <span className="shrink-0 text-muted-foreground">{icon}</span>
          <span className="min-w-0 flex-1 truncate font-medium text-sm">{title}</span>
          <Badge variant={tone} size="sm">
            {badge}
          </Badge>
        </div>
        {children}
      </div>
    </li>
  );
}

function Row({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-w-0 items-center gap-2 border-t px-3 py-1.5 text-xs">{children}</div>
  );
}

function Note({ children }: { children: ReactNode }) {
  return <p className="border-t px-3 py-2 text-muted-foreground text-xs">{children}</p>;
}

function GateRows({ gates }: { gates: ReadonlyArray<PullRequestGate> }) {
  return gates.map((gate) => (
    <Row key={gate.key}>
      <PullRequestCheckStatusIcon status={GATE_STATUS[gate.state]} />
      <span className="shrink-0">{gateName(gate.key)}</span>
      <span className="min-w-0 flex-1 truncate text-muted-foreground">
        {gate.state === "off" ? "Turned off for this repository" : gate.detail}
      </span>
      <span className="shrink-0 text-muted-foreground">
        {gate.stale ? "stale · " : ""}
        {GATE_LABEL[gate.state]}
        {gate.blocking || gate.state === "off" ? "" : " · advisory"}
      </span>
    </Row>
  ));
}

function gatesSummary(gates: ReadonlyArray<PullRequestGate>): { badge: string; tone: Tone } {
  const blocking = gates.filter((gate) => gate.blocking);
  if (blocking.some((gate) => gate.state === "failed"))
    return { badge: "Review gate · blocked", tone: "error" };
  if (blocking.some((gate) => gate.state === "pending" || gate.stale))
    return { badge: "Review gate · waiting", tone: "warning" };
  return blocking.length === 0
    ? { badge: "No gates on", tone: "outline" }
    : { badge: "Review gate · passed", tone: "success" };
}

function BuildStage({
  build,
  last,
  onOpen,
  onOpenPipelines,
}: {
  build: PullRequestBuild;
  last: boolean;
  onOpen: (url: string) => void;
  onOpenPipelines: (target: { readonly repoId?: string; readonly runId?: string }) => void;
}) {
  const number = build.number === undefined ? "Build" : `Build #${build.number}`;
  const ankraRef = extractAnkraRefFromUrl(build.url);
  const isAnkra = build.system.trim().toLowerCase() === "ankra" || ankraRef !== null;
  return (
    <Stage
      icon={<WorkflowIcon className="size-4" />}
      title={`${build.system} · ${build.name}`}
      badge={`${number} · ${statusWord(build.status)}`}
      tone={build.commit === "mismatched" ? "warning" : STATUS_TONE[build.status]}
      last={last}
    >
      {isAnkra ? (
        <Row>
          <Button
            type="button"
            size="xs"
            variant="outline"
            onClick={() => onOpenPipelines(ankraRef ?? {})}
          >
            <WorkflowIcon />
            Open in Pipelines
          </Button>
          {build.url ? (
            <button
              type="button"
              className="ms-auto inline-flex items-center gap-1 text-muted-foreground hover:text-foreground hover:underline"
              onClick={() => build.url && onOpen(build.url)}
            >
              Open in {build.system}
              <ExternalLinkIcon className="size-3" />
            </button>
          ) : null}
        </Row>
      ) : null}
      {build.jobs.map((job) => (
        <Row key={job.id}>
          <PullRequestCheckStatusIcon status={job.status} />
          {job.url ? (
            <button
              type="button"
              className="min-w-0 flex-1 truncate text-left hover:underline"
              onClick={() => job.url && onOpen(job.url)}
            >
              {job.name}
            </button>
          ) : (
            <span className="min-w-0 flex-1 truncate">{job.name}</span>
          )}
          <span className="shrink-0 text-muted-foreground tabular-nums">
            {statusWord(job.status)}
            {job.durationMs === null ? "" : ` · ${formatDuration(job.durationMs)}`}
          </span>
        </Row>
      ))}
      {build.jobsDetail ? <Note>{build.jobsDetail}</Note> : null}
      {build.jobsSource === "none" && build.commit !== "mismatched" ? (
        <Note>{build.system} reported this build without its jobs.</Note>
      ) : null}
      {build.commit === "unverified" && build.jobsSource !== "not-connected" ? (
        <Note>
          Not confirmed with {build.system} that this build ran this commit; the link is as the host
          reported it.
        </Note>
      ) : null}
    </Stage>
  );
}

/**
 * The head commit's way to merge: the host's gates, then each CI build behind its checks. Every
 * row is what a system reported about this commit; a link that could not be confirmed says so.
 */
export function PullRequestChecksTab({
  detail,
  threadRef,
  scrollerRef,
  onFixChecks,
  fixChecksLabel = "Fix",
  fixChecksPending = false,
}: {
  detail: PullRequestDetailView;
  threadRef: ScopedThreadRef | null;
  scrollerRef: (node: HTMLDivElement | null) => void;
  /** Hands the failing checks, jobs and CI gates to an agent. */
  onFixChecks?: ((checks: ReadonlyArray<PullRequestCheck>) => void) | undefined;
  fixChecksLabel?: string;
  fixChecksPending?: boolean;
}) {
  const openLink = useOpenLink(threadRef);
  const navigate = useNavigate();
  const pipeline = detail.pipeline;
  if (pipeline === undefined) return null;
  const definition = sourceControlClients.get(detail.provider);
  const open = (url: string) => void openLink(url);
  const openInPipelines = (target: { readonly repoId?: string; readonly runId?: string }) => {
    void navigate({
      to: "/pipelines",
      search: {
        ...(target.repoId ? { repoId: target.repoId } : {}),
        ...(target.runId ? { runId: target.runId } : {}),
        ...(detail.headBranch ? { branch: detail.headBranch } : {}),
      },
    });
  };
  const gates = gatesSummary(pipeline.gates);
  const inspector = pipeline.builds.find((build) => build.url !== null)?.url ?? null;
  const failing = failingCiChecks(detail);
  return (
    <div ref={scrollerRef} className="flex h-full flex-col overflow-y-auto">
      <div className="flex-1 px-4 pt-3">
        <p className="mb-3 text-muted-foreground text-xs">
          {pipeline.headSha ? (
            <>
              For commit <span className="font-mono">{pipeline.headSha.slice(0, 7)}</span>
            </>
          ) : (
            `${definition.label} reports no head commit for this ${definition.changeRequest.singular}.`
          )}
        </p>
        <ol data-pull-request-pipeline>
          <Stage
            icon={<ShieldCheckIcon className="size-4" />}
            title={definition.label}
            badge={gates.badge}
            tone={gates.tone}
            last={pipeline.builds.length === 0 && pipeline.buildsDetail === null}
          >
            {pipeline.gates.length === 0 ? (
              <Note>{definition.label} reported no merge gates.</Note>
            ) : (
              <GateRows gates={pipeline.gates} />
            )}
          </Stage>
          {pipeline.builds.map((build, index) => (
            <BuildStage
              key={`${build.system}:${build.name}:${build.number ?? index}`}
              build={build}
              last={index === pipeline.builds.length - 1}
              onOpen={open}
              onOpenPipelines={openInPipelines}
            />
          ))}
          {pipeline.buildsDetail ? (
            <Stage
              icon={<WorkflowIcon className="size-4" />}
              title="CI"
              badge="No build"
              tone="outline"
              last
            >
              <Note>{pipeline.buildsDetail}</Note>
            </Stage>
          ) : null}
        </ol>
      </div>
      <div className="flex shrink-0 items-center gap-4 border-t px-4 py-2 text-xs">
        {onFixChecks && failing.length > 0 ? (
          <Button
            size="xs"
            variant="destructive-outline"
            disabled={fixChecksPending}
            onClick={() => onFixChecks(failing)}
          >
            <WrenchIcon aria-hidden className="size-3" />
            {fixChecksPending ? "Preparing..." : fixChecksLabel}
          </Button>
        ) : null}
        {inspector ? (
          <button
            type="button"
            className="inline-flex items-center gap-1.5 hover:underline"
            onClick={() => open(inspector)}
          >
            Open run inspector
            <ExternalLinkIcon className="size-3" />
          </button>
        ) : null}
        <button
          type="button"
          className="inline-flex items-center gap-1.5 hover:underline"
          onClick={() => open(detail.url)}
        >
          Open in {definition.label}
          <ExternalLinkIcon className="size-3" />
        </button>
      </div>
    </div>
  );
}
