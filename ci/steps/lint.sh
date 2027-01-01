#!/usr/bin/env bash
# Repository lint, unused exports/files, generated schema, and formatting checks.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/env.sh"

files="$(git ls-files .github/pr-assets)"
if test -n "$files"; then
  printf 'PR evidence must be uploaded to the review, not committed:\n%s\n' "$files" >&2
  exit 1
fi

vp run --filter @t3tools/desktop ensure:electron
vp run knip:check
vp run --filter @t3tools/source-control-github generate --check
vp run --filter t3 generate --check
vp run --filter @t3tools/issue-tracker-linear generate --check
vp run i18n:check
vpr check
