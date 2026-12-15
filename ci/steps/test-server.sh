#!/usr/bin/env bash
# Sharded server tests + thread transfer budget report. $1 is `index/total`; $2 is artifacts dir.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/env.sh"

shard_arg="${1:?shard as index/total or comma-separated list}"
artifacts="${2:-${ANKRA_ARTIFACTS_DIR:-artifacts/transfer}}"
mkdir -p "$artifacts"

ensure_playwright_chromium apps/server/node_modules/playwright-core/cli.js

run_shard() {
  local shard="$1"
  local shard_artifacts="$2"
  mkdir -p "$shard_artifacts"
  T3CODE_TRANSFER_BUDGET_REPORT_PATH="$shard_artifacts/t3code-transfer-budget.md" \
  T3CODE_TRANSFER_BUDGET_RESULT_PATH="$shard_artifacts/thread-transfer-result.json" \
  T3CODE_TRANSFER_BUDGET_SCENARIOS_PATH="$shard_artifacts/thread-transfer-scenarios.json" \
    node scripts/test-cached.ts --shard "$shard" \
      --uncached apps/server/integration/transferBudgetV2.integration.test.ts \
      --verify-hits 1 apps/server
}

IFS=',' read -ra shards <<< "$shard_arg"
if [ "${#shards[@]}" -eq 1 ]; then
  run_shard "${shards[0]}" "$artifacts"
else
  pids=()
  for shard in "${shards[@]}"; do
    shard_id="${shard//\//-}"
    run_shard "$shard" "$artifacts/shard-$shard_id" &
    pids+=("$!")
  done
  rc=0
  for pid in "${pids[@]}"; do
    wait "$pid" || rc=1
  done
  exit "$rc"
fi
