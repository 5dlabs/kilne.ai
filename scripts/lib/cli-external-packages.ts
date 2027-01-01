/** Keep bundler externals and staged runtime dependency roots aligned. */
// Filesystem-loaded externals need dependencies outside the bundle.
const CLI_RUNTIME_EXTERNAL_PREFIXES = [
  // Cursor ships computed Webpack imports and platform helper packages.
  "@cursor/sdk",
  // Playwright reads package.json and browsers.json beside its runtime modules.
  "playwright-core",
  "node-pty",
  "ffi-rs",
  "@yuuang/",
  "@ff-labs/",
  // LiveKit loads an architecture-specific FFI binary and pino logging runtime from disk.
  "@livekit/rtc-node",
  "@livekit/rtc-ffi-bindings",
  "transcribe-cpp",
  "@transcribe-cpp/",
  "koffi",
  "@koromix/",
  // The dictation cleanup worker requires it from disk and it loads per-platform binaries.
  "onnxruntime-node",
  "onnxruntime-common",
  // The local speech worker imports it from disk to encode MP3 off the server's thread.
  "@breezystack/lamejs",
  // Speech Rule Engine reads its rule files from beside its module, and requires these.
  "speech-rule-engine",
  "@xmldom/xmldom",
  "commander",
  "wicked-good-xpath",
  "@napi-rs/keyring",
  "@clerk/electron-passkeys",
  "node-gyp-build",
  "node-addon-api",
  "bufferutil",
  "utf-8-validate",
] as const;

// Match Cursor dependency boundaries so zod does not externalize zod-to-json-schema.
const CURSOR_RUNTIME_DEPENDENCIES = [
  "@bufbuild/protobuf",
  "@connectrpc/connect",
  "@connectrpc/connect-node",
  "@connectrpc/connect-web",
  "@statsig/js-client",
  "@statsig/client-core",
  "zod",
  "undici",
  "@fastify/busboy",
] as const;

// Transitive runtime dependencies loaded dynamically or by LiveKit's pino logger.
const LIVEKIT_RUNTIME_DEPENDENCIES = [
  "@datastructures-js/deque",
  "@livekit/mutex",
  "@livekit/typed-emitter",
  "atomic-sleep",
  "colorette",
  "core-util-is",
  "dateformat",
  "end-of-stream",
  "fast-copy",
  "fast-redact",
  "fast-safe-stringify",
  "help-me",
  "inherits",
  "isarray",
  "joycon",
  "minimist",
  "on-exit-leak-free",
  "once",
  "pino",
  "pino-abstract-transport",
  "pino-pretty",
  "pino-std-serializers",
  "process-nextick-args",
  "process-warning",
  "pump",
  "quick-format-unescaped",
  "readable-stream",
  "real-require",
  "safe-buffer",
  "safe-stable-stringify",
  "secure-json-parse",
  "sonic-boom",
  "split2",
  "string_decoder",
  "strip-json-comments",
  "thread-stream",
  "util-deprecate",
  "wrappy",
] as const;

export function isRuntimeExternalCliDependency(id: string): boolean {
  return (
    CLI_RUNTIME_EXTERNAL_PREFIXES.some((prefix) => id.startsWith(prefix)) ||
    CURSOR_RUNTIME_DEPENDENCIES.some((name) => id === name || id.startsWith(`${name}/`)) ||
    LIVEKIT_RUNTIME_DEPENDENCIES.some((name) => id === name || id.startsWith(`${name}/`))
  );
}

/** Use neverBundle: false from alwaysBundle means no opinion and leaves transitive packages bundled. */
export function isExternalCliDependency(id: string): boolean {
  return isRuntimeExternalCliDependency(id);
}

export function shouldBundleCliDependency(id: string): boolean {
  if (id.startsWith("node:")) return false;
  return !isExternalCliDependency(id);
}

export function selectCliRuntimeExternalDependencies(
  dependencies: Readonly<Record<string, string>>,
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(dependencies).filter(([name]) => isRuntimeExternalCliDependency(name)),
  );
}

/** moduleCount distinguishes a clean bundle from a scan that saw no modules. */
export function findInlinedExternalPackages(modulePaths: Iterable<string>): {
  readonly moduleCount: number;
  readonly inlined: ReadonlyArray<string>;
  readonly inlinedPackages: ReadonlyArray<string>;
} {
  const packagePattern = /node_modules\/((?:@[^/\s]+\/)?[^/\s]+)\//g;

  let moduleCount = 0;
  const inlined = new Set<string>();
  const inlinedPackages = new Set<string>();
  for (const modulePath of modulePaths) {
    moduleCount += 1;
    for (const candidate of modulePath.matchAll(packagePattern)) {
      const name = candidate[1];
      if (name === undefined || name === ".pnpm" || inlinedPackages.has(name)) continue;
      inlinedPackages.add(name);
      if (isExternalCliDependency(name)) inlined.add(name);
    }
  }

  return {
    moduleCount,
    inlined: [...inlined].sort(),
    inlinedPackages: [...inlinedPackages].sort(),
  };
}
