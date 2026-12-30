import {
  type ComputerSpaceDesktopAction,
  type ComputerSpaceGeometry,
  type ComputerSpaceInputEvent,
  type ComputerSpaceLiveKitPointerPacket,
  type ComputerSpaceLiveKitStatePacket,
  type ComputerSpaceWindowNode,
} from "@t3tools/contracts";

export interface CommandResult {
  readonly exitCode: number;
  readonly stdout: Uint8Array;
  readonly stderr: Uint8Array;
}

export type CommandRunner = (
  cmd: string,
  args: ReadonlyArray<string>,
  signal?: AbortSignal,
) => Promise<CommandResult>;

const textDecoder = new TextDecoder();

const clamp01 = (value: number): number => {
  if (!Number.isFinite(value)) return 0;
  if (value < 0) return 0;
  if (value > 1) return 1;
  return value;
};

const capStr = (value: unknown, max: number): string =>
  typeof value === "string" ? value.slice(0, max) : "";

interface HyprMonitorJson {
  readonly width?: number;
  readonly height?: number;
  readonly scale?: number;
  readonly x?: number;
  readonly y?: number;
  readonly focused?: boolean;
}

interface HyprWorkspaceJson {
  readonly id?: number;
}

interface HyprWindowJson {
  readonly address?: string;
  readonly class?: string;
  readonly title?: string;
  readonly workspace?: { readonly id?: number };
  readonly at?: ReadonlyArray<number>;
  readonly size?: ReadonlyArray<number>;
}

export interface HyprlandSnapshotRaw {
  readonly clientsJson: string;
  readonly activeWindowJson: string;
  readonly activeWorkspaceJson: string;
  readonly monitorsJson: string;
  readonly nowMs: number;
}

const parseJsonSafe = <T>(raw: string, fallback: T): T => {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
};

/**
 * Converts `hyprctl -j` outputs into a compact, contract-validated `desktop.state` snapshot
 * with normalized `[x, y, w, h]` window bounds relative to the focused monitor.
 */
export function parseHyprlandSnapshot(raw: HyprlandSnapshotRaw): ComputerSpaceLiveKitStatePacket {
  const monitors = parseJsonSafe<Array<HyprMonitorJson>>(raw.monitorsJson, []);
  const monitor = monitors.find((m) => m.focused) ??
    monitors[0] ?? {
      width: 1920,
      height: 1080,
      scale: 1,
      x: 0,
      y: 0,
    };

  const widthPx = typeof monitor.width === "number" && monitor.width > 0 ? monitor.width : 1920;
  const heightPx = typeof monitor.height === "number" && monitor.height > 0 ? monitor.height : 1080;
  const originX = typeof monitor.x === "number" && Number.isFinite(monitor.x) ? monitor.x : 0;
  const originY = typeof monitor.y === "number" && Number.isFinite(monitor.y) ? monitor.y : 0;
  const scaleFactor =
    typeof monitor.scale === "number" && Number.isFinite(monitor.scale) && monitor.scale > 0
      ? monitor.scale
      : undefined;

  const activeWorkspace = parseJsonSafe<HyprWorkspaceJson>(raw.activeWorkspaceJson, {});
  const workspace =
    typeof activeWorkspace.id === "number" && Number.isInteger(activeWorkspace.id)
      ? activeWorkspace.id
      : 1;

  const activeWindow = parseJsonSafe<HyprWindowJson>(raw.activeWindowJson, {});
  const activeWindowId =
    typeof activeWindow.address === "string" && activeWindow.address.trim()
      ? capStr(activeWindow.address, 128)
      : null;

  const clients = parseJsonSafe<Array<HyprWindowJson>>(raw.clientsJson, []);
  const windows: Array<ComputerSpaceWindowNode> = [];
  for (const client of clients.slice(0, 64)) {
    const id = capStr(client.address, 128);
    if (!id) continue;
    const atX = typeof client.at?.[0] === "number" ? client.at[0] - originX : 0;
    const atY = typeof client.at?.[1] === "number" ? client.at[1] - originY : 0;
    const sizeW = typeof client.size?.[0] === "number" ? client.size[0] : 0;
    const sizeH = typeof client.size?.[1] === "number" ? client.size[1] : 0;
    const wsId =
      typeof client.workspace?.id === "number" && Number.isInteger(client.workspace.id)
        ? client.workspace.id
        : workspace;
    windows.push({
      id,
      cls: capStr(client.class, 128),
      title: capStr(client.title, 200),
      workspace: wsId,
      focused: activeWindowId !== null && id === activeWindowId,
      bounds: [
        clamp01(atX / widthPx),
        clamp01(atY / heightPx),
        clamp01(sizeW / widthPx),
        clamp01(sizeH / heightPx),
      ],
    });
  }

  return {
    v: 1,
    t: raw.nowMs,
    workspace,
    geometry: {
      width_px: widthPx,
      height_px: heightPx,
      ...(scaleFactor !== undefined ? { scale_factor: scaleFactor } : {}),
    },
    activeWindowId,
    windows,
  };
}

export interface DesktopStateReader {
  readonly readState: (signal?: AbortSignal) => Promise<ComputerSpaceLiveKitStatePacket>;
}

/** Reads stock Hyprland IPC state via `hyprctl -j` (no root, no X11). */
export function createHyprlandStateReader(options: {
  readonly run: CommandRunner;
  readonly now?: () => number;
}): DesktopStateReader {
  const now = options.now ?? (() => Date.now());
  const readStdout = async (args: ReadonlyArray<string>, signal?: AbortSignal): Promise<string> => {
    const result = await options.run("hyprctl", ["-j", ...args], signal);
    if (result.exitCode !== 0) {
      throw new Error(`hyprctl ${args.join(" ")} exited with ${result.exitCode}.`);
    }
    return textDecoder.decode(result.stdout);
  };

  return {
    async readState(signal?: AbortSignal) {
      const [clientsJson, activeWindowJson, activeWorkspaceJson, monitorsJson] = await Promise.all([
        readStdout(["clients"], signal),
        readStdout(["activewindow"], signal),
        readStdout(["activeworkspace"], signal),
        readStdout(["monitors"], signal),
      ]);
      return parseHyprlandSnapshot({
        clientsJson,
        activeWindowJson,
        activeWorkspaceJson,
        monitorsJson,
        nowMs: now(),
      });
    },
  };
}

export interface PointerPixelPoint {
  readonly x: number;
  readonly y: number;
}

export function normalizedToPixels(
  xNormalized: number,
  yNormalized: number,
  geometry: ComputerSpaceGeometry,
): PointerPixelPoint {
  const maxX = Math.max(0, Math.round(geometry.width_px) - 1);
  const maxY = Math.max(0, Math.round(geometry.height_px) - 1);
  return {
    x: Math.round(clamp01(xNormalized) * maxX),
    y: Math.round(clamp01(yNormalized) * maxY),
  };
}

const ALLOWED_HYPRCTL_VERBS = new Set([
  "dispatch",
  "clients",
  "activewindow",
  "activeworkspace",
  "monitors",
]);

const MODIFIER_TO_WTYPE: Readonly<Record<string, string>> = {
  shift: "shift",
  control: "ctrl",
  ctrl: "ctrl",
  option: "alt",
  alt: "alt",
  command: "logo",
  super: "logo",
  meta: "logo",
};

const KEY_TO_WTYPE: Readonly<Record<string, string>> = {
  enter: "Return",
  return: "Return",
  escape: "Escape",
  esc: "Escape",
  tab: "Tab",
  backspace: "BackSpace",
  delete: "Delete",
  space: "space",
  arrowleft: "Left",
  arrowright: "Right",
  arrowup: "Up",
  arrowdown: "Down",
};

export interface DesktopActionResult {
  readonly ok: boolean;
  readonly error?: string;
}

export interface DesktopActionExecutor {
  readonly execute: (
    action: ComputerSpaceDesktopAction,
    signal?: AbortSignal,
  ) => Promise<DesktopActionResult>;
}

/**
 * Translates validated `desktop.action` commands into argv-only Wayland/Hyprland commands
 * (never invoking a shell). Rejects `hyprctl dispatch exec/execr` unless explicitly opted in.
 */
export function createHyprlandActionExecutor(options: {
  readonly run: CommandRunner;
  readonly getGeometry: () => ComputerSpaceGeometry;
  readonly allowExec?: boolean;
  readonly onClickPx?: (
    point: PointerPixelPoint,
    button: "left" | "middle" | "right",
    signal?: AbortSignal,
  ) => Promise<void>;
}): DesktopActionExecutor {
  const allowExec = options.allowExec ?? false;

  const moveCursorPx = async (point: PointerPixelPoint, signal?: AbortSignal) => {
    const result = await options.run(
      "hyprctl",
      ["dispatch", "movecursor", String(point.x), String(point.y)],
      signal,
    );
    if (result.exitCode !== 0) {
      throw new Error(`hyprctl movecursor failed (${result.exitCode}).`);
    }
  };

  return {
    async execute(action, signal) {
      try {
        switch (action.kind) {
          case "hyprctl": {
            const verb = action.args[0];
            if (!verb || !ALLOWED_HYPRCTL_VERBS.has(verb)) {
              return { ok: false, error: `Disallowed hyprctl subcommand: ${verb ?? ""}` };
            }
            if (verb === "dispatch") {
              const dispatcher = action.args[1]?.toLowerCase();
              if (!allowExec && (dispatcher === "exec" || dispatcher === "execr")) {
                return { ok: false, error: "hyprctl dispatch exec is disabled by policy." };
              }
            }
            const result = await options.run("hyprctl", action.args, signal);
            return result.exitCode === 0
              ? { ok: true }
              : { ok: false, error: `hyprctl exited with ${result.exitCode}.` };
          }
          case "type": {
            const result = await options.run("wtype", ["--", action.text], signal);
            return result.exitCode === 0
              ? { ok: true }
              : { ok: false, error: `wtype exited with ${result.exitCode}.` };
          }
          case "hotkey": {
            const args: Array<string> = [];
            const heldModifiers: Array<string> = [];
            for (const rawKey of action.keys) {
              const lower = rawKey.toLowerCase();
              const modifier = MODIFIER_TO_WTYPE[lower];
              if (modifier && action.keys.length > 1) {
                args.push("-M", modifier);
                heldModifiers.push(modifier);
              } else {
                args.push("-k", KEY_TO_WTYPE[lower] ?? rawKey);
              }
            }
            for (const modifier of heldModifiers.reverse()) {
              args.push("-m", modifier);
            }
            const result = await options.run("wtype", args, signal);
            return result.exitCode === 0
              ? { ok: true }
              : { ok: false, error: `wtype hotkey exited with ${result.exitCode}.` };
          }
          case "click": {
            const point = normalizedToPixels(action.x, action.y, options.getGeometry());
            const button = action.button ?? "left";
            if (options.onClickPx) {
              await options.onClickPx(point, button, signal);
              return { ok: true };
            }
            await moveCursorPx(point, signal);
            return { ok: false, error: "No pointer click injector configured." };
          }
        }
      } catch (error) {
        return {
          ok: false,
          error: error instanceof Error ? error.message : "Desktop action failed.",
        };
      }
    },
  };
}

export interface DesktopInputAdapter {
  readonly applyPointer: (packet: ComputerSpaceLiveKitPointerPacket) => Promise<void>;
  readonly applyInputEvents: (events: ReadonlyArray<ComputerSpaceInputEvent>) => Promise<void>;
}

/**
 * Applies validated pointer/input DataChannel packets using native Wayland/Hyprland commands
 * and optional injected low-level handlers (e.g. `zwlr_virtual_pointer_v1` or `/dev/uinput`).
 */
export function createWaylandInputAdapter(options: {
  readonly run: CommandRunner;
  readonly getGeometry: () => ComputerSpaceGeometry;
  readonly onPointerPx?: (point: PointerPixelPoint) => Promise<void> | void;
  readonly onButtonEvent?: (event: {
    readonly phase: "down" | "up" | "cancel";
    readonly button: "left" | "middle" | "right" | null;
    readonly point: PointerPixelPoint;
    readonly modifiers: ReadonlyArray<string>;
  }) => Promise<void> | void;
  readonly onScrollEvent?: (event: {
    readonly point: PointerPixelPoint;
    readonly deltaX: number;
    readonly deltaY: number;
    readonly precise: boolean;
  }) => Promise<void> | void;
}): DesktopInputAdapter {
  const moveCursor = async (point: PointerPixelPoint) => {
    if (options.onPointerPx) {
      await options.onPointerPx(point);
      return;
    }
    await options.run("hyprctl", ["dispatch", "movecursor", String(point.x), String(point.y)]);
  };

  return {
    async applyPointer(packet) {
      const point = normalizedToPixels(packet.x, packet.y, options.getGeometry());
      await moveCursor(point);
    },
    async applyInputEvents(events) {
      for (const event of events) {
        switch (event.kind) {
          case "pointer": {
            const point = normalizedToPixels(
              event.x_normalized,
              event.y_normalized,
              options.getGeometry(),
            );
            await moveCursor(point);
            if (event.phase !== "move" && options.onButtonEvent) {
              await options.onButtonEvent({
                phase: event.phase,
                button: event.button,
                point,
                modifiers: event.modifiers,
              });
            }
            break;
          }
          case "scroll": {
            if (options.onScrollEvent) {
              const point = normalizedToPixels(
                event.x_normalized,
                event.y_normalized,
                options.getGeometry(),
              );
              await options.onScrollEvent({
                point,
                deltaX: event.delta_x,
                deltaY: event.delta_y,
                precise: event.precise,
              });
            }
            break;
          }
          case "text_commit": {
            await options.run("wtype", ["--", event.text]);
            break;
          }
          case "key": {
            const lower = event.key.toLowerCase();
            const mapped = KEY_TO_WTYPE[lower] ?? event.key;
            const flag = event.state === "down" ? "-P" : "-p";
            await options.run("wtype", [flag, mapped]);
            break;
          }
        }
      }
    },
  };
}

export interface RawDesktopFrame {
  readonly data: Uint8Array;
  readonly width: number;
  readonly height: number;
  /** Matches `@livekit/rtc-node` `VideoBufferType` (`0` = RGBA, `3` = BGRA, `4` = RGB24, `5` = I420, `10` = NV12). */
  readonly bufferType: number;
}

export interface DesktopFrameCapture {
  readonly width: number;
  readonly height: number;
  readonly captureFrame: (signal?: AbortSignal) => Promise<RawDesktopFrame>;
  readonly close?: () => Promise<void> | void;
}

/**
 * Parses a binary PPM (`P6`) frame into RGB24 bytes (`VideoBufferType.RGB24 = 4`).
 * Lets stock `grim -t ppm -` work without installing extra encoder/capture software.
 */
export function parsePpmFrame(bytes: Uint8Array): RawDesktopFrame | null {
  if (bytes.byteLength < 11 || bytes[0] !== 0x50 || bytes[1] !== 0x36) return null;
  let offset = 2;
  const tokens: Array<string> = [];
  while (tokens.length < 3 && offset < bytes.byteLength) {
    while (offset < bytes.byteLength) {
      const b = bytes[offset]!;
      if (b === 0x20 || b === 0x09 || b === 0x0a || b === 0x0d) {
        offset++;
        continue;
      }
      if (b === 0x23) {
        while (offset < bytes.byteLength && bytes[offset] !== 0x0a) offset++;
        continue;
      }
      break;
    }
    const start = offset;
    while (offset < bytes.byteLength) {
      const b = bytes[offset]!;
      if (b === 0x20 || b === 0x09 || b === 0x0a || b === 0x0d) break;
      offset++;
    }
    if (offset === start) return null;
    tokens.push(textDecoder.decode(bytes.subarray(start, offset)));
  }
  if (tokens.length !== 3) return null;
  const width = Number.parseInt(tokens[0]!, 10);
  const height = Number.parseInt(tokens[1]!, 10);
  const maxVal = Number.parseInt(tokens[2]!, 10);
  if (!Number.isInteger(width) || width <= 0 || !Number.isInteger(height) || height <= 0) {
    return null;
  }
  if (maxVal !== 255) return null;
  // Exactly one whitespace byte separates maxVal from raw RGB24 pixels.
  const pixelStart = offset + 1;
  const expectedBytes = width * height * 3;
  if (pixelStart + expectedBytes > bytes.byteLength) return null;
  return {
    data: bytes.subarray(pixelStart, pixelStart + expectedBytes),
    width,
    height,
    bufferType: 4, // VideoBufferType.RGB24
  };
}

/** Fallback Wayland frame capture using stock `grim -t ppm -` (pluggable with PipeWire/VA-API later). */
export function createGrimFrameCapture(options: {
  readonly run: CommandRunner;
  readonly width: number;
  readonly height: number;
  readonly outputName?: string;
}): DesktopFrameCapture {
  return {
    width: options.width,
    height: options.height,
    async captureFrame(signal) {
      const args = ["-t", "ppm"];
      if (options.outputName) {
        args.push("-o", options.outputName);
      }
      args.push("-");
      const result = await options.run("grim", args, signal);
      if (result.exitCode !== 0) {
        throw new Error(`grim exited with ${result.exitCode}.`);
      }
      const frame = parsePpmFrame(result.stdout);
      if (!frame) {
        throw new Error("grim returned invalid PPM frame data.");
      }
      return frame;
    },
  };
}
