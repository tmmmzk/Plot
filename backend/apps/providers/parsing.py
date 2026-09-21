from __future__ import annotations

import re
import unicodedata
from datetime import datetime, timezone
from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    from .models import ProviderConfig


def search_page_info(provider, page, size, *, total=None, total_pages=None, media_type=None):
    def number(value):
        try:
            return max(0, int(value)) if value is not None else None
        except (ValueError, TypeError):
            return None
    total = number(total)
    total_pages = number(total_pages)
    if total_pages is None and total is not None:
        total_pages = (total + size - 1) // size
    return {"provider_key": provider.provider_key, "provider_name": provider.display_name,
            "media_type": media_type, "page": page, "page_size": size,
            "total_results": total, "total_pages": total_pages}


def max_results(provider: ProviderConfig) -> int:
    value = provider.settings.get("max_results", 20)
    try:
        return max(1, min(int(value), 20))
    except (TypeError, ValueError):
        return 20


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
