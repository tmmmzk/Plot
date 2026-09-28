#!/usr/bin/env bash
# Build the stack for this checkout, seed it, run the browser tests, and remove it again.
# Arguments go to `playwright test`, e.g. ./run.sh tests/record-save.spec.ts
set -euo pipefail

cd "$(dirname "$0")"
compose=(docker compose -f compose.yml)

cleanup() {
  status=$?
  mkdir -p artifacts
  "${compose[@]}" logs --no-color --timestamps > artifacts/stack.log 2>&1 || true
  if [[ "${PLOT_E2E_KEEP:-}" != "1" ]]; then
    "${compose[@]}" --profile runner down --volumes --remove-orphans > /dev/null 2>&1 || true
  fi
  exit "$status"
}
trap cleanup EXIT

# Every run starts from an empty database and Redis, even after a run kept with PLOT_E2E_KEEP=1.
"${compose[@]}" --profile runner down --volumes --remove-orphans > /dev/null 2>&1 || true
rm -rf artifacts
mkdir -p artifacts
# Images and test packages are ready before anything starts, since the app network has no way out.
"${compose[@]}" --profile runner build
"${compose[@]}" up --detach --wait frontend
"${compose[@]}" exec -T backend python manage.py seed_e2e
"${compose[@]}" --profile runner run --rm --user "$(id -u):$(id -g)" runner npx playwright test "$@"
