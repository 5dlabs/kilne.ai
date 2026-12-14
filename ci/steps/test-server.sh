#!/usr/bin/env bash
# Sharded server tests + thread transfer budget report. $1 is `index/total`; $2 is artifacts dir.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/env.sh"

# Tests need TMPDIR outside /workspace so git tests checking non-repo directories do not walk up into /workspace/.git.
if [ -n "${ANKRA_RUN_ID:-}" ] || [ "$REPO_ROOT" = "/workspace" ]; then
  _ankra_test_tmp="/tmp/ankra-test-$$"
  mkdir -p "$_ankra_test_tmp"
  export TMPDIR="$_ankra_test_tmp"
  trap 'rm -rf "$_ankra_test_tmp"' EXIT
fi

shard="${1:?shard as index/total}"
artifacts="${2:-${ANKRA_ARTIFACTS_DIR:-artifacts/transfer}}"
mkdir -p "$artifacts"

ensure_playwright_chromium apps/server/node_modules/playwright-core/cli.js

export T3CODE_TRANSFER_BUDGET_REPORT_PATH="$artifacts/t3code-transfer-budget.md"
export T3CODE_TRANSFER_BUDGET_RESULT_PATH="$artifacts/thread-transfer-result.json"
export T3CODE_TRANSFER_BUDGET_SCENARIOS_PATH="$artifacts/thread-transfer-scenarios.json"
node scripts/test-cached.ts --shard "$shard" \
  --uncached apps/server/integration/transferBudgetV2.integration.test.ts \
  --verify-hits 1 apps/server
