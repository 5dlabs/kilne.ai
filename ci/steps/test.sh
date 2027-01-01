#!/usr/bin/env bash
# Workflow script tests and every workspace package suite except web and server.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/env.sh"

# Tests need TMPDIR outside /workspace so isolation probes and asar globs do not see /workspace/node_modules or dot-dirs.
if [ -n "${ANKRA_RUN_ID:-}" ] || [ "$REPO_ROOT" = "/workspace" ]; then
  _ankra_test_tmp="/tmp/ankra-test-$$"
  mkdir -p "$_ankra_test_tmp"
  export TMPDIR="$_ankra_test_tmp"
  trap 'rm -rf "$_ankra_test_tmp"' EXIT

  # The compiler sysroot can expose only a target-prefixed GNU readelf.
  if ! command -v readelf >/dev/null 2>&1; then
    for tool in "$_ankra_tools"/sysroot/bin/*-conda-linux-gnu-readelf; do
      [ -x "$tool" ] || continue
      "$tool" --wide --version-info /bin/bash >/dev/null || continue
      tool_bin="$(mktemp -d "$TMPDIR/binutils.XXXXXX")"
      ln -s "$tool" "$tool_bin/readelf"
      export PATH="$tool_bin:$PATH"
      break
    done
  fi
  readelf --wide --version-info /bin/bash >/dev/null
fi

ensure_jq
ensure_passwd_entry
vp run --filter @t3tools/desktop ensure:electron
python3 -B .github/scripts/stage-preview-bundle.test.py
node --test .github/scripts/asc-next-build-number.test.mjs \
  .github/scripts/check-nightly-release.test.cjs \
  .github/scripts/thread-transfer-report.test.cjs

# The trace writer can crash on surrogate pairs in test output.
# This step is CPU-bound; higher parallelism starved native-compile beforeAll hooks.
vp run --parallel --concurrency-limit 2 \
  --filter '!t3' --filter '!@t3tools/monorepo' --filter '!@t3tools/web' test 2>&1 | python3 -u -c '
import sys
for line in sys.stdin:
    sys.stdout.write(line.encode("ascii", "backslashreplace").decode("ascii"))
'
