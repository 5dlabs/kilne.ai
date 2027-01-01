#!/usr/bin/env bash
# Shared CI setup: pins Vite+, ensures OS native helpers for Linux build/tests, installs workspace
# packages, repairs the Electron runtime, and warms apps/web's Vite dependency cache.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/env.sh"

read_vite_plus_version() {
  local version
  version="$(sed -nE 's/^  vite-plus: ([0-9][^ ]*)$/\1/p' "$REPO_ROOT/pnpm-workspace.yaml")"
  printf '%s\n' "${version:?missing vite-plus version in pnpm-workspace.yaml}"
}

ensure_vite_plus() {
  local want_version prefix bin
  want_version="$(read_vite_plus_version)"

  if [ -n "${ANKRA_RUN_ID:-}" ] || [ "$REPO_ROOT" = "/workspace" ]; then
    prefix="$REPO_ROOT/.ankra-run/tools/vp"
    bin="$prefix/node_modules/.bin/vp"
    if [ ! -x "$bin" ] || [ "$(cat "$prefix/.vp-version" 2>/dev/null || true)" != "$want_version" ]; then
      mkdir -p "$prefix"
      npm install --prefix "$prefix" --no-save --no-audit --no-fund "vite-plus@${want_version}"
      printf '%s\n' "$want_version" >"$prefix/.vp-version"
    fi
    return 0
  fi

  command -v vp >/dev/null 2>&1 || {
    echo "vite-plus (vp) is required on PATH" >&2
    exit 1
  }
}

read_pnpm_version() {
  local version
  version="$(node -p 'const m = String(require(process.argv[1]).packageManager || "").match(/^pnpm@(.+)$/); if (!m) process.exit(1); m[1]' "$REPO_ROOT/package.json")"
  printf '%s\n' "${version:?missing pnpm version in package.json packageManager}"
}

ensure_pnpm() {
  local want_pnpm prefix bin
  want_pnpm="$(read_pnpm_version)"

  if [ -n "${ANKRA_RUN_ID:-}" ] || [ "$REPO_ROOT" = "/workspace" ]; then
    prefix="$REPO_ROOT/.ankra-run/tools/pnpm"
    bin="$prefix/node_modules/.bin/pnpm"
    if [ ! -x "$bin" ] || [ "$(cat "$prefix/.pnpm-version" 2>/dev/null || true)" != "$want_pnpm" ]; then
      mkdir -p "$prefix"
      npm install --prefix "$prefix" --no-save --no-audit --no-fund "pnpm@${want_pnpm}"
      printf '%s\n' "$want_pnpm" >"$prefix/.pnpm-version"
    fi
    mkdir -p "$REPO_ROOT/.ankra-run/tools/bin"
    ln -sf "$bin" "$REPO_ROOT/.ankra-run/tools/bin/pnpm"
  else
    command -v pnpm >/dev/null 2>&1 || {
      echo "pnpm is required on PATH" >&2
      exit 1
    }
  fi

  pnpm --version
}

ensure_linux_build_toolchain() {
  local tools_dir sysroot bin_dir arch mm_arch mm_bin compiler cxx_compiler
  [ "$(uname -s)" = "Linux" ] || return 0

  # Fast path when tools are prebaked in the container (custom CI image or VM runner).
  if command -v python3 >/dev/null 2>&1 &&
    command -v "${CC:-cc}" >/dev/null 2>&1 &&
    command -v "${CXX:-c++}" >/dev/null 2>&1 &&
    command -v pkg-config >/dev/null 2>&1 &&
    command -v jq >/dev/null 2>&1 &&
    pkg-config --cflags --libs libsecret-1 >/dev/null 2>&1; then
    return 0
  fi

  # In Ankra non-root read-only pods, bootstrap missing Python/C toolchain into cached .ankra-run/tools.
  tools_dir="$REPO_ROOT/.ankra-run/tools"
  sysroot="$tools_dir/sysroot"
  bin_dir="$tools_dir/bin"
  mkdir -p "$bin_dir"

  if [ ! -x "$sysroot/bin/python3" ] ||
    [ ! -x "$sysroot/bin/jq" ] ||
    [ -z "$(find "$sysroot/bin" -maxdepth 1 \( -name '*-conda-linux-gnu-c++' -o -name 'c++' -o -name 'g++' \) 2>/dev/null | head -n 1)" ] ||
    [ ! -f "$sysroot/lib/glib-2.0/include/glibconfig.h" ] ||
    ! PKG_CONFIG_PATH="$sysroot/lib/pkgconfig${PKG_CONFIG_PATH:+:$PKG_CONFIG_PATH}" pkg-config --cflags --libs libsecret-1 >/dev/null 2>&1; then
    arch="$(uname -m)"
    case "$arch" in
      x86_64|amd64) mm_arch="linux-64" ;;
      aarch64|arm64) mm_arch="linux-aarch64" ;;
      *)
        echo "Unsupported Linux architecture for toolchain bootstrap: $arch" >&2
        exit 1
        ;;
    esac

    mm_bin="$bin_dir/micromamba"
    if [ ! -x "$mm_bin" ]; then
      # Download raw micromamba binary directly; mcr.microsoft.com/playwright:*-noble omits bzip2.
      curl -fsSL "https://github.com/mamba-org/micromamba-releases/releases/latest/download/micromamba-${mm_arch}" \
        -o "$mm_bin.tmp"
      chmod +x "$mm_bin.tmp"
      mv -f "$mm_bin.tmp" "$mm_bin"
    fi

    rm -rf "$sysroot"
    "$mm_bin" create -y -r "$tools_dir/mamba-root" -p "$sysroot" \
      -c conda-forge --override-channels \
      python=3.12 c-compiler cxx-compiler pkg-config libsecret glib zlib jq
  fi

  compiler="$(find "$sysroot/bin" -maxdepth 1 \( -name '*-conda-linux-gnu-cc' -o -name 'cc' -o -name 'gcc' \) | head -n 1)"
  if [ -z "$compiler" ]; then
    echo "Failed to locate C compiler in $sysroot/bin" >&2
    exit 1
  fi

  cxx_compiler="$(find "$sysroot/bin" -maxdepth 1 \( -name '*-conda-linux-gnu-c++' -o -name 'c++' -o -name 'g++' \) | head -n 1)"
  if [ -z "$cxx_compiler" ]; then
    echo "Failed to locate C++ compiler in $sysroot/bin" >&2
    exit 1
  fi

  # Embed rpath so compiled Linux helpers find sysroot libsecret/libstdc++ even when spawned with a minimal env.
  cat >"$bin_dir/cc" <<EOF
#!/usr/bin/env sh
exec "$compiler" -Wl,-rpath,"$sysroot/lib" "\$@"
EOF
  chmod +x "$bin_dir/cc"

  cat >"$bin_dir/c++" <<EOF
#!/usr/bin/env sh
exec "$cxx_compiler" -Wl,-rpath,"$sysroot/lib" "\$@"
EOF
  chmod +x "$bin_dir/c++"

  export PKG_CONFIG_PATH="$sysroot/lib/pkgconfig${PKG_CONFIG_PATH:+:$PKG_CONFIG_PATH}"
  export LD_LIBRARY_PATH="$sysroot/lib${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
  export CC="$bin_dir/cc"
  export CXX="$bin_dir/c++"

  ensure_jq
  python3 --version
  "$CC" --version
  "$CXX" --version
  pkg-config --cflags --libs libsecret-1
}

ensure_ci_command_shims() {
  local tools_dir lib_dir bin_dir real_git real_ssh_keygen shim_so smoke_key
  if [ -z "${ANKRA_RUN_ID:-}" ] && [ "$REPO_ROOT" != "/workspace" ]; then
    return 0
  fi

  tools_dir="$REPO_ROOT/.ankra-run/tools"
  lib_dir="$tools_dir/lib"
  bin_dir="$tools_dir/bin"
  mkdir -p "$lib_dir" "$bin_dir"

  # Prevent git invoked inside TMPDIR (/workspace/.ankra-run/tmp/...) from walking up into /workspace/.git,
  # even when vp run strips GIT_CEILING_DIRECTORIES from the task environment.
  real_git="$(PATH="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin" command -v git 2>/dev/null || true)"
  if [ -n "$real_git" ]; then
    cat >"$bin_dir/git" <<EOF
#!/usr/bin/env sh
export GIT_CEILING_DIRECTORIES="$REPO_ROOT/.ankra-run/tmp\${GIT_CEILING_DIRECTORIES:+:\$GIT_CEILING_DIRECTORIES}"
exec "$real_git" "\$@"
EOF
    chmod +x "$bin_dir/git"
  fi

  # In rootless Linux pods whose UID has no /etc/passwd entry (e.g. uid 65532), OpenSSH ssh-keygen
  # aborts with "No user exists for uid ...". Shim getpwuid() for the current UID only.
  if [ "$(uname -s)" = "Linux" ] && ! id -un >/dev/null 2>&1; then
    real_ssh_keygen="$(PATH="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin" command -v ssh-keygen 2>/dev/null || true)"
    if [ -n "$real_ssh_keygen" ]; then
      shim_so="$lib_dir/libfakeuid.so"
      if [ ! -f "$shim_so" ]; then
        "${CC:-cc}" -shared -fPIC -O2 -x c - -ldl -o "$shim_so" <<'EOF'
#define _GNU_SOURCE
#include <dlfcn.h>
#include <pwd.h>
#include <stdlib.h>
#include <unistd.h>

struct passwd *getpwuid(uid_t uid) {
  static struct passwd *(*real_getpwuid)(uid_t) = NULL;
  if (!real_getpwuid) real_getpwuid = dlsym(RTLD_NEXT, "getpwuid");
  struct passwd *pw = real_getpwuid ? real_getpwuid(uid) : NULL;
  if (pw) return pw;
  if (uid != getuid() && uid != geteuid()) return NULL;
  static struct passwd fake;
  fake.pw_name = "ci";
  fake.pw_passwd = "x";
  fake.pw_uid = uid;
  fake.pw_gid = getgid();
  fake.pw_gecos = "CI User";
  fake.pw_dir = getenv("HOME") ? getenv("HOME") : "/tmp";
  fake.pw_shell = "/bin/sh";
  return &fake;
}
EOF
      fi
      cat >"$bin_dir/ssh-keygen" <<EOF
#!/usr/bin/env sh
LD_PRELOAD="$shim_so\${LD_PRELOAD:+:\$LD_PRELOAD}" exec "$real_ssh_keygen" "\$@"
EOF
      chmod +x "$bin_dir/ssh-keygen"

      smoke_key="$TMPDIR/.ssh-keygen-smoke-$$"
      rm -f "$smoke_key" "$smoke_key.pub"
      "$bin_dir/ssh-keygen" -q -t ed25519 -N "" -f "$smoke_key"
      rm -f "$smoke_key" "$smoke_key.pub"
    fi
  fi
}

ensure_vite_plus
ensure_pnpm
ensure_linux_build_toolchain
ensure_ci_command_shims

vp install --frozen-lockfile -- --yes
vp run --filter @t3tools/desktop ensure:electron
node apps/web/scripts/warm-dep-cache.ts
