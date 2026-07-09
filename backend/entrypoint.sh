#!/usr/bin/env sh
set -eu

if [ "${TRACKIT_WAIT_FOR_DB:-true}" = "true" ]; then
  python manage.py wait_for_db
fi

if [ "${TRACKIT_RUN_MIGRATIONS:-true}" = "true" ]; then
  python manage.py migrate --noinput
fi

if [ "${TRACKIT_COLLECTSTATIC:-true}" = "true" ]; then
  python manage.py collectstatic --noinput
fi

exec "$@"

