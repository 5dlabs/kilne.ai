#!/usr/bin/env bash
# Sharded server tests + thread transfer budget report. $1 is `index/total`; $2 is artifacts dir.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/env.sh"

# Keep TMPDIR on the 25Gi /workspace volume (small /tmp tmpfs runs out of disk during server tests),
# and cap git discovery at $REPO_ROOT so non-repo temp directories do not walk up into /workspace/.git.
if [ -n "${ANKRA_RUN_ID:-}" ] || [ "$REPO_ROOT" = "/workspace" ]; then
  export GIT_CEILING_DIRECTORIES="${REPO_ROOT}${GIT_CEILING_DIRECTORIES:+:$GIT_CEILING_DIRECTORIES}"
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
