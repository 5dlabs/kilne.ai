import type { ComputerSpaceInputEvent as ComputerSpaceWireInputEvent } from "@t3tools/contracts";

import type {
  ComputerKeyModifiers,
  ComputerSpaceInputEvent,
  ComputerSpaceResolution,
} from "./computerSpaceTypes";

type ComputerSpaceWireModifiers = Extract<
  ComputerSpaceWireInputEvent,
  { readonly kind: "key" }
>["modifiers"];

function toModifierList(modifiers: ComputerKeyModifiers | undefined): ComputerSpaceWireModifiers {
  if (modifiers === undefined) return [];
  return [
    ...(modifiers.shift ? (["shift"] as const) : []),
    ...(modifiers.ctrl ? (["control"] as const) : []),
    ...(modifiers.alt ? (["option"] as const) : []),
    ...(modifiers.meta ? (["command"] as const) : []),
  ];
}

function normalize(value: number, size: number): number {
  return Math.max(0, Math.min(1, value / Math.max(1, size - 1)));
}

/**
 * Translates a viewer event into the input event both transports carry. `frame` is the size the
 * viewer mapped its coordinates against. Null means the event is not desktop input.
 */
export function toWireInputEvent(
  event: ComputerSpaceInputEvent,
  frame: ComputerSpaceResolution,
): ComputerSpaceWireInputEvent | null {
  switch (event.type) {
    case "pointer_move":
      return {
        kind: "pointer",
        phase: "move",
        button: null,
        x_normalized: normalize(event.x, frame.width),
        y_normalized: normalize(event.y, frame.height),
        modifiers: [],
      };
    case "pointer_down":
    case "pointer_up":
      return {
        kind: "pointer",
        phase: event.type === "pointer_down" ? "down" : "up",
        button: event.button === "back" || event.button === "forward" ? null : event.button,
        x_normalized: normalize(event.x, frame.width),
        y_normalized: normalize(event.y, frame.height),
        modifiers: toModifierList(event.modifiers),
      };
    case "wheel":
      return {
        kind: "scroll",
        x_normalized: normalize(event.x, frame.width),
        y_normalized: normalize(event.y, frame.height),
        delta_x: event.deltaX,
        delta_y: event.deltaY,
        phase: "none",
        momentum_phase: "none",
        precise: event.deltaMode === "pixel",
      };
    case "text":
      return { kind: "text_commit", text: event.text };
    case "key_down":
    case "key_up": {
      const key = event.key === " " ? "space" : event.key.toLowerCase();
      if (key.length === 0 || key.length > 32) return null;
      return {
        kind: "key",
        key,
        state: event.type === "key_down" ? "down" : "up",
        modifiers: toModifierList(event.modifiers),
        repeat: event.type === "key_down" && event.repeat,
      };
    }
    case "request_keyframe":
    case "resize_hint":
    case "ping":
      return null;
  }
}
