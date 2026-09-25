from __future__ import annotations

import re
from datetime import date, datetime, time

from django.utils import timezone
from .models import MediaItem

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
