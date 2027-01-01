import { CheckIcon, SettingsIcon } from "lucide-react";
import { T, useGT } from "gt-react";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import type { MotionValue } from "./beui/lib/motion";
import type { SuperbotLifecycleStatus, SuperbotPresenceAppearance } from "./superbotSurfaceStore";

export interface SuperbotVisualPresenceProps {
  readonly status: SuperbotLifecycleStatus;
  readonly appearance: SuperbotPresenceAppearance;
  readonly activity: MotionValue<number>;
  readonly micMuted?: boolean | undefined;
  readonly speakerMuted?: boolean | undefined;
  readonly onAppearanceChange: (next: SuperbotPresenceAppearance) => void;
  readonly onInterrupt?: (() => void) | undefined;
  readonly onPrimaryAction?: (() => void) | undefined;
}

function getStatusLabel(
  status: SuperbotLifecycleStatus,
  micMuted: boolean,
  speakerMuted: boolean,
  gt: ReturnType<typeof useGT>,
): string {
  switch (status) {
    case "connecting":
      return gt`Connecting…`;
    case "listening":
      if (micMuted && speakerMuted) return gt`Mic & speaker muted`;
      if (micMuted) return gt`Mic muted`;
      return gt`Listening`;
    case "thinking":
      return gt`Thinking…`;
    case "speaking":
      return speakerMuted ? gt`Speaking · Speaker muted` : gt`Speaking`;
    case "error":
      return gt`Needs attention`;
    case "ended":
    case "idle":
      return gt`Ready`;
  }
}

function SuperbotMascotSvg({ status }: { readonly status: SuperbotLifecycleStatus }) {
  const isSpeaking = status === "speaking";
  const isListening = status === "listening" || status === "thinking";
  return (
    <svg
      width="58"
      height="58"
      viewBox="0 0 58 58"
      fill="none"
      aria-hidden="true"
      data-slot="superbot-mascot-svg"
    >
      <rect
        x="11"
        y="14"
        width="36"
        height="30"
        rx="12"
        stroke="currentColor"
        strokeWidth="2.2"
        opacity="0.92"
      />
      <line
        x1="29"
        y1="8"
        x2="29"
        y2="14"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
        opacity="0.72"
      />
      <circle cx="29" cy="7" r="2.5" fill="var(--sb-amber-bright)" />
      <circle cx="22.5" cy="27" r={isListening ? "2.8" : "2.4"} fill="var(--sb-ink)" />
      <circle cx="35.5" cy="27" r={isListening ? "2.8" : "2.4"} fill="var(--sb-ink)" />
      {isSpeaking ? (
        <rect x="23.5" y="34.5" width="11" height="4.5" rx="2.25" fill="var(--sb-amber-bright)" />
      ) : (
        <path
          d="M23.5 36.2C25.2 38 32.8 38 34.5 36.2"
          stroke="var(--sb-amber-bright)"
          strokeWidth="2.2"
          strokeLinecap="round"
        />
      )}
    </svg>
  );
}

/**
 * Centered warm radial Orb (default) or optional minimal geometric Mascot with a quiet,
 * zero-layout-footprint Appearance popover anchored beside it.
 */
export function SuperbotVisualPresence({
  status,
  appearance,
  activity,
  micMuted = false,
  speakerMuted = false,
  onAppearanceChange,
  onInterrupt,
  onPrimaryAction,
}: SuperbotVisualPresenceProps) {
  const gt = useGT();
  const stageRef = useRef<HTMLDivElement | null>(null);
  const anchorRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);

  const closeAndRestoreFocus = () => {
    triggerRef.current?.focus();
    setMenuOpen(false);
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Streams external audio activity MotionValue directly to a CSS custom property without triggering React re-renders.
  useEffect(() => {
    const update = (value: number) => {
      const clamped = Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0));
      stageRef.current?.style.setProperty("--sb-activity", clamped.toFixed(3));
    };
    update(activity.get());
    return activity.on("change", update);
  }, [activity]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Focuses the selected menu item and tracks outside clicks in the popout document.
  useEffect(() => {
    if (!menuOpen) return;
    menuRef.current?.querySelector<HTMLButtonElement>('[aria-checked="true"]')?.focus();
    const ownerDoc = anchorRef.current?.ownerDocument ?? document;
    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (target && anchorRef.current?.contains(target)) return;
      setMenuOpen(false);
    };
    ownerDoc.addEventListener("mousedown", handlePointerDown);
    return () => ownerDoc.removeEventListener("mousedown", handlePointerDown);
  }, [menuOpen]);

  const handleMenuKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      closeAndRestoreFocus();
      return;
    }
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    const items = Array.from(
      event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]'),
    );
    if (items.length === 0) return;
    event.preventDefault();
    const current = items.findIndex((item) => item === event.target);
    const next =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? items.length - 1
          : (current + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
    items[next]?.focus();
  };

  const statusLabel = getStatusLabel(status, micMuted, speakerMuted, gt);
  const handlePresenceClick = () => {
    if (status === "speaking" && onInterrupt) {
      onInterrupt();
      return;
    }
    if ((status === "idle" || status === "ended" || status === "error") && onPrimaryAction) {
      onPrimaryAction();
    }
  };

  const presenceAriaLabel =
    status === "speaking"
      ? gt`Kilne is speaking. Activate to interrupt.`
      : status === "idle" || status === "ended"
        ? gt`Start Talk with Kilne`
        : status === "error"
          ? gt`Retry Talk with Kilne`
          : gt`Kilne status: ${{ statusLabel }}`;

  return (
    <div
      ref={stageRef}
      data-slot="superbot-presence-stage"
      data-appearance={appearance}
      data-status={status}
      className="flex shrink-0 flex-col items-center py-3"
    >
      <div className="relative inline-flex items-center justify-center">
        {appearance === "orb" ? (
          <button
            type="button"
            data-slot="superbot-orb-button"
            data-status={status}
            aria-label={presenceAriaLabel}
            onClick={handlePresenceClick}
            className="inline-flex items-center justify-center"
          >
            <span data-slot="superbot-orb-aura" aria-hidden="true" />
            <span data-slot="superbot-orb-core" aria-hidden="true" />
          </button>
        ) : (
          <button
            type="button"
            data-slot="superbot-mascot-button"
            data-status={status}
            aria-label={presenceAriaLabel}
            onClick={handlePresenceClick}
          >
            <SuperbotMascotSvg status={status} />
          </button>
        )}

        {/* Quiet Appearance button positioned with zero layout footprint */}
        <div
          ref={anchorRef}
          data-slot="superbot-appearance-anchor"
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) setMenuOpen(false);
          }}
        >
          <button
            type="button"
            ref={triggerRef}
            data-slot="superbot-appearance-trigger"
            aria-label={gt`Appearance`}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((prev) => !prev)}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault();
                setMenuOpen(true);
              }
            }}
          >
            <SettingsIcon className="size-3.5" aria-hidden="true" />
          </button>

          {menuOpen ? (
            <div
              ref={menuRef}
              role="menu"
              onKeyDown={handleMenuKeyDown}
              aria-label={gt`Appearance`}
              data-slot="superbot-appearance-popover"
              className="absolute top-9 right-0 w-36 overflow-hidden rounded-xl py-1"
            >
              <div data-slot="superbot-popover-title" className="px-3 py-1.5 text-2xs font-medium">
                <T>Appearance</T>
              </div>
              <button
                type="button"
                role="menuitemradio"
                tabIndex={-1}
                aria-checked={appearance === "orb"}
                data-slot="superbot-popover-item"
                data-appearance-option="orb"
                data-selected={appearance === "orb" ? "true" : "false"}
                onClick={() => {
                  onAppearanceChange("orb");
                  closeAndRestoreFocus();
                }}
                className="flex w-full items-center justify-between px-3 py-2 text-left text-xs font-medium"
              >
                <span>
                  <T>Orb</T>
                </span>
                {appearance === "orb" ? (
                  <CheckIcon className="size-3.5" aria-hidden="true" />
                ) : null}
              </button>
              <button
                type="button"
                role="menuitemradio"
                tabIndex={-1}
                aria-checked={appearance === "mascot"}
                data-slot="superbot-popover-item"
                data-appearance-option="mascot"
                data-selected={appearance === "mascot" ? "true" : "false"}
                onClick={() => {
                  onAppearanceChange("mascot");
                  closeAndRestoreFocus();
                }}
                className="flex w-full items-center justify-between px-3 py-2 text-left text-xs font-medium"
              >
                <span>
                  <T>Mascot</T>
                </span>
                {appearance === "mascot" ? (
                  <CheckIcon className="size-3.5" aria-hidden="true" />
                ) : null}
              </button>
            </div>
          ) : null}
        </div>
      </div>

      <div className="mt-2.5 flex items-center gap-2">
        <span
          data-slot="superbot-status-label"
          data-status={status}
          className="text-xs font-medium tracking-tight"
        >
          {statusLabel}
        </span>
        {status === "speaking" && onInterrupt ? (
          <button
            type="button"
            data-slot="superbot-interrupt-pill"
            aria-label={gt`Interrupt speaking`}
            onClick={onInterrupt}
            className="rounded-full px-2 py-0.5 text-2xs font-medium"
          >
            <T>Interrupt</T>
          </button>
        ) : null}
      </div>
    </div>
  );
}
