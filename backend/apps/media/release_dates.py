from __future__ import annotations

import re
from datetime import date, datetime, time
from typing import Any

from django.utils import timezone
from apps.providers.normalization import normalize_metadata
from .models import MediaItem

DATE_ONLY_HOUR = 9
EXACT_DATE = re.compile(r"^(\d{4})-(\d{2})-(\d{2})$")

def _normalized_metadata(media: MediaItem) -> dict[str, Any]:
    metadata = media.metadata if isinstance(media.metadata, dict) else {}
    raw = metadata.get("raw") if isinstance(metadata.get("raw"), dict) else {}
    normalized = metadata.get("normalized") if isinstance(metadata.get("normalized"), dict) else {}
    return normalize_metadata(media.primary_provider, media.media_type, raw, normalized)


def _exact_release_date(media: MediaItem) -> date | None:
    value = str(_normalized_metadata(media).get("release_date") or "").strip()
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
