import { msg, T, useGT, useMessages } from "gt-react";
import { AudioLines, ExternalLink, Mic, MicOff, Minimize2, PhoneOff, Square } from "lucide-react";
import { type ReactNode, type RefObject, useEffect, useState } from "react";
import { Button } from "../../../../../ui/button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../../../../../ui/tooltip";
import { SPRING_GLIDE } from "../../../lib/ease";
import {
  type MotionValue,
  isMotionValue,
  motion,
  useMotionValue,
  useReducedMotion,
  useSpring,
  useTransform,
} from "../../../lib/motion";
import { cn } from "../../../lib/utils";
import { VoiceOrb } from "../../agents/voice-orb";

export type VoiceAgentStatus =
  | "idle"
  | "connecting"
  | "listening"
  | "thinking"
  | "speaking"
  | "ended"
  | "error";

export interface VoiceAgentOrbOptions {
  /** Halo is the canonical Superbot orb appearance in both Voice Dock and Orb Session. */
  appearance?: ("liquid" | "halo") | undefined;
  size?: ("sm" | "md" | "lg") | undefined;
  /** Multiplier for state-driven material motion. Zero freezes the flow. */
  speed?: number | undefined;
  className?: string | undefined;
}

export interface VoiceAgentTransportInfo {
  readonly state: "livekit" | "direct" | "pending" | "none";
  readonly label: string;
  readonly effectiveTransport?: "livekit" | "direct-elevenlabs" | undefined;
  readonly attemptId?: string | undefined;
  readonly diagnosticSummary?: string | undefined;
}

export interface VoiceAgentProps {
  status: VoiceAgentStatus;
  muted?: boolean | undefined;
  /** Normalized audio activity (0–1). Use a MotionValue for streaming updates. */
  activity?: (number | MotionValue<number>) | undefined;
  /** Caller-owned analyser; sampled only while listening or speaking. */
  analyser?: (AnalyserNode | null) | undefined;
  title?: string | undefined;
  subtitle?: string | undefined;
  /** Server-confirmed per-session transport badge and redacted attempt diagnostics. */
  transport?: VoiceAgentTransportInfo | undefined;
  /** Latest utterance or a custom inline transcript. */
  transcript?: ReactNode | undefined;
  error?: string | undefined;
  /** Decorative orb pigment, highlight, and shadow (#RGB or #RRGGBB). */
  colors?: readonly [string, string, string] | undefined;
  orbOptions?: VoiceAgentOrbOptions | undefined;
  /** Replace the default visualizer with your own React node. */
  orb?: ReactNode | undefined;
  surface?: ("card" | "minimal") | undefined;
  /** Defaults to true in Orb Session and false in compact Dock. */
  showTranscript?: boolean | undefined;
  onStart: () => void;
  onEnd: () => void;
  /** Toggle live microphone mute. */
  onMutedChange?: ((muted: boolean) => void) | undefined;
  /** Immediate manual interruption of assistant speech without ending the session. */
  onInterrupt?: (() => void) | undefined;
  /** Pop out into standalone Orb Session window (Voice Dock). */
  onPopOut?: (() => void) | undefined;
  /** Dock back into T3 Voice Dock (Orb Session). */
  onDockBack?: (() => void) | undefined;
  /** Optional ref for keyboard focus handoff on surface transfer. */
  primaryActionRef?: RefObject<HTMLButtonElement | null> | undefined;
  className?: string | undefined;
}

const LABELS: Record<VoiceAgentStatus, string> = {
  idle: msg("Ready to talk"),
  connecting: msg("Connecting…"),
  listening: msg("Listening"),
  thinking: msg("Thinking…"),
  speaking: msg("Speaking"),
  ended: msg("Session ended"),
  error: msg("Unable to connect"),
};

export const HALO_SESSION_COLORS = ["#45b9d8", "#e5fbff", "#16566b"] as const;
export const HALO_DOCK_COLORS = ["#45b9d8", "#e5fbff", "#16566b"] as const;

const SESSION_SIZES = { sm: "w-24", md: "w-28 sm:w-32", lg: "w-36 sm:w-44" };
const DOCK_SIZES = { sm: "w-11", md: "w-14", lg: "w-16" };

function isVoiceAgentConnected(status: VoiceAgentStatus) {
  return (
    status === "connecting" ||
    status === "listening" ||
    status === "thinking" ||
    status === "speaking"
  );
}

export function VoiceAgentStatusLabel({
  status,
  muted = false,
  className,
}: Pick<VoiceAgentProps, "status" | "muted" | "className">) {
  const gt = useGT();
  const m = useMessages();
  const label =
    status === "listening" && muted
      ? gt`Microphone muted`
      : status === "speaking" && muted
        ? gt`Speaking · mic muted`
        : m(LABELS[status]);

  return (
    <output aria-live="polite" aria-atomic="true" className={className}>
      {label}
    </output>
  );
}

const TRANSPORT_DOT_CLASS: Record<VoiceAgentTransportInfo["state"], string> = {
  livekit: "bg-emerald-500",
  direct: "bg-sky-500",
  pending: "bg-amber-500",
  none: "bg-muted-foreground/50",
};

export function VoiceAgentTransportBadge({
  transport,
  compact = false,
  className,
}: {
  transport: VoiceAgentTransportInfo;
  compact?: boolean | undefined;
  className?: string | undefined;
}) {
  const tooltipText = transport.diagnosticSummary ?? transport.label;
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <span
            data-slot="voice-agent-transport"
            data-transport-state={transport.state}
            data-effective-transport={transport.effectiveTransport ?? "none"}
            {...(transport.attemptId ? { "data-attempt-id": transport.attemptId } : {})}
            className={cn(
              "inline-flex max-w-full items-center gap-1.5 rounded-full border border-border/70 bg-muted/40 font-medium text-muted-foreground",
              compact
                ? "px-1.5 py-0.5 text-3xs leading-tight"
                : "px-2 py-0.5 text-2xs leading-tight",
              className,
            )}
          >
            <span
              aria-hidden="true"
              className={cn("size-1.5 shrink-0 rounded-full", TRANSPORT_DOT_CLASS[transport.state])}
            />
            <span className="truncate">{transport.label}</span>
          </span>
        }
      />
      <TooltipPopup side="top">{tooltipText}</TooltipPopup>
    </Tooltip>
  );
}

/** Halo Orb shared across Voice Dock and standalone Orb Session. */
export function VoiceAgentOrb({
  status,
  muted = false,
  activity = 0,
  analyser,
  colors = HALO_SESSION_COLORS,
  orbOptions,
  orb,
  compact = false,
  className,
}: Pick<
  VoiceAgentProps,
  "status" | "muted" | "activity" | "analyser" | "colors" | "orbOptions" | "orb" | "className"
> & { compact?: boolean | undefined }) {
  const gt = useGT();
  const m = useMessages();
  const [unavailable, setUnavailable] = useState(false);
  const reduce = useReducedMotion();
  const target = useMotionValue(0);
  const energy = useSpring(target, SPRING_GLIDE);
  const audible = status === "speaking" || (status === "listening" && !muted);
  const paused =
    status === "idle" ||
    status === "ended" ||
    status === "error" ||
    (status === "listening" && muted);
  const busy = status === "connecting" || status === "thinking";
  // Canonical Superbot requirement: Halo Orb in both Voice Dock and standalone Orb Session.
  const appearance = orbOptions?.appearance ?? "halo";
  const size = orbOptions?.size ?? (compact ? "sm" : "lg");
  const requestedSpeed = orbOptions?.speed ?? 1;
  const speed = Number.isFinite(requestedSpeed) ? Math.max(0, requestedSpeed) : 1;
  const haloScale = useTransform(energy, (value) => 1 + value * 0.09);
  const haloOpacity = useTransform(energy, (value) => 0.3 + value * 0.34);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Subscribes to external MotionValue activity updates to drive the halo energy spring while mounted.
  useEffect(() => {
    const update = (value: number) => {
      target.set(
        audible && !reduce && Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0,
      );
    };
    update(isMotionValue(activity) ? activity.get() : activity);
    if (reduce) energy.jump(0);
    if (isMotionValue(activity)) return activity.on("change", update);
  }, [activity, audible, reduce, target, energy]);

  const frameClass = cn(
    "relative isolate aspect-square max-w-full shrink-0",
    (compact ? DOCK_SIZES : SESSION_SIZES)[size],
    orbOptions?.className,
    className,
  );

  if (orb != null) {
    return (
      <div
        data-slot="voice-agent-orb"
        data-appearance={appearance}
        data-status={status}
        className={frameClass}
      >
        {orb}
      </div>
    );
  }

  return (
    <div
      data-slot="voice-agent-orb"
      data-appearance={appearance}
      data-status={status}
      data-reduced-motion={reduce ? "true" : "false"}
      className={frameClass}
    >
      {appearance === "halo" && (
        <motion.div
          aria-hidden="true"
          data-slot="halo-orb-glow"
          className={cn(
            "pointer-events-none absolute inset-0 -z-10 rounded-full",
            compact ? "blur-md" : "blur-xl",
          )}
          style={{
            background: `radial-gradient(circle at 30% 30%, ${colors[1]}, transparent 55%), radial-gradient(circle at 65% 60%, ${colors[0]}, transparent 70%)`,
            scale: reduce ? 1 : haloScale,
            opacity: paused ? 0.14 : reduce ? 0.28 : haloOpacity,
          }}
        />
      )}
      {unavailable ? (
        <div
          role="img"
          aria-label={gt`Kilne halo orb (${{ statusLabel: m(LABELS[status]) }})`}
          data-slot="voice-orb"
          data-render-state="fallback"
          className="flex size-full flex-col items-center justify-center gap-1 rounded-full border border-border/80 text-foreground"
          style={{
            background: `radial-gradient(circle at 35% 30%, ${colors[1]}66, ${colors[0]}44 55%, ${colors[2]}66)`,
          }}
        >
          <AudioLines aria-hidden="true" className={compact ? "size-4" : "size-7"} />
        </div>
      ) : (
        <VoiceOrb
          activity={audible ? activity : 0}
          analyser={audible ? analyser : null}
          colors={colors}
          active={!paused}
          speed={speed * (busy ? 0.65 : audible ? 0.95 : 0.22)}
          onError={() => setUnavailable(true)}
          className={cn("size-full", appearance === "halo" && "saturate-125")}
        />
      )}
      {appearance === "halo" && (
        <div
          aria-hidden="true"
          data-slot="halo-orb-rim"
          className="pointer-events-none absolute inset-[4.5%] rounded-full border border-foreground/15"
        />
      )}
    </div>
  );
}

export function VoiceAgentControls({
  status,
  muted = false,
  onStart,
  onEnd,
  onMutedChange,
  onInterrupt,
  onPopOut,
  onDockBack,
  primaryActionRef,
}: Pick<
  VoiceAgentProps,
  | "status"
  | "muted"
  | "onStart"
  | "onEnd"
  | "onMutedChange"
  | "onInterrupt"
  | "onPopOut"
  | "onDockBack"
  | "primaryActionRef"
> & {
  compact?: boolean | undefined;
}) {
  const gt = useGT();
  const connected = isVoiceAgentConnected(status);
  const muteLabel = muted ? gt`Unmute microphone` : gt`Mute microphone`;
  const endLabel = status === "connecting" ? gt`Cancel connection` : gt`End call`;
  const startLabel = status === "error" ? gt`Retry Talk` : gt`Talk`;

  const primaryLabel = connected ? endLabel : startLabel;

  return (
    <div data-slot="voice-agent-controls" className="flex shrink-0 items-center gap-1.5">
      {connected && status === "speaking" && onInterrupt ? (
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                type="button"
                variant="outline"
                size="icon-sm-pill"
                aria-label={gt`Stop speaking`}
                onClick={onInterrupt}
              >
                <Square aria-hidden="true" className="size-3.5 fill-current" />
              </Button>
            }
          />
          <TooltipPopup side="top">
            <T>Stop speaking immediately</T>
          </TooltipPopup>
        </Tooltip>
      ) : null}

      {connected && onMutedChange ? (
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                type="button"
                variant={muted ? "secondary" : "outline"}
                size="icon-sm-pill"
                disabled={status === "connecting"}
                aria-label={muteLabel}
                aria-pressed={muted}
                onClick={() => onMutedChange(!muted)}
              >
                {muted ? (
                  <MicOff aria-hidden="true" className="size-4" />
                ) : (
                  <Mic aria-hidden="true" className="size-4" />
                )}
              </Button>
            }
          />
          <TooltipPopup side="top">{muteLabel}</TooltipPopup>
        </Tooltip>
      ) : null}

      {onPopOut ? (
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                type="button"
                variant="ghost"
                size="icon-sm-pill"
                aria-label={gt`Pop out Voice Assistant`}
                onClick={onPopOut}
              >
                <ExternalLink aria-hidden="true" className="size-3.5" />
              </Button>
            }
          />
          <TooltipPopup side="top">
            <T>Pop out into standalone Voice Assistant window</T>
          </TooltipPopup>
        </Tooltip>
      ) : null}

      {onDockBack ? (
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                type="button"
                variant="outline"
                size="icon-sm-pill"
                aria-label={gt`Dock back into Kilne`}
                onClick={onDockBack}
              >
                <Minimize2 aria-hidden="true" className="size-3.5" />
              </Button>
            }
          />
          <TooltipPopup side="top">
            <T>Dock back into Kilne without interrupting the session</T>
          </TooltipPopup>
        </Tooltip>
      ) : null}

      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              ref={primaryActionRef}
              type="button"
              variant={connected ? "destructive" : "default"}
              size="icon-sm-pill"
              aria-label={primaryLabel}
              onClick={connected ? onEnd : onStart}
            >
              {connected ? (
                <PhoneOff aria-hidden="true" className="size-3.5" />
              ) : (
                <Mic aria-hidden="true" className="size-3.5" />
              )}
            </Button>
          }
        />
        <TooltipPopup side="top">{primaryLabel}</TooltipPopup>
      </Tooltip>
    </div>
  );
}

export function VoiceAgentTranscript({
  children,
  className,
  scrollRef,
  onScroll,
}: {
  children?: ReactNode | undefined;
  className?: string | undefined;
  scrollRef?: RefObject<HTMLDivElement | null> | undefined;
  onScroll?: (() => void) | undefined;
}) {
  return (
    <div
      ref={scrollRef}
      data-slot="voice-agent-transcript"
      aria-live="polite"
      aria-atomic="false"
      onScroll={onScroll}
      className={cn("relative", className)}
    >
      {children}
    </div>
  );
}
