#!/usr/bin/env bash
# Shared CI environment setup for Ankra Pipelines (non-root uid 65532, read-only rootfs)
# and local execution of ci/steps/*.sh.
#
# In Ankra containers, only /workspace, /tmp (small RAM tmpfs), and /dev/shm are writable,
# and /workspace is root-owned while steps run as uid 65532. Keep caches, HOME, TMPDIR,
# Vite+, pnpm, Electron, and optional user-space tools inside gitignored /workspace/.ankra-run.

_ci_steps_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$_ci_steps_dir/../.." && pwd)"
export REPO_ROOT

# Ensure workspace node_modules/.bin is on PATH locally and in CI.
export PATH="$REPO_ROOT/node_modules/.bin:$PATH"

if [ -n "${ANKRA_RUN_ID:-}" ] || [ "$REPO_ROOT" = "/workspace" ]; then
  _ankra_run="$REPO_ROOT/.ankra-run"
  _ankra_home="$_ankra_run/home"
  _ankra_cache="$_ankra_run/cache"
  _ankra_tools="$_ankra_run/tools"
  _ankra_tmp_root="$_ankra_run/tmp"
  _ankra_step_tmp="$_ankra_tmp_root/step-$$"

  mkdir -p \
    "$_ankra_home/.config" \
    "$_ankra_cache/xdg" \
    "$_ankra_tools/xdg" \
    "$_ankra_tools/bin" \
    "$_ankra_step_tmp"

  # TMPDIR lives inside the repo's "type": "module" scope; an empty package.json restores /tmp module auto-detection.
  printf '{}\n' >"$_ankra_tmp_root/package.json"

  export HOME="$_ankra_home"
  export TMPDIR="$_ankra_step_tmp"
  export XDG_CONFIG_HOME="$_ankra_home/.config"
  export XDG_CACHE_HOME="$_ankra_cache/xdg"
  export XDG_DATA_HOME="$_ankra_tools/xdg"

  # Per-process gitconfig avoids .lock contention across concurrent steps on shared /workspace.
  export GIT_CONFIG_GLOBAL="$_ankra_step_tmp/gitconfig"
  printf '[safe]\n\tdirectory = %s\n' "$REPO_ROOT" >"$GIT_CONFIG_GLOBAL"
  # Also seed $HOME/.gitconfig atomically so tools spawned under sanitized envs (e.g. vp run) still trust $REPO_ROOT.
  cp "$GIT_CONFIG_GLOBAL" "$_ankra_home/.gitconfig.tmp.$$" && mv -f "$_ankra_home/.gitconfig.tmp.$$" "$_ankra_home/.gitconfig"

  export CI="true"
  export PNPM_STORE_DIR="$_ankra_cache/pnpm-store"
  export pnpm_config_store_dir="$_ankra_cache/pnpm-store"
  export npm_config_store_dir="$_ankra_cache/pnpm-store"
  export pnpm_config_cache_dir="$_ankra_cache/pnpm-metadata"
  export npm_config_cache="$_ankra_cache/npm"
  export ELECTRON_CACHE="$_ankra_cache/electron"
  export electron_config_cache="$_ankra_cache/electron"
  export VP_BIN_DIR="$_ankra_tools/vp/node_modules/.bin"
  export VP_DATA_DIR="$_ankra_tools/vp-data"
  export VP_CACHE_DIR="$_ankra_cache/vp"
  export VP_NODE_MANAGER="no"

  # Workspace vp must win once installed so tests and @effect/vitest share one vitest instance; bootstrap vp is only for the first vp install.
  export PATH="$REPO_ROOT/node_modules/.bin:$_ankra_tools/bin:$VP_BIN_DIR:$_ankra_tools/sysroot/bin:$PATH"

  if [ -d "$_ankra_tools/sysroot/lib/pkgconfig" ]; then
    export PKG_CONFIG_PATH="$_ankra_tools/sysroot/lib/pkgconfig${PKG_CONFIG_PATH:+:$PKG_CONFIG_PATH}"
    export LD_LIBRARY_PATH="$_ankra_tools/sysroot/lib${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
  fi
  if [ -x "$_ankra_tools/bin/cc" ] && ! command -v /usr/bin/cc >/dev/null 2>&1; then
    export CC="$_ankra_tools/bin/cc"
  fi
fi

# Runs Playwright browser install only when no cached/prebaked browser binary is present.
# In Ankra non-root read-only pods, --with-deps must never invoke apt-get.
ensure_playwright_chromium() {
  local cli_path="${1:?playwright cli.js path}"
  local browser_root="${PLAYWRIGHT_BROWSERS_PATH:-$HOME/.cache/ms-playwright}"

  if compgen -G "$browser_root/chromium*" >/dev/null 2>&1 ||
    compgen -G "$browser_root/chromium_headless_shell*" >/dev/null 2>&1; then
    return 0
  fi

  if [ "$(id -u)" -eq 0 ]; then
    node "$cli_path" install --with-deps --only-shell chromium
  else
    node "$cli_path" install --only-shell chromium
  fi
}

# Ensures `jq` is available on PATH (downloads static Linux binary into cached tools dir if absent).
ensure_jq() {
  if command -v jq >/dev/null 2>&1; then
    return 0
  fi
  [ "$(uname -s)" = "Linux" ] || return 0

  local bin_dir jq_bin arch jq_arch
  bin_dir="$REPO_ROOT/.ankra-run/tools/bin"
  jq_bin="$bin_dir/jq"
  mkdir -p "$bin_dir"
  export PATH="$bin_dir:$PATH"

  if [ ! -x "$jq_bin" ]; then
    arch="$(uname -m)"
    case "$arch" in
      x86_64|amd64) jq_arch="amd64" ;;
      aarch64|arm64) jq_arch="arm64" ;;
      *)
        echo "Unsupported Linux architecture for jq bootstrap: $arch" >&2
        exit 1
        ;;
    esac
    curl -fsSL "https://github.com/jqlang/jq/releases/download/jq-1.7.1/jq-linux-${jq_arch}" \
      -o "$jq_bin.tmp"
    chmod +x "$jq_bin.tmp"
    mv -f "$jq_bin.tmp" "$jq_bin"
  fi
  jq --version
}

# Ankra runs steps as uid 65532 with no /etc/passwd entry, and Node's os.userInfo() / getpwuid need one.
ensure_passwd_entry() {
  [ "$(uname -s)" = "Linux" ] || return 0

  local uid gid arch deb_arch nss_dir so found passwd_file group_file tmp_base
  uid="$(id -u)"
  if getent passwd "$uid" >/dev/null 2>&1; then
    return 0
  fi
  gid="$(id -g)"

  arch="$(uname -m)"
  case "$arch" in
    x86_64|amd64) deb_arch="amd64" ;;
    aarch64|arm64) deb_arch="arm64" ;;
    *)
      echo "Unsupported Linux architecture for libnss_wrapper bootstrap: $arch" >&2
      exit 1
      ;;
  esac

  tmp_base="${TMPDIR:-/tmp}"
  nss_dir="$REPO_ROOT/.ankra-run/tools/nss-wrapper"
  so="$nss_dir/libnss_wrapper.so"

  if [ ! -f "$so" ]; then
    rm -rf "$tmp_base/nss-extract" "$tmp_base/libnss-wrapper.deb"
    mkdir -p "$tmp_base/nss-extract"
    curl -fsSL "https://deb.debian.org/debian/pool/main/n/nss-wrapper/libnss-wrapper_1.1.12-1_${deb_arch}.deb" \
      -o "$tmp_base/libnss-wrapper.deb"
    dpkg-deb -x "$tmp_base/libnss-wrapper.deb" "$tmp_base/nss-extract"
    found="$(find "$tmp_base/nss-extract" -name 'libnss_wrapper.so*' 2>/dev/null | head -n 1 || true)"
    if [ -z "$found" ]; then
      echo "Failed to locate libnss_wrapper.so in extracted package for arch $deb_arch" >&2
      exit 1
    fi
    mkdir -p "$nss_dir"
    cp -L "$found" "$so.tmp.$$"
    mv -f "$so.tmp.$$" "$so"
    rm -rf "$tmp_base/nss-extract" "$tmp_base/libnss-wrapper.deb"
  fi

  passwd_file="$tmp_base/nss-passwd"
  group_file="$tmp_base/nss-group"
  printf 'ci:x:%s:%s:ci:%s:/bin/sh\n' "$uid" "$gid" "${HOME:-/tmp}" >"$passwd_file"
  printf 'ci:x:%s:\n' "$gid" >"$group_file"

  export LD_PRELOAD="$so${LD_PRELOAD:+:$LD_PRELOAD}"
  export NSS_WRAPPER_PASSWD="$passwd_file"
  export NSS_WRAPPER_GROUP="$group_file"

  if ! getent passwd "$uid" >/dev/null 2>&1 || ! node -e 'require("node:os").userInfo()' >/dev/null 2>&1; then
    echo "libnss_wrapper self-check failed for uid $uid ($so)" >&2
    exit 1
  fi
}
