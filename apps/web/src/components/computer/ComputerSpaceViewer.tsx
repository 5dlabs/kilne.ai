import type { EnvironmentId } from "@t3tools/contracts";
import {
  CircleAlert,
  ExternalLink,
  Keyboard,
  Maximize,
  Maximize2,
  Minimize,
  Minimize2,
  Monitor,
  RotateCw,
} from "lucide-react";
import { T, useGT, Var } from "gt-react";
import { useEffect, useRef, useState } from "react";

import { Button } from "~/components/ui/button";
import { Spinner } from "~/components/ui/spinner";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { useStableCallback } from "~/hooks/useStableCallback";
import { cn } from "~/lib/utils";
import { refreshComputerSpaceAccess, useComputerSpaceAccess } from "~/state/computerSpace";

import "./computer-space.css";
import { ComputerSpaceCanvas, type ComputerSpaceCanvasHandle } from "./ComputerSpaceCanvas";
import { DEFAULT_COMPUTER_RESOLUTION } from "./computerSpaceInput";
import { createDefaultComputerSpaceTransport } from "./computerSpaceTransport";
import type {
  ComputerSpaceConnectionPhase,
  ComputerSpaceDecodedFrame,
  ComputerSpaceInputEvent,
  ComputerSpaceMetadata,
  ComputerSpaceResolution,
  ComputerSpaceStreamStats,
  ComputerSpaceTransport,
} from "./computerSpaceTypes";

export interface ComputerSpaceViewerProps {
  readonly environmentId: EnvironmentId | null;
  readonly visible?: boolean;
  readonly surfaceTone?: "t3" | "superbot";
  readonly transport?: ComputerSpaceTransport;
  readonly defaultTitle?: string;
  readonly expanded?: boolean;
  readonly onToggleExpanded?: () => void;
  readonly onPopout?: () => void;
  readonly className?: string;
}

const FPS_WINDOW_MS = 1_000;
const STATS_REFRESH_MS = 500;

function phaseLabel(phase: ComputerSpaceConnectionPhase, gt: ReturnType<typeof useGT>): string {
  switch (phase) {
    case "live":
      return gt`Live`;
    case "connecting":
      return gt`Connecting`;
    case "reconnecting":
      return gt`Reconnecting`;
    case "error":
      return gt`Error`;
    case "unconfigured":
      return gt`Unconfigured`;
  }
}

function phaseDotClassName(phase: ComputerSpaceConnectionPhase): string {
  switch (phase) {
    case "live":
      return "bg-success";
    case "connecting":
    case "reconnecting":
      return "bg-warning";
    case "error":
      return "bg-destructive";
    case "unconfigured":
      return "bg-muted-foreground/50";
  }
}

export function ComputerSpaceViewer({
  environmentId,
  visible = true,
  surfaceTone = "t3",
  transport: externalTransport,
  defaultTitle: requestedDefaultTitle,
  expanded = false,
  onToggleExpanded,
  onPopout,
  className,
}: ComputerSpaceViewerProps) {
  const gt = useGT();
  const defaultTitle = requestedDefaultTitle ?? gt`Omarchy Space`;
  const access = useComputerSpaceAccess(externalTransport ? null : environmentId);
  const hasAccess = access !== null;
  const readAccess = useStableCallback(() => access);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasHandleRef = useRef<ComputerSpaceCanvasHandle | null>(null);
  const activeTransportRef = useRef<ComputerSpaceTransport | null>(null);
  const frameTimestampsRef = useRef<Array<number>>([]);
  const frameCountRef = useRef(0);
  const latestCodecRef = useRef<string | null>(null);
  const latestLatencyRef = useRef<number | null>(null);
  const resolutionRef = useRef<ComputerSpaceResolution>(DEFAULT_COMPUTER_RESOLUTION);

  const [phase, setPhase] = useState<ComputerSpaceConnectionPhase>("connecting");
  const [detail, setDetail] = useState<string | undefined>(undefined);
  const [hasFrame, setHasFrame] = useState(false);
  const [metadata, setMetadata] = useState<ComputerSpaceMetadata>({});
  const [resolution, setResolution] = useState<ComputerSpaceResolution>(
    DEFAULT_COMPUTER_RESOLUTION,
  );
  const [stats, setStats] = useState<ComputerSpaceStreamStats>({
    width: DEFAULT_COMPUTER_RESOLUTION.width,
    height: DEFAULT_COMPUTER_RESOLUTION.height,
    fps: 0,
    latencyMs: null,
    codec: null,
    frameCount: 0,
  });
  const [keyboardCaptured, setKeyboardCaptured] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);

  const commitStatsSnapshot = useStableCallback((now: number) => {
    const timestamps = frameTimestampsRef.current;
    const cutoff = now - FPS_WINDOW_MS;
    while (timestamps.length > 0 && (timestamps[0] ?? 0) < cutoff) {
      timestamps.shift();
    }
    const fps = timestamps.length;
    const res = resolutionRef.current;
    setStats({
      width: res.width,
      height: res.height,
      fps,
      latencyMs: latestLatencyRef.current,
      codec: latestCodecRef.current,
      frameCount: frameCountRef.current,
    });
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- manages live Computer Space WebSocket/HTTP transport connection lifecycle while mounted and visible
  useEffect(() => {
    if (!visible) {
      activeTransportRef.current?.disconnect();
      activeTransportRef.current = null;
      return;
    }

    const transport =
      externalTransport ??
      createDefaultComputerSpaceTransport(hasAccess ? readAccess : null, {
        ownerDocument: () => containerRef.current?.ownerDocument ?? document,
      });
    activeTransportRef.current = transport;
    frameTimestampsRef.current = [];

    transport.connect({
      onPhaseChange: (nextPhase, nextDetail) => {
        setPhase(nextPhase);
        setDetail(nextDetail);
        if (nextPhase === "unconfigured") {
          setHasFrame(false);
          canvasHandleRef.current?.clear();
        }
      },
      onMetadata: (nextMeta) => {
        setMetadata((prev) => ({
          ...prev,
          ...nextMeta,
        }));
        if (nextMeta.codec) {
          latestCodecRef.current = nextMeta.codec;
        }
        if (nextMeta.resolution) {
          resolutionRef.current = nextMeta.resolution;
          setResolution(nextMeta.resolution);
        }
      },
      onLatency: (latencyMs) => {
        latestLatencyRef.current = latencyMs;
      },
      onUnauthorized: () => {
        if (!externalTransport && environmentId !== null) {
          refreshComputerSpaceAccess(environmentId);
        }
      },
      onFrame: (frame: ComputerSpaceDecodedFrame) => {
        const now = performance.now();
        frameCountRef.current += 1;
        latestCodecRef.current = frame.codec;

        if (frame.sentAtMs !== undefined) {
          const estimatedLatency = Math.max(0, Math.round(Date.now() - frame.sentAtMs));
          if (estimatedLatency < 60_000) {
            latestLatencyRef.current = estimatedLatency;
          }
        }

        const timestamps = frameTimestampsRef.current;
        timestamps.push(now);
        const cutoff = now - FPS_WINDOW_MS;
        while (timestamps.length > 0 && (timestamps[0] ?? 0) < cutoff) {
          timestamps.shift();
        }

        if (
          frame.width > 0 &&
          frame.height > 0 &&
          (frame.width !== resolutionRef.current.width ||
            frame.height !== resolutionRef.current.height)
        ) {
          const nextRes = { width: frame.width, height: frame.height };
          resolutionRef.current = nextRes;
          setResolution(nextRes);
        }

        const isFirstFrame = frameCountRef.current === 1;
        canvasHandleRef.current?.drawFrame(frame);
        setHasFrame(true);
        if (isFirstFrame) {
          commitStatsSnapshot(now);
        }
      },
    });

    return () => {
      transport.disconnect();
      if (activeTransportRef.current === transport) {
        activeTransportRef.current = null;
      }
    };
  }, [commitStatsSnapshot, environmentId, externalTransport, hasAccess, readAccess, visible]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives rolling 1s FPS/telemetry interval timer on ownerWindow while live
  useEffect(() => {
    if (!visible || phase !== "live") return;
    const container = containerRef.current;
    const ownerWin = container?.ownerDocument.defaultView;
    const timer = (ownerWin ?? globalThis).setInterval(() => {
      commitStatsSnapshot(performance.now());
    }, STATS_REFRESH_MS);
    return () => {
      (ownerWin ?? globalThis).clearInterval(timer);
    };
  }, [commitStatsSnapshot, phase, visible]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to ownerDocument fullscreenchange events so popout windows track fullscreen state accurately
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const ownerDoc = container.ownerDocument;

    const handleFullscreenChange = () => {
      setIsFullscreen(ownerDoc.fullscreenElement === container);
    };

    ownerDoc.addEventListener("fullscreenchange", handleFullscreenChange);
    return () => {
      ownerDoc.removeEventListener("fullscreenchange", handleFullscreenChange);
    };
  }, []);

  const handleInput = (event: ComputerSpaceInputEvent) => {
    activeTransportRef.current?.sendInput(event);
  };

  const handleFocusChange = (focused: boolean) => {
    setKeyboardCaptured(focused);
    if (!focused) activeTransportRef.current?.releaseInput?.();
  };

  const handleReconnect = () => {
    if (!externalTransport && access === null && environmentId !== null) {
      refreshComputerSpaceAccess(environmentId);
      return;
    }
    activeTransportRef.current?.reconnect();
  };

  const handleToggleKeyboardCapture = () => {
    if (keyboardCaptured) {
      canvasHandleRef.current?.blur();
    } else {
      canvasHandleRef.current?.focus();
    }
  };

  const handleToggleFullscreen = () => {
    const container = containerRef.current;
    if (!container) return;
    const ownerDoc = container.ownerDocument;
    if (ownerDoc.fullscreenElement === container) {
      void ownerDoc.exitFullscreen?.().catch(() => {});
    } else {
      void container.requestFullscreen?.().catch(() => {});
    }
  };

  const title = metadata.name ?? defaultTitle;
  const showCanvas =
    phase === "live" || (hasFrame && (phase === "connecting" || phase === "reconnecting"));

  return (
    <div
      ref={containerRef}
      data-slot="computer-space-viewer"
      data-phase={phase}
      data-surface-tone={surfaceTone}
      className={cn(
        "flex h-full min-h-0 w-full min-w-0 flex-col overflow-hidden bg-background text-foreground",
        className,
      )}
    >
      {/* Compact toolbar */}
      <div
        data-slot="computer-space-toolbar"
        className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-border bg-card/60 px-2.5"
      >
        <div className="flex min-w-0 items-center gap-2">
          <Monitor
            data-slot="computer-space-muted"
            className="size-3.5 shrink-0 text-muted-foreground"
          />
          <span className="truncate text-xs font-medium">{title}</span>

          <span
            data-slot="computer-space-status-pill"
            className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-border/80 bg-muted/60 px-2 py-0.5 text-2xs leading-none font-medium text-muted-foreground"
          >
            <span className={cn("size-1.5 rounded-full", phaseDotClassName(phase))} />
            <span>{phaseLabel(phase, gt)}</span>
          </span>

          {phase === "live" ? (
            <span
              data-slot="computer-space-telemetry"
              className="hidden shrink-0 font-mono text-2xs text-muted-foreground tabular-nums sm:inline"
            >
              <T>
                <Var>{stats.width}</Var>×<Var>{stats.height}</Var> · <Var>{stats.fps}</Var> fps
              </T>
              {stats.latencyMs !== null ? (
                <T>
                  {" "}
                  · <Var>{stats.latencyMs}</Var>ms
                </T>
              ) : null}
            </span>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {phase === "live" ? (
            <Tooltip>
              <TooltipTrigger
                render={
                  <button
                    type="button"
                    data-slot="computer-space-keyboard-pill"
                    data-captured={keyboardCaptured ? "true" : "false"}
                    onClick={handleToggleKeyboardCapture}
                    className={cn(
                      "inline-flex h-6 cursor-pointer items-center gap-1.5 rounded-md border px-2 text-2xs font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                      keyboardCaptured
                        ? "border-primary/40 bg-primary/10 text-foreground"
                        : "border-border/70 bg-transparent text-muted-foreground hover:bg-accent hover:text-foreground",
                    )}
                  >
                    <Keyboard className="size-3 shrink-0" />
                    <span className="hidden md:inline">
                      {keyboardCaptured ? <T>Captured</T> : <T>Click to type</T>}
                    </span>
                  </button>
                }
              />
              <TooltipPopup side="bottom">
                {keyboardCaptured ? (
                  <T>Keyboard input captured. Press Ctrl+Shift+Esc or Alt+Esc to release.</T>
                ) : (
                  <T>Click display to capture keyboard and mouse input.</T>
                )}
              </TooltipPopup>
            </Tooltip>
          ) : null}

          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  size="icon-xs"
                  variant="ghost-muted"
                  aria-label={gt`Reconnect Computer Space`}
                  onClick={handleReconnect}
                >
                  <RotateCw className={cn(phase === "connecting" && "animate-spin")} />
                </Button>
              }
            />
            <TooltipPopup side="bottom">
              <T>Reconnect</T>
            </TooltipPopup>
          </Tooltip>

          {onPopout ? (
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    size="icon-xs"
                    variant="ghost-muted"
                    aria-label={gt`Pop out Computer Space`}
                    onClick={onPopout}
                  >
                    <ExternalLink />
                  </Button>
                }
              />
              <TooltipPopup side="bottom">
                <T>Pop out</T>
              </TooltipPopup>
            </Tooltip>
          ) : null}

          {onToggleExpanded ? (
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    size="icon-xs"
                    variant="ghost-muted"
                    aria-label={expanded ? gt`Restore panel size` : gt`Expand panel`}
                    onClick={onToggleExpanded}
                  >
                    {expanded ? <Minimize2 /> : <Maximize2 />}
                  </Button>
                }
              />
              <TooltipPopup side="bottom">
                {expanded ? <T>Restore size</T> : <T>Expand</T>}
              </TooltipPopup>
            </Tooltip>
          ) : null}

          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  size="icon-xs"
                  variant="ghost-muted"
                  aria-label={isFullscreen ? gt`Exit fullscreen` : gt`Enter fullscreen`}
                  onClick={handleToggleFullscreen}
                >
                  {isFullscreen ? <Minimize /> : <Maximize />}
                </Button>
              }
            />
            <TooltipPopup side="bottom">
              {isFullscreen ? <T>Exit fullscreen</T> : <T>Fullscreen</T>}
            </TooltipPopup>
          </Tooltip>
        </div>
      </div>

      {/* Main viewer body */}
      <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
        {showCanvas ? (
          <ComputerSpaceCanvas
            ref={canvasHandleRef}
            resolution={resolution}
            interactive={phase === "live"}
            surfaceTone={surfaceTone}
            onInput={handleInput}
            onFocusChange={handleFocusChange}
          />
        ) : null}

        {showCanvas && (phase === "connecting" || phase === "reconnecting") ? (
          <div
            data-slot="computer-space-overlay-banner"
            className="pointer-events-none absolute inset-x-0 top-3 z-10 flex justify-center px-3"
          >
            <div className="pointer-events-auto inline-flex items-center gap-2 rounded-full border border-border/80 bg-popover/95 px-3 py-1 text-xs text-popover-foreground shadow-md backdrop-blur-sm">
              <Spinner size="xs" />
              <span>
                {detail ??
                  (phase === "reconnecting"
                    ? gt`Reconnecting to Computer Space...`
                    : gt`Connecting to Computer Space...`)}
              </span>
              {phase === "reconnecting" ? (
                <Button size="micro" variant="outline" onClick={handleReconnect}>
                  <T>Reconnect now</T>
                </Button>
              ) : null}
            </div>
          </div>
        ) : null}

        {phase === "unconfigured" ? (
          <div
            data-slot="computer-space-unconfigured"
            className="flex flex-1 flex-col items-center justify-center p-6 text-center"
          >
            <div
              data-slot="computer-space-card"
              className="flex max-w-sm flex-col items-center gap-3 rounded-xl border border-border bg-card p-6"
            >
              <div className="flex size-10 items-center justify-center rounded-lg border border-border/70 bg-muted/50 text-muted-foreground">
                <Monitor className="size-5" />
              </div>
              <div className="space-y-1">
                <h3 className="text-sm font-medium">
                  <T>Computer Space not configured</T>
                </h3>
                <p
                  data-slot="computer-space-muted"
                  className="text-xs leading-relaxed text-muted-foreground"
                >
                  {detail ??
                    gt`This environment does not have a live Computer Space stream configured yet.`}
                </p>
              </div>
              <Button size="sm" variant="outline" onClick={handleReconnect}>
                <RotateCw className="size-3.5" />
                <T>Check again</T>
              </Button>
            </div>
          </div>
        ) : null}

        {!showCanvas && phase === "connecting" ? (
          <div
            data-slot="computer-space-connecting"
            className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center"
          >
            <Spinner size="md" tone="muted" />
            <p data-slot="computer-space-muted" className="text-xs text-muted-foreground">
              {detail ?? gt`Connecting to Computer Space...`}
            </p>
          </div>
        ) : null}

        {!showCanvas && phase === "reconnecting" ? (
          <div
            data-slot="computer-space-reconnecting"
            className="flex flex-1 flex-col items-center justify-center p-6 text-center"
          >
            <div
              data-slot="computer-space-card"
              className="flex max-w-sm flex-col items-center gap-3 rounded-xl border border-border bg-card p-6"
            >
              <Spinner size="md" tone="muted" />
              <div className="space-y-1">
                <h3 className="text-sm font-medium">
                  <T>Reconnecting</T>
                </h3>
                <p
                  data-slot="computer-space-muted"
                  className="text-xs leading-relaxed text-muted-foreground"
                >
                  {detail ?? gt`Connection interrupted. Attempting to restore the stream...`}
                </p>
              </div>
              <Button size="sm" variant="outline" onClick={handleReconnect}>
                <RotateCw className="size-3.5" />
                <T>Reconnect now</T>
              </Button>
            </div>
          </div>
        ) : null}

        {phase === "error" ? (
          <div
            role="alert"
            data-slot="computer-space-error"
            className="flex flex-1 flex-col items-center justify-center p-6 text-center"
          >
            <div
              data-slot="computer-space-error-card"
              className="flex max-w-sm flex-col items-center gap-3 rounded-xl border border-destructive/30 bg-card p-6"
            >
              <div className="flex size-10 items-center justify-center rounded-lg border border-destructive/30 bg-destructive/10 text-destructive">
                <CircleAlert className="size-5" />
              </div>
              <div className="space-y-1">
                <h3 className="text-sm font-medium">
                  <T>Computer Space unavailable</T>
                </h3>
                <p
                  data-slot="computer-space-muted"
                  className="text-xs leading-relaxed text-muted-foreground"
                >
                  {detail ?? gt`Unable to connect to the Computer Space stream.`}
                </p>
              </div>
              <Button size="sm" variant="outline" onClick={handleReconnect}>
                <RotateCw className="size-3.5" />
                <T>Reconnect</T>
              </Button>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
