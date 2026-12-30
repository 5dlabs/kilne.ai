import { expect, it, vi } from "vite-plus/test";
import {
  createGrimFrameCapture,
  createHyprlandActionExecutor,
  createWaylandInputAdapter,
  normalizedToPixels,
  parseHyprlandSnapshot,
  parsePpmFrame,
  type CommandResult,
  type CommandRunner,
} from "./hyprlandDesktopAdapter.ts";

const ok = (stdout = ""): CommandResult => ({
  exitCode: 0,
  stdout: new TextEncoder().encode(stdout),
  stderr: new Uint8Array(0),
});

it("normalizes Hyprland windows relative to the focused monitor", () => {
  const state = parseHyprlandSnapshot({
    monitorsJson: JSON.stringify([
      { x: 0, y: 0, width: 1920, height: 1080, scale: 1, focused: false },
      { x: 1920, y: 0, width: 2000, height: 1000, scale: 2, focused: true },
    ]),
    activeWorkspaceJson: JSON.stringify({ id: 3 }),
    activeWindowJson: JSON.stringify({ address: "0xabc" }),
    clientsJson: JSON.stringify([
      {
        address: "0xabc",
        class: "kitty",
        title: "Shell",
        workspace: { id: 3 },
        at: [2420, 250],
        size: [1000, 500],
      },
      {
        address: "0xdef",
        class: "firefox",
        title: "Docs",
        workspace: { id: 2 },
        at: [1920, 0],
        size: [2000, 1000],
      },
    ]),
    nowMs: 1234,
  });

  expect(state).toEqual({
    v: 1,
    t: 1234,
    workspace: 3,
    geometry: { width_px: 2000, height_px: 1000, scale_factor: 2 },
    activeWindowId: "0xabc",
    windows: [
      {
        id: "0xabc",
        cls: "kitty",
        title: "Shell",
        workspace: 3,
        focused: true,
        bounds: [0.25, 0.25, 0.5, 0.5],
      },
      {
        id: "0xdef",
        cls: "firefox",
        title: "Docs",
        workspace: 2,
        focused: false,
        bounds: [0, 0, 1, 1],
      },
    ],
  });
});

it("maps normalized coordinates to monitor pixels with clamping", () => {
  const geom = { width_px: 1920, height_px: 1080 };
  expect(normalizedToPixels(0, 0, geom)).toEqual({ x: 0, y: 0 });
  expect(normalizedToPixels(1, 1, geom)).toEqual({ x: 1919, y: 1079 });
  expect(normalizedToPixels(2, -1, geom)).toEqual({ x: 1919, y: 0 });
});

it("executes safe Hyprland actions via argv, blocks exec/disallowed verbs, and maps wtype hotkeys", async () => {
  const calls: Array<{ cmd: string; args: ReadonlyArray<string> }> = [];
  const run: CommandRunner = vi.fn(async (cmd, args) => {
    calls.push({ cmd, args });
    return ok();
  });
  const onClickPx = vi.fn(async () => undefined);
  const executor = createHyprlandActionExecutor({
    run,
    getGeometry: () => ({ width_px: 1000, height_px: 500 }),
    onClickPx,
  });

  expect(await executor.execute({ kind: "hyprctl", args: ["dispatch", "workspace", "2"] })).toEqual(
    { ok: true },
  );
  expect(
    await executor.execute({ kind: "hyprctl", args: ["dispatch", "exec", "rm -rf /"] }),
  ).toEqual({ ok: false, error: "hyprctl dispatch exec is disabled by policy." });
  expect(await executor.execute({ kind: "hyprctl", args: ["eval", "bad"] })).toEqual({
    ok: false,
    error: "Disallowed hyprctl subcommand: eval",
  });
  expect(await executor.execute({ kind: "type", text: "echo hi" })).toEqual({ ok: true });
  expect(await executor.execute({ kind: "hotkey", keys: ["super", "enter"] })).toEqual({
    ok: true,
  });
  expect(await executor.execute({ kind: "click", x: 0.5, y: 0.5, button: "right" })).toEqual({
    ok: true,
  });

  expect(calls).toEqual([
    { cmd: "hyprctl", args: ["dispatch", "workspace", "2"] },
    { cmd: "wtype", args: ["--", "echo hi"] },
    { cmd: "wtype", args: ["-M", "logo", "-k", "Return", "-m", "logo"] },
  ]);
  expect(onClickPx).toHaveBeenCalledWith({ x: 500, y: 250 }, "right", undefined);
});

it("reports missing click injector instead of falsely claiming a click succeeded", async () => {
  const run: CommandRunner = vi.fn(async () => ok());
  const executor = createHyprlandActionExecutor({
    run,
    getGeometry: () => ({ width_px: 1000, height_px: 500 }),
  });

  const result = await executor.execute({ kind: "click", x: 0.5, y: 0.5 });
  expect(result).toEqual({ ok: false, error: "No pointer click injector configured." });
  expect(run).toHaveBeenCalledWith("hyprctl", ["dispatch", "movecursor", "500", "250"], undefined);
});

it("applies pointer moves, button/scroll callbacks, text commits, and key states", async () => {
  const run: CommandRunner = vi.fn(async () => ok());
  const onPointerPx = vi.fn();
  const onButtonEvent = vi.fn();
  const onScrollEvent = vi.fn();
  const input = createWaylandInputAdapter({
    run,
    getGeometry: () => ({ width_px: 1001, height_px: 501 }),
    onPointerPx,
    onButtonEvent,
    onScrollEvent,
  });

  await input.applyPointer({ v: 1, seq: 1, t: 10, x: 0.5, y: 0.5 });
  await input.applyInputEvents([
    {
      kind: "pointer",
      phase: "down",
      button: "left",
      x_normalized: 0.25,
      y_normalized: 0.5,
      modifiers: ["shift"],
    },
    {
      kind: "scroll",
      x_normalized: 0.25,
      y_normalized: 0.5,
      delta_x: 0,
      delta_y: -120,
      phase: "none",
      momentum_phase: "none",
      precise: true,
    },
    { kind: "text_commit", text: "hello" },
    { kind: "key", key: "enter", state: "down", modifiers: [], repeat: false },
    { kind: "key", key: "enter", state: "up", modifiers: [], repeat: false },
  ]);

  expect(onPointerPx).toHaveBeenNthCalledWith(1, { x: 500, y: 250 });
  expect(onPointerPx).toHaveBeenNthCalledWith(2, { x: 250, y: 250 });
  expect(onButtonEvent).toHaveBeenCalledWith({
    phase: "down",
    button: "left",
    point: { x: 250, y: 250 },
    modifiers: ["shift"],
  });
  expect(onScrollEvent).toHaveBeenCalledWith({
    point: { x: 250, y: 250 },
    deltaX: 0,
    deltaY: -120,
    precise: true,
  });
  expect(run).toHaveBeenCalledWith("wtype", ["--", "hello"]);
  expect(run).toHaveBeenCalledWith("wtype", ["-P", "Return"]);
  expect(run).toHaveBeenCalledWith("wtype", ["-p", "Return"]);
});

it("parses binary PPM P6 frames (including comments) and rejects invalid payloads", async () => {
  const header = new TextEncoder().encode("P6\n# grim\n2 1\n255\n");
  const pixels = Uint8Array.of(255, 0, 0, 0, 255, 0);
  const ppm = new Uint8Array(header.byteLength + pixels.byteLength);
  ppm.set(header, 0);
  ppm.set(pixels, header.byteLength);

  const parsed = parsePpmFrame(ppm);
  expect(parsed).toEqual({
    data: pixels,
    width: 2,
    height: 1,
    bufferType: 4,
  });
  expect(parsePpmFrame(new TextEncoder().encode("P3\n2 1\n255\n"))).toBeNull();
  expect(parsePpmFrame(ppm.subarray(0, ppm.byteLength - 1))).toBeNull();
  expect(parsePpmFrame(new TextEncoder().encode("P6\n2 1\n65535\n123456"))).toBeNull();

  const run: CommandRunner = vi.fn(async () => ({
    exitCode: 0,
    stdout: ppm,
    stderr: new Uint8Array(0),
  }));
  const capture = createGrimFrameCapture({ run, width: 2, height: 1, outputName: "HEADLESS-1" });
  expect(await capture.captureFrame()).toEqual(parsed);
  expect(run).toHaveBeenCalledWith("grim", ["-t", "ppm", "-o", "HEADLESS-1", "-"], undefined);
});
