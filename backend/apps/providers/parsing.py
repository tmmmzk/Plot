from __future__ import annotations

import re
import unicodedata
from datetime import datetime, timezone
from typing import Any


def normalize_search_query(query: str) -> str:
    """Return the canonical text used both for provider calls and cache identity."""
    return " ".join(unicodedata.normalize("NFKC", query).split())


def first_positive_int(value: Any, default: int) -> int:
    try:
        parsed = int(value)
    except (TypeError, ValueError):
        return default
    return parsed if parsed > 0 else default


def year_from_iso_date(value: str | None) -> int | None:
    if not value:
        return None
    try:
        return int(value[:4])
    except (TypeError, ValueError):
        return None


def year_from_compact_date(value: str | None) -> int | None:
    if not value or len(value) < 4:
        return None
    try:
        return int(value[:4])
    except ValueError:
        return None


def year_from_timestamp(value: int | None) -> int | None:
    if not value:
        return None
    return datetime.fromtimestamp(value, tz=timezone.utc).year


def strip_html(value: str) -> str:
    return re.sub(r"<[^>]*>", "", value)


def escape_apicalypse(value: str) -> str:
    return value.replace("\\", "\\\\").replace('"', '\\"')
