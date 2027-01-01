#!/usr/bin/env bash
# Workspace-wide Effect TypeScript check (effect-tsgo tsrs --noEmit).
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/env.sh"

vp run --filter @t3tools/marketing typecheck
effect-tsgo vp check --no-fmt --no-lint
