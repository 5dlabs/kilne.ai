#!/usr/bin/env bash
# Workflow script tests and every workspace package suite except web and server.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/env.sh"

ensure_jq
ensure_passwd_entry
vp run --filter @t3tools/desktop ensure:electron
python3 -B .github/scripts/stage-preview-bundle.test.py
node --test .github/scripts/asc-next-build-number.test.mjs \
  .github/scripts/check-nightly-release.test.cjs \
  .github/scripts/thread-transfer-report.test.cjs \
  .github/scripts/vercel-deployment-output.test.cjs \
  .github/scripts/workflow-credentials.test.cjs

# The trace writer can crash on surrogate pairs in test output.
# This step is CPU-bound; higher parallelism starved native-compile beforeAll hooks.
vp run --parallel --concurrency-limit 2 \
  --filter '!t3' --filter '!@t3tools/monorepo' --filter '!@t3tools/web' test 2>&1 | python3 -u -c '
import sys
for line in sys.stdin:
    sys.stdout.write(line.encode("ascii", "backslashreplace").decode("ascii"))
'
