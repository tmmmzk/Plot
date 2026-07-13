#!/usr/bin/env sh
set -eu

if [ "${PLOT_WAIT_FOR_DB:-true}" = "true" ]; then
  python manage.py wait_for_db
fi

if [ "${PLOT_RUN_MIGRATIONS:-true}" = "true" ]; then
  python manage.py migrate --noinput
fi

if [ "${PLOT_COLLECTSTATIC:-true}" = "true" ]; then
  python manage.py collectstatic --noinput
fi

exec "$@"

