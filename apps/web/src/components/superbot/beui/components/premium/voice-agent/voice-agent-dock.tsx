import { useGT } from "gt-react";
import { useId } from "react";
import { HIDDEN_SCROLLBAR_CLASS } from "../../../../useFollowLatestScroll";
import { cn } from "../../../lib/utils";
import {
  HALO_DOCK_COLORS,
  VoiceAgentControls,
  VoiceAgentOrb,
  type VoiceAgentProps,
  VoiceAgentStatusLabel,
  VoiceAgentTranscript,
  VoiceAgentTransportBadge,
} from "./voice-agent-shared";

/** beUI Pro Voice Dock using Halo Orb inside the T3 workspace. */
export function VoiceAgentDock({
  title: requestedTitle,
  subtitle,
  transport,
  status,
  muted = false,
  activity,
  analyser,
  colors = HALO_DOCK_COLORS,
  orbOptions,
  orb,
  surface = "card",
  showTranscript = false,
  transcript,
  error,
  onStart,
  onEnd,
  onMutedChange,
  onInterrupt,
  onPopOut,
  primaryActionRef,
  className,
}: VoiceAgentProps) {
  const gt = useGT();
  const title = requestedTitle ?? gt`Kilne`;
  const titleId = useId();
  const message =
    status === "error" ? error || gt`Connection failed. Please try again.` : transcript;

  return (
    <section
      aria-labelledby={titleId}
      data-slot="voice-agent-dock"
      data-surface="docked"
      data-status={status}
      className={cn(
        "w-full rounded-2xl p-2.5 text-foreground",
        surface === "card" ? "border border-border bg-card shadow-sm" : "bg-transparent",
        className,
      )}
    >
      <div className="flex items-center gap-2.5">
        <VoiceAgentOrb
          compact
          status={status}
          muted={muted}
          activity={activity}
          analyser={analyser}
          colors={colors}
          orbOptions={{ appearance: "halo", size: "sm", ...orbOptions }}
          orb={orb}
        />
        <div className="min-w-0 flex-1">
          <h2 id={titleId} className="truncate text-xs font-semibold leading-tight">
            {title}
          </h2>
          <VoiceAgentStatusLabel
            status={status}
            muted={muted}
            className="mt-0.5 block truncate text-2xs text-muted-foreground"
          />
          {subtitle ? (
            <p className="truncate text-3xs text-muted-foreground/80">{subtitle}</p>
          ) : null}
          {transport ? (
            <div className="mt-1 flex items-center">
              <VoiceAgentTransportBadge transport={transport} compact />
            </div>
          ) : null}
        </div>
      </div>

      <div className="mt-2 flex items-center justify-end">
        <VoiceAgentControls
          compact
          status={status}
          muted={muted}
          onStart={onStart}
          onEnd={onEnd}
          onMutedChange={onMutedChange}
          onInterrupt={onInterrupt}
          onPopOut={onPopOut}
          primaryActionRef={primaryActionRef}
        />
      </div>

      {(showTranscript || status === "error") && message ? (
        <div className="mt-2 border-t border-border/70 px-1 pt-2">
          <VoiceAgentTranscript
            className={cn(
              "max-h-20 overflow-y-auto text-xs leading-relaxed text-muted-foreground",
              HIDDEN_SCROLLBAR_CLASS,
            )}
          >
            {message}
          </VoiceAgentTranscript>
          {status === "error" && transport?.diagnosticSummary ? (
            <p
              data-slot="voice-agent-diagnostic"
              className="mt-1 truncate font-mono text-3xs text-muted-foreground/75"
            >
              {transport.diagnosticSummary}
            </p>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
