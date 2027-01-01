#!/usr/bin/env bash
# Typecheck, desktop build, preload verification, desktop launch smoke, and web boot check.
# $1 is where the desktop launch check writes its artifacts.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/env.sh"

skip_typecheck=0
if [ "${1:-}" = "--skip-typecheck" ]; then
  skip_typecheck=1
  shift
fi

artifacts="${1:-${ANKRA_ARTIFACTS_DIR:-artifacts/build}}"
mkdir -p "$artifacts"

vp run --filter @t3tools/desktop ensure:electron
if [ "$skip_typecheck" -eq 0 ]; then
  vp run --filter @t3tools/marketing typecheck
  effect-tsgo vp check --no-fmt --no-lint
fi
vp run build:desktop
node apps/desktop/scripts/verify-preload-bundle.mjs

electron=$(node -p "require('./apps/desktop/node_modules/electron')")
xvfb-run -a node scripts/smoke-desktop-app.ts --executable "$electron" --app apps/desktop \
  --artifacts-dir "$artifacts/desktop-launch-check"

ensure_playwright_chromium apps/web/node_modules/playwright/cli.js
node apps/web/scripts/verify-built-boot.ts
