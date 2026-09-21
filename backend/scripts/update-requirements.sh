#!/usr/bin/env sh
set -eu

script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
backend_dir=$(dirname "$script_dir")
upgrade_arg=""
lock_image=$(awk 'toupper($1) == "FROM" { print $2; exit }' "$backend_dir/Dockerfile")

if [ -z "$lock_image" ]; then
  echo "Unable to resolve the Python image from backend/Dockerfile" >&2
  exit 1
fi

if [ "${1:-}" = "--upgrade" ]; then
  upgrade_arg="--upgrade"
  shift
fi

if [ "$#" -ne 0 ]; then
  echo "Usage: $0 [--upgrade]" >&2
  exit 2
fi

docker run --rm \
  --user "$(id -u):$(id -g)" \
  --env CUSTOM_COMPILE_COMMAND="./scripts/update-requirements.sh" \
  --env HOME=/tmp \
  --env PIP_CACHE_DIR=/tmp/pip-cache \
  --env PIP_DISABLE_PIP_VERSION_CHECK=1 \
  --env PLOT_PIP_COMPILE_UPGRADE="$upgrade_arg" \
  --volume "$backend_dir:/app" \
  --workdir /app \
  "$lock_image" \
  sh -c '
    set -eu
    python -m venv /tmp/lock-tools
    /tmp/lock-tools/bin/pip install --quiet pip-tools==7.5.3
    /tmp/lock-tools/bin/pip-compile \
      $PLOT_PIP_COMPILE_UPGRADE \
      --quiet \
      --generate-hashes \
      --strip-extras \
      --output-file requirements.txt \
      requirements.in
    /tmp/lock-tools/bin/pip-compile \
      $PLOT_PIP_COMPILE_UPGRADE \
      --quiet \
      --generate-hashes \
      --strip-extras \
      --output-file requirements-license-tools.txt \
      requirements-license-tools.in
    /tmp/lock-tools/bin/pip-compile \
      $PLOT_PIP_COMPILE_UPGRADE \
      --quiet \
      --generate-hashes \
      --strip-extras \
      --output-file requirements-test.txt \
      requirements-test.in

    python -m venv /tmp/runtime
    /tmp/runtime/bin/pip install --quiet --require-hashes -r requirements.txt
    python -m venv /tmp/license-tools
    /tmp/license-tools/bin/pip install --quiet --require-hashes -r requirements-license-tools.txt
    /tmp/license-tools/bin/python scripts/generate-third-party-notices.py --python /tmp/runtime/bin/python
  '
