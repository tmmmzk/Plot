#!/usr/bin/env sh
set -eu

if [ "${PLOT_WAIT_FOR_DB:-true}" = "true" ]; then
  python manage.py wait_for_db
fi

if [ "${PLOT_RUN_MIGRATIONS:-true}" = "true" ]; then
  python manage.py migrate --noinput
  # Summaries are derived data: a failed sync only warns and the next start retries.
  python manage.py sync_media_summary --if-outdated || echo "Media summary sync failed; retrying on next start" >&2
fi

if [ "${PLOT_COLLECTSTATIC:-true}" = "true" ]; then
  python manage.py collectstatic --noinput
fi

exec "$@"

