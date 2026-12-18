#!/usr/bin/env bash
# Sharded @t3tools/web unit and Playwright browser test suite. $1 is the shard as `index/total`.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/env.sh"

shard_arg="${1:?shard as index/total or comma-separated list}"

ensure_playwright_chromium apps/web/node_modules/playwright/cli.js

IFS=',' read -ra shards <<< "$shard_arg"
if [ "${#shards[@]}" -eq 1 ]; then
  vp run --filter @t3tools/web test --shard "${shards[0]}" --maxWorkers=2
else
  pids=()
  for shard in "${shards[@]}"; do
    vp run --filter @t3tools/web test --shard "$shard" --maxWorkers=2 &
    pids+=("$!")
  done
  rc=0
  for pid in "${pids[@]}"; do
    wait "$pid" || rc=1
  done
  exit "$rc"
fi
