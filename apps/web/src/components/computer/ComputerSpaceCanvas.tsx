import {
  type ClipboardEvent as ReactClipboardEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type Ref,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";

import { useGT } from "gt-react";
import { useStableCallback } from "~/hooks/useStableCallback";
import { cn } from "~/lib/utils";

import "./computer-space.css";
import {
  computeFittedViewport,
  createPointerMoveCoalescer,
  extractKeyModifiers,
  type FittedViewport,
  isKeyboardReleaseChord,
  mapClientPointToRemote,
  type PointerMoveCoalescer,
  translateKeyboardEvent,
  translateMouseButton,
} from "./computerSpaceInput";
import type {
  ComputerSpaceDecodedFrame,
  ComputerSpaceInputEvent,
  ComputerSpaceResolution,
} from "./computerSpaceTypes";

export interface ComputerSpaceCanvasHandle {
  drawFrame(frame: ComputerSpaceDecodedFrame): void;
  focus(): void;
  blur(): void;
  clear(): void;
}

export interface ComputerSpaceCanvasProps {
  readonly ref?: Ref<ComputerSpaceCanvasHandle>;
  readonly resolution: ComputerSpaceResolution;
  readonly interactive?: boolean;
  readonly surfaceTone?: "t3" | "superbot";
  readonly onInput: (event: ComputerSpaceInputEvent) => void;
  readonly onFocusChange?: (focused: boolean) => void;
  readonly className?: string;
}

const MAX_BACKING_DIMENSION = 4096;

function isImageDataSource(source: ComputerSpaceDecodedFrame["source"]): source is ImageData {
  return (
    typeof source === "object" &&
    source !== null &&
    "data" in source &&
    source.data instanceof Uint8ClampedArray
  );
}

function drawDecodedFrameToCanvas(
  canvas: HTMLCanvasElement,
  frame: ComputerSpaceDecodedFrame,
  hasDrawnFrameRef: { current: boolean },
  scratchCanvasRef: { current: HTMLCanvasElement | null },
): void {
  try {
    if (canvas.width <= 1 || canvas.height <= 1) {
      const rect = canvas.getBoundingClientRect();
      const ownerWin = canvas.ownerDocument.defaultView;
      const dpr = Math.max(1, ownerWin?.devicePixelRatio ?? 1);
      canvas.width = Math.min(
        MAX_BACKING_DIMENSION,
        Math.max(1, Math.round((rect.width > 0 ? rect.width : frame.width) * dpr)),
      );
      canvas.height = Math.min(
        MAX_BACKING_DIMENSION,
        Math.max(1, Math.round((rect.height > 0 ? rect.height : frame.height) * dpr)),
      );
    }

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";

    if (isImageDataSource(frame.source)) {
      const ownerDoc = canvas.ownerDocument;
      let scratch = scratchCanvasRef.current;
      if (scratch === null || scratch.ownerDocument !== ownerDoc) {
        scratch = ownerDoc.createElement("canvas");
        scratchCanvasRef.current = scratch;
      }
      if (scratch.width !== frame.width || scratch.height !== frame.height) {
        scratch.width = frame.width;
        scratch.height = frame.height;
      }
      const scratchCtx = scratch.getContext("2d");
      if (scratchCtx) {
        scratchCtx.putImageData(frame.source, 0, 0);
        ctx.drawImage(scratch, 0, 0, canvas.width, canvas.height);
      }
    } else {
      ctx.drawImage(frame.source, 0, 0, canvas.width, canvas.height);
    }

    hasDrawnFrameRef.current = true;
  } finally {
    // Immediately release VideoFrame / ImageBitmap resources to avoid WebCodecs stalls.
    frame.close?.();
  }
}

export function ComputerSpaceCanvas({
  ref,
  resolution,
  interactive = true,
  surfaceTone = "t3",
  onInput,
  onFocusChange,
  className,
}: ComputerSpaceCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const scratchCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const hasDrawnFrameRef = useRef(false);
  const coalescerRef = useRef<PointerMoveCoalescer<ComputerSpaceInputEvent> | null>(null);

  const [focused, setFocused] = useState(false);
  const [viewport, setViewport] = useState<FittedViewport>({
    width: 0,
    height: 0,
    offsetX: 0,
    offsetY: 0,
    scaleX: 1,
    scaleY: 1,
  });

  const emitInput = useStableCallback((event: ComputerSpaceInputEvent) => {
    onInput(event);
  });

  const notifyFocusChange = useStableCallback((nextFocused: boolean) => {
    onFocusChange?.(nextFocused);
  });

  const getInteractionContext = useStableCallback(() => ({
    interactive,
    resolution,
  }));

  const ensureCanvasBackingSize = useStableCallback(
    (targetWidthCss: number, targetHeightCss: number) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ownerDoc = canvas.ownerDocument;
      const ownerWin = ownerDoc.defaultView;
      const dpr = Math.max(1, ownerWin?.devicePixelRatio ?? 1);
      const nextWidth = Math.min(
        MAX_BACKING_DIMENSION,
        Math.max(1, Math.round(targetWidthCss * dpr)),
      );
      const nextHeight = Math.min(
        MAX_BACKING_DIMENSION,
        Math.max(1, Math.round(targetHeightCss * dpr)),
      );

      if (canvas.width === nextWidth && canvas.height === nextHeight) {
        return;
      }

      // Preserve the last rendered frame across backing-store resizes so resize never flashes black.
      let snapshot: HTMLCanvasElement | null = null;
      if (hasDrawnFrameRef.current && canvas.width > 0 && canvas.height > 0) {
        snapshot = ownerDoc.createElement("canvas");
        snapshot.width = canvas.width;
        snapshot.height = canvas.height;
        const snapCtx = snapshot.getContext("2d");
        if (snapCtx) {
          snapCtx.drawImage(canvas, 0, 0);
        } else {
          snapshot = null;
        }
      }

      canvas.width = nextWidth;
      canvas.height = nextHeight;

      if (snapshot !== null) {
        const ctx = canvas.getContext("2d");
        if (ctx) {
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = "high";
          ctx.drawImage(snapshot, 0, 0, nextWidth, nextHeight);
        }
      }
    },
  );

  const drawFrame = useStableCallback((frame: ComputerSpaceDecodedFrame) => {
    const canvas = canvasRef.current;
    if (!canvas) {
      // Immediately release VideoFrame / ImageBitmap resources to avoid WebCodecs stalls.
      frame.close?.();
      return;
    }
    drawDecodedFrameToCanvas(canvas, frame, hasDrawnFrameRef, scratchCanvasRef);
  });

  const clear = useStableCallback(() => {
    hasDrawnFrameRef.current = false;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (ctx) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
  });

  useImperativeHandle(
    ref,
    () => ({
      drawFrame,
      focus: () => {
        canvasRef.current?.focus({ preventScroll: true });
      },
      blur: () => {
        canvasRef.current?.blur();
      },
      clear,
    }),
    [clear, drawFrame],
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to container ResizeObserver and ownerWindow resize to keep fitted HiDPI canvas geometry in sync
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const ownerDoc = container.ownerDocument;
    const ownerWin = ownerDoc.defaultView;

    const updateLayout = (width: number, height: number) => {
      const fitted = computeFittedViewport(width, height, resolution.width, resolution.height);
      setViewport((prev) =>
        Math.abs(prev.width - fitted.width) < 0.5 &&
        Math.abs(prev.height - fitted.height) < 0.5 &&
        Math.abs(prev.offsetX - fitted.offsetX) < 0.5 &&
        Math.abs(prev.offsetY - fitted.offsetY) < 0.5
          ? prev
          : fitted,
      );
      if (fitted.width > 0 && fitted.height > 0) {
        ensureCanvasBackingSize(fitted.width, fitted.height);
      }
    };

    const initialRect = container.getBoundingClientRect();
    updateLayout(initialRect.width, initialRect.height);

    const ResizeObserverCtor = ownerWin?.ResizeObserver;
    if (!ResizeObserverCtor) return;

    const observer = new ResizeObserverCtor((entries) => {
      const entry = entries[0];
      if (!entry) return;
      updateLayout(entry.contentRect.width, entry.contentRect.height);
    });
    observer.observe(container);

    const handleWindowResize = () => {
      const rect = container.getBoundingClientRect();
      updateLayout(rect.width, rect.height);
    };
    ownerWin?.addEventListener("resize", handleWindowResize);

    return () => {
      observer.disconnect();
      ownerWin?.removeEventListener("resize", handleWindowResize);
    };
  }, [ensureCanvasBackingSize, resolution.height, resolution.width]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- manages ownerWindow rAF pointer-move coalescer, non-passive wheel listener, and ownerWindow blur listener until unmount
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ownerWin = canvas.ownerDocument.defaultView;

    const scheduleRaf = (cb: () => void): number =>
      ownerWin ? ownerWin.requestAnimationFrame(cb) : Number(setTimeout(cb, 16));
    const cancelRaf = (handle: number): void => {
      if (ownerWin) {
        ownerWin.cancelAnimationFrame(handle);
      } else {
        clearTimeout(handle);
      }
    };

    const coalescer = createPointerMoveCoalescer<ComputerSpaceInputEvent>(
      (event) => emitInput(event),
      scheduleRaf,
      cancelRaf,
    );
    coalescerRef.current = coalescer;

    const handleWheel = (event: WheelEvent) => {
      const current = getInteractionContext();
      if (!current.interactive) return;
      event.preventDefault();
      event.stopPropagation();

      coalescer.flush();
      const rect = canvas.getBoundingClientRect();
      const point = mapClientPointToRemote(
        event.clientX,
        event.clientY,
        rect,
        current.resolution.width,
        current.resolution.height,
      );
      const deltaMode: "pixel" | "line" | "page" =
        event.deltaMode === 1 ? "line" : event.deltaMode === 2 ? "page" : "pixel";

      emitInput({
        type: "wheel",
        x: point.x,
        y: point.y,
        deltaX: event.deltaX,
        deltaY: event.deltaY,
        deltaMode,
        modifiers: extractKeyModifiers(event),
      });
    };

    const handleWindowBlur = () => {
      coalescer.cancel();
      setFocused((prev) => {
        if (prev) {
          notifyFocusChange(false);
        }
        return false;
      });
    };

    canvas.addEventListener("wheel", handleWheel, { passive: false });
    ownerWin?.addEventListener("blur", handleWindowBlur);

    return () => {
      canvas.removeEventListener("wheel", handleWheel);
      ownerWin?.removeEventListener("blur", handleWindowBlur);
      coalescer.cancel();
      if (coalescerRef.current === coalescer) {
        coalescerRef.current = null;
      }
    };
  }, [emitInput, getInteractionContext, notifyFocusChange]);

  const handlePointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!interactive) return;
    const canvas = event.currentTarget;
    canvas.focus({ preventScroll: true });
    coalescerRef.current?.flush();

    try {
      canvas.setPointerCapture(event.pointerId);
    } catch {
      // Ignore synthetic events without an active pointer ID.
    }

    const rect = canvas.getBoundingClientRect();
    const point = mapClientPointToRemote(
      event.clientX,
      event.clientY,
      rect,
      resolution.width,
      resolution.height,
    );

    event.preventDefault();
    onInput({
      type: "pointer_down",
      x: point.x,
      y: point.y,
      button: translateMouseButton(event.button),
      clickCount: event.detail > 0 ? event.detail : 1,
      modifiers: extractKeyModifiers(event),
    });
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!interactive) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const point = mapClientPointToRemote(
      event.clientX,
      event.clientY,
      rect,
      resolution.width,
      resolution.height,
    );
    const moveEvent: ComputerSpaceInputEvent = {
      type: "pointer_move",
      x: point.x,
      y: point.y,
      buttons: event.buttons,
    };
    if (coalescerRef.current) {
      coalescerRef.current.queue(moveEvent);
    } else {
      onInput(moveEvent);
    }
  };

  const handlePointerUpOrCancel = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!interactive) return;
    const canvas = event.currentTarget;
    coalescerRef.current?.flush();

    try {
      if (canvas.hasPointerCapture(event.pointerId)) {
        canvas.releasePointerCapture(event.pointerId);
      }
    } catch {
      // Ignore synthetic pointer events.
    }

    const rect = canvas.getBoundingClientRect();
    const point = mapClientPointToRemote(
      event.clientX,
      event.clientY,
      rect,
      resolution.width,
      resolution.height,
    );

    event.preventDefault();
    onInput({
      type: "pointer_up",
      x: point.x,
      y: point.y,
      button: translateMouseButton(event.button),
      modifiers: extractKeyModifiers(event),
    });
  };

  const handleContextMenu = (event: ReactMouseEvent<HTMLCanvasElement>) => {
    if (!interactive) return;
    event.preventDefault();
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLCanvasElement>) => {
    if (!interactive) return;
    if (isKeyboardReleaseChord(event.nativeEvent)) {
      event.preventDefault();
      event.stopPropagation();
      event.currentTarget.blur();
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    onInput(translateKeyboardEvent(event.nativeEvent, "down"));
  };

  const handleKeyUp = (event: ReactKeyboardEvent<HTMLCanvasElement>) => {
    if (!interactive) return;
    event.preventDefault();
    event.stopPropagation();
    onInput(translateKeyboardEvent(event.nativeEvent, "up"));
  };

  const handlePaste = (event: ReactClipboardEvent<HTMLCanvasElement>) => {
    if (!interactive) return;
    const text = event.clipboardData?.getData("text/plain");
    if (!text) return;
    event.preventDefault();
    event.stopPropagation();
    onInput({ type: "text", text });
  };

  const handleFocus = () => {
    setFocused(true);
    onFocusChange?.(true);
  };

  const handleBlur = () => {
    coalescerRef.current?.cancel();
    setFocused(false);
    onFocusChange?.(false);
  };

  const fittedStyle =
    viewport.width > 0 && viewport.height > 0
      ? {
          width: `${viewport.width}px`,
          height: `${viewport.height}px`,
        }
      : {
          aspectRatio: `${resolution.width} / ${resolution.height}`,
          maxWidth: "100%",
          maxHeight: "100%",
        };

  const gt = useGT();
  return (
    <div
      ref={containerRef}
      data-slot="computer-space-stage"
      data-surface-tone={surfaceTone}
      className={cn(
        "relative flex min-h-0 min-w-0 flex-1 items-center justify-center overflow-hidden bg-black/95 select-none",
        className,
      )}
    >
      <canvas
        ref={canvasRef}
        data-slot="computer-space-canvas"
        data-focused={focused ? "true" : "false"}
        data-interactive={interactive ? "true" : "false"}
        role="application"
        aria-label={gt`Computer Space interactive display. Click to capture keyboard and mouse input. Press Ctrl+Shift+Escape or Alt+Escape to release keyboard focus.`}
        tabIndex={interactive ? 0 : -1}
        style={fittedStyle}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUpOrCancel}
        onPointerCancel={handlePointerUpOrCancel}
        onContextMenu={handleContextMenu}
        onKeyDown={handleKeyDown}
        onKeyUp={handleKeyUp}
        onPaste={handlePaste}
        onFocus={handleFocus}
        onBlur={handleBlur}
        className={cn(
          "block touch-none rounded-xs bg-black outline-none transition-shadow",
          interactive ? "cursor-default" : "cursor-wait",
          focused && surfaceTone !== "superbot" && "ring-2 ring-inset ring-ring",
        )}
      />
    </div>
  );
}
