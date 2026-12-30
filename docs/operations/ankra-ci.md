# Ankra CI (`entire-agents-ci`)

Pull request checks, `main` pushes, and the daily upstream sync run natively through Ankra Pipelines (`.ankra/pipeline.yaml`, pipeline `kilne-ci`) on the `entire-agents-ci` cluster, executing the step scripts under `ci/steps/`.

## Stages

| Stage           | Triggers                                                                    | What it runs                                                                                                                                                                                       |
| --------------- | --------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `checkout`      | All                                                                         | Shallow repository checkout into `/workspace`.                                                                                                                                                     |
| `install`       | `push`, `pull_request`, `manual`                                            | `ci/steps/install.sh`: caches pnpm metadata and the Electron archive across runs. The package store, toolchain and Vite cache stay in the run workspace.                                           |
| `lint`          | `push`, `pull_request`, `manual`                                            | `ci/steps/lint.sh`: `pr-assets` guard, `knip:check`, GraphQL `generate --check`, `vp check`.                                                                                                       |
| `typecheck`     | `push`, `pull_request` (non-doc paths), `manual`                            | `ci/steps/typecheck.sh`: `vpr typecheck`.                                                                                                                                                          |
| `build`         | `push`, `pull_request` (`affected` desktop/server/web), `manual`            | `ci/steps/build.sh --skip-typecheck`: `build:desktop`, `verify-preload-bundle.mjs`, `xvfb-run` desktop launch smoke, `verify-built-boot.ts`.                                                       |
| `test`          | `push`, `pull_request` (non-doc paths), `manual`                            | `ci/steps/test.sh`: workflow script tests and workspace package suites outside web/server.                                                                                                         |
| `test-web`      | `push`, `pull_request` (`affected` `@t3tools/web`), `manual`                | `ci/steps/test-web.sh` (`1/2`, `2/2`): `@t3tools/web` unit and Playwright browser tests.                                                                                                           |
| `test-server`   | `push`, `pull_request` (`affected` `t3`), `manual`                          | `ci/steps/test-server.sh` (`1/4`–`4/4`): sharded server suite + transfer budget report.                                                                                                            |
| `rust`          | `push`, `pull_request` (`native/*-snap-shot`, `resource-monitor`), `manual` | `ci/steps/rust.sh` in `rust:1-bookworm`: `cargo fmt --check` and `cargo test --locked`.                                                                                                            |
| `release-smoke` | `push`, `pull_request` (`scripts/**`, manifests, CI), `manual`              | `ci/steps/release-smoke.sh`: `node scripts/release-smoke.ts`.                                                                                                                                      |
| `sync-upstream` | `schedule` (`0 6 * * *`)                                                    | `ci/steps/sync-upstream.sh`: fetches `pingdotgg/t3code` `main`; opens/updates `chore/sync-upstream` PR when clean or updates a deduplicated `[upstream-sync]` tracking issue when conflicts exist. |

## Non-root / read-only runtime notes

Ankra `kind: run` steps execute as non-root `uid 65532` on a read-only root filesystem with only `/workspace`, `/tmp`, and `/dev/shm` writable (`checkout` trusts `/workspace` only for itself). `ci/steps/env.sh` redirects `HOME`, `TMPDIR`, per-step `GIT_CONFIG_GLOBAL` (`safe.directory = /workspace`), `PNPM_STORE_DIR`, `ELECTRON_CACHE`, `electron_config_cache`, and Vite+ state under gitignored `/workspace/.ankra-run` so no stage writes to `/`, `/root`, or `/usr`.

`ci/Dockerfile` provides an optional prebaked image (`mcr.microsoft.com/playwright:v1.64.1-noble` + `libsecret-1-dev`, `pkg-config`, `build-essential`, `python3`, `jq`, `xvfb`, `vite-plus`) if you later publish a dedicated CI image to the Harbor registry; until then, `install.sh` bootstraps missing user-space helpers into the run’s `/workspace/.ankra-run/tools` directory.

## GitHub Actions status

All GitHub Actions workflows (`.github/workflows/`) and composite actions (`.github/actions/`) have been removed on this fork so CI runs exclusively on Ankra Pipelines (`.ankra/pipeline.yaml`). During scheduled upstream merges, `ci/steps/sync-upstream.mjs` strips any `.github/workflows` and `.github/actions` paths before creating the sync commit so GitHub Actions are not re-introduced.

## Setup prerequisites (manual / one-time on `main`)

1. **Authorize the Ankra GitHub App** on `5dlabs/kilne.ai` so Ankra receives push/PR events and publishes checks.
2. **Approve protected sections on `main`**: `cache`, `resources`, `timeout`, and `secrets` take effect on default-branch runs once an admin approves the merged definition (`ankra pipeline definitions approve <definition-id>`).
3. **Provision the upstream sync token** for the daily `0 6 * * *` cron (`sync-upstream` mounts secret `upstream_sync_token` from org variable `UPSTREAM_SYNC_GITHUB_TOKEN`, requiring `Contents: write` + `Pull requests: write` + optional `Issues: write`):
   ```bash
   ankra org variables set UPSTREAM_SYNC_GITHUB_TOKEN - --secret
   ```
4. **Ensure the Ankra schedule exists** on repository `dc98f8cd-8c32-4bb2-bb7e-9b4db1fa91a5`:
   ```bash
   ankra pipeline schedules create --cron "0 6 * * *" --timezone UTC --repository dc98f8cd-8c32-4bb2-bb7e-9b4db1fa91a5
   ```
