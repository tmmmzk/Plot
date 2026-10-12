from __future__ import annotations

import re
from datetime import date, datetime, time

from django.db.models import Q
from django.utils import timezone
from .models import MediaItem, ReleaseEvent

DATE_ONLY_HOUR = 9
EXACT_DATE = re.compile(r"^(\d{4})-(\d{2})-(\d{2})$")

def exact_date(value: str) -> date | None:
    """A release date given to the day; none for one given only to the month or the year, or for a day that does not
    exist."""
    value = value.strip()
    if not EXACT_DATE.fullmatch(value):
        return None
    try:
        return date.fromisoformat(value)
    except ValueError:
        return None


def _exact_release_date(media: MediaItem) -> date | None:
    return exact_date(media.release_date)


def _date_only_datetime(value: date) -> datetime:
    return timezone.make_aware(
        datetime.combine(value, time(hour=DATE_ONLY_HOUR)),
        timezone.get_default_timezone(),
    )


def date_only_fields(day: date) -> dict:
    """What a date-only event on `day` stores: its day, and 09:00 of it in the server's time zone to sort by."""
    return {"precision": ReleaseEvent.Precision.DATE, "airs_at": _date_only_datetime(day), "release_date": day}


def release_day(event: ReleaseEvent) -> date | None:
    """The day of a date-only event, or None for a timed one. Every screen, the .ics, and notifications
    take the day from here."""
    return event.release_date


def upcoming_release_q(now: datetime) -> Q:
    """Events still ahead: a date-only one for the whole of its day in the server's time zone, and a
    timed one until it airs."""
    today = timezone.localdate(now, timezone.get_default_timezone())
    return (
        Q(precision=ReleaseEvent.Precision.DATE, release_date__gte=today)
        | Q(precision=ReleaseEvent.Precision.DATETIME, airs_at__gte=now)
    )
