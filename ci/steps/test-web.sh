#!/usr/bin/env bash
# Sharded @t3tools/web unit and Playwright browser test suite. $1 is the shard as `index/total`.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/env.sh"

shard="${1:?shard as index/total}"

ensure_playwright_chromium apps/web/node_modules/playwright/cli.js
vp run --filter @t3tools/web test --shard "$shard" --maxWorkers=2
