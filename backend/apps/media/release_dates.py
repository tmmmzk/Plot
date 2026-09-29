from __future__ import annotations

import re
from datetime import date, datetime, time

from django.db.models import Q
from django.utils import timezone
from .models import MediaItem, ReleaseEvent

DATE_ONLY_HOUR = 9
EXACT_DATE = re.compile(r"^(\d{4})-(\d{2})-(\d{2})$")

def _exact_release_date(media: MediaItem) -> date | None:
    value = media.release_date.strip()
    if not EXACT_DATE.fullmatch(value):
        return None
    try:
        return date.fromisoformat(value)
    except ValueError:
        return None


def _date_only_datetime(value: date) -> datetime:
    return timezone.make_aware(
        datetime.combine(value, time(hour=DATE_ONLY_HOUR)),
        timezone.get_default_timezone(),
    )


def release_day(event: ReleaseEvent) -> date | None:
    """The day of a date-only event, or None for a timed one.

    Providers save a date-only event at 09:00 of its day in the server's time zone, so that zone is where
    its day is read back. Every screen, the .ics, and notifications take the day from here.
    """
    if event.precision != ReleaseEvent.Precision.DATE:
        return None
    return timezone.localtime(event.airs_at, timezone.get_default_timezone()).date()


def upcoming_release_q(now: datetime) -> Q:
    """Events still ahead: a date-only one for the whole of its day in the server's time zone, and a
    timed one until it airs."""
    zone = timezone.get_default_timezone()
    start_of_today = timezone.make_aware(datetime.combine(timezone.localdate(now, zone), time.min), zone)
    return (
        Q(precision=ReleaseEvent.Precision.DATE, airs_at__gte=start_of_today)
        | Q(precision=ReleaseEvent.Precision.DATETIME, airs_at__gte=now)
    )
