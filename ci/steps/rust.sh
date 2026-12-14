#!/usr/bin/env bash
# Formatting check and unit tests for Linux/desktop native Rust crates.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/env.sh"

ensure_rust_dbus_daemon() {
  local tools_dir dbus_sysroot bin_dir arch mm_arch deb_arch mm_bin real_dbus nss_dir nss_so uid gid passwd_file group_file
  [ "$(uname -s)" = "Linux" ] || return 0

  # Keep rust's user-space tools isolated from install's .ankra-run/tools since both run in parallel.
  if [ -n "${ANKRA_RUN_ID:-}" ] || [ "$REPO_ROOT" = "/workspace" ]; then
    tools_dir="$REPO_ROOT/.ankra-run/cargo/tools"
  else
    tools_dir="$(dirname "${CARGO_HOME:-$HOME/.cargo}")/tools"
  fi
  dbus_sysroot="$tools_dir/dbus-sysroot"
  bin_dir="$tools_dir/bin"
  export CONDA_PKGS_DIRS="$tools_dir/mamba-pkgs"

  if [ -d "$dbus_sysroot/bin" ]; then
    export PATH="$dbus_sysroot/bin:$PATH"
  fi

  arch="$(uname -m)"
  case "$arch" in
    x86_64|amd64)
      mm_arch="linux-64"
      deb_arch="amd64"
      ;;
    aarch64|arm64)
      mm_arch="linux-aarch64"
      deb_arch="arm64"
      ;;
    *)
      echo "Unsupported Linux architecture for dbus bootstrap: $arch" >&2
      exit 1
      ;;
  esac

  if ! command -v dbus-daemon >/dev/null 2>&1; then
    mkdir -p "$bin_dir" "$CONDA_PKGS_DIRS"
    mm_bin="$bin_dir/micromamba"
    if [ ! -x "$mm_bin" ]; then
      # Download raw micromamba binary directly without requiring bzip2 in rust:1-bookworm.
      curl -fsSL "https://github.com/mamba-org/micromamba-releases/releases/latest/download/micromamba-${mm_arch}" \
        -o "$mm_bin.tmp"
      chmod +x "$mm_bin.tmp"
      mv -f "$mm_bin.tmp" "$mm_bin"
    fi

    rm -rf "$dbus_sysroot"
    "$mm_bin" create -y -r "$tools_dir/mamba-root" -p "$dbus_sysroot" \
      -c conda-forge --override-channels \
      dbus
    export PATH="$dbus_sysroot/bin:$PATH"
  fi

  # Non-root Ankra pods run as uid 65532 which has no /etc/passwd entry in rust:1-bookworm.
  # Wrap dbus-daemon with libnss_wrapper so getpwuid(65532) succeeds during zbus transport tests.
  uid="$(id -u)"
  gid="$(id -g)"
  if ! getent passwd "$uid" >/dev/null 2>&1; then
    mkdir -p "$bin_dir"
    real_dbus="$(command -v dbus-daemon)"
    nss_dir="$tools_dir/nss-wrapper"
    nss_so="$(find "$nss_dir" -name 'libnss_wrapper.so*' 2>/dev/null | head -n 1 || true)"

    if [ -z "$nss_so" ]; then
      mkdir -p "$nss_dir"
      if command -v dpkg-deb >/dev/null 2>&1 &&
        curl -fsSL "https://deb.debian.org/debian/pool/main/n/nss-wrapper/libnss-wrapper_1.1.12-1_${deb_arch}.deb" \
          -o "$nss_dir/libnss-wrapper.deb"; then
        dpkg-deb -x "$nss_dir/libnss-wrapper.deb" "$nss_dir"
        rm -f "$nss_dir/libnss-wrapper.deb"
      elif [ -x "$bin_dir/micromamba" ]; then
        "$bin_dir/micromamba" install -y -r "$tools_dir/mamba-root" -p "$dbus_sysroot" \
          -c conda-forge --override-channels \
          nss_wrapper
      fi
      nss_so="$(find "$nss_dir" "$dbus_sysroot" -name 'libnss_wrapper.so*' 2>/dev/null | head -n 1 || true)"
    fi

    if [ -z "$nss_so" ]; then
      echo "Failed to locate libnss_wrapper.so for uid $uid dbus-daemon wrapper" >&2
      exit 1
    fi

    passwd_file="$nss_dir/passwd"
    group_file="$nss_dir/group"
    printf 'ci:x:%s:%s:ci:%s:/bin/sh\n' "$uid" "$gid" "${HOME:-/tmp}" >"$passwd_file"
    printf 'ci:x:%s:\n' "$gid" >"$group_file"

    cat >"$bin_dir/dbus-daemon" <<EOF
#!/usr/bin/env sh
exec env LD_PRELOAD="$nss_so\${LD_PRELOAD:+:\$LD_PRELOAD}" NSS_WRAPPER_PASSWD="$passwd_file" NSS_WRAPPER_GROUP="$group_file" "$real_dbus" "\$@"
EOF
    chmod +x "$bin_dir/dbus-daemon"
    export PATH="$bin_dir:$PATH"
  fi

  dbus-daemon --version
}

if [ -n "${CARGO_HOME:-}" ]; then
  mkdir -p "$CARGO_HOME"
fi
if [ -n "${RUSTUP_HOME:-}" ]; then
  mkdir -p "$RUSTUP_HOME"
fi

if ! cargo fmt --version >/dev/null 2>&1; then
  rustup toolchain install stable --profile minimal --component rustfmt --no-self-update
  rustup default stable
fi

ensure_rust_dbus_daemon

for crate in resource-monitor kde-snap-shot hyprland-snap-shot; do
  cargo fmt --manifest-path "native/$crate/Cargo.toml" -- --check
done
for crate in resource-monitor kde-snap-shot hyprland-snap-shot; do
  cargo test --locked --manifest-path "native/$crate/Cargo.toml"
done
