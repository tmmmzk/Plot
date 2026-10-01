"""Original titles come only from fields that explicitly describe the original title."""

from typing import Any


def original_title_source(provider: str, media_type: str, raw: dict) -> tuple[str | None, bool]:
    """Return the title and whether the source supplied a valid value (including unknown)."""
    if provider == "anilist":
        titles = raw.get("title")
        if not isinstance(titles, dict) or "native" not in titles:
            return None, False
        value: Any = titles["native"]
    elif provider == "tmdb" and media_type in {"movie", "tv"}:
        key = "original_title" if media_type == "movie" else "original_name"
        if key not in raw:
            return None, False
        value = raw[key]
    else:
        return None, True
    if value is None:
        return None, True
    if not isinstance(value, str) or len(value.strip()) > 255:
        return None, False
    return value.strip() or None, True


def original_title(provider: str, media_type: str, raw: dict) -> str | None:
    return original_title_source(provider, media_type, raw)[0]
