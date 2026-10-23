from __future__ import annotations

import calendar
from datetime import date, datetime, timedelta, timezone
from typing import Any, Literal

from django.conf import settings
from django.utils import timezone as django_timezone

CacheState = Literal["upcoming", "active", "stable", "static"]

UPCOMING_STATUSES = {
    "NOT_YET_RELEASED",
    "PLANNED",
    "PILOT",
    "UPCOMING",
}
ACTIVE_STATUSES = {
    "IN_PRODUCTION",
    "ONGOING",
    "RELEASING",
    "RETURNING_SERIES",
}
STABLE_STATUSES = {
    "CANCELED",
    "CANCELLED",
    "ENDED",
    "FINISHED",
    "RELEASED",
}
STATIC_MEDIA_TYPES = {"book", "manga"}
BOOK_PROVIDERS = {"kakao-books", "national-library-korea", "open-library", "yes24"}
# Details of a work that just ended or came out still change (final counts, corrections).
RECENT_END = timedelta(days=30)
# How long details that still name an episode already out are kept, so a provider slow to move on to the
# next one is not asked again on every visit.
AIRED_EPISODE_CACHE_SECONDS = 300


def _status(value: Any) -> str:
    return str(value or "").strip().upper().replace(" ", "_").replace("-", "_")


def _date(value: Any) -> date | None:
    text = str(value or "").strip()
    if not text:
        return None
    try:
        return date.fromisoformat(text[:10])
    except ValueError:
        return None


def _release_date(value: Any) -> date | None:
    """A day, or the last day of a year or month given alone (IGDB dates a year-only release that way)."""
    text = str(value or "").strip()
    try:
        if len(text) == 4:
            return date(int(text), 12, 31)
        if len(text) == 7:
            year, month = int(text[:4]), int(text[5:])
            return date(year, month, calendar.monthrange(year, month)[1])
    except ValueError:
        return None
    return _date(text)


def classify_media_state(provider_key: str, media_type: str, payload: dict[str, Any] | None) -> CacheState:
    payload = payload or {}
    status = _status(payload.get("status") or payload.get("media_status"))
    if status in UPCOMING_STATUSES:
        return "upcoming"
    if status in ACTIVE_STATUSES:
        return "active"
    if status in STABLE_STATUSES:
        ended = _date(payload.get("end_date") or payload.get("last_air_date") or payload.get("release_date") or payload.get("first_air_date"))
        return "active" if ended and date.today() - ended <= RECENT_END else "stable"
    if media_type in STATIC_MEDIA_TYPES or provider_key in BOOK_PROVIDERS:
        return "static"

    release_value = payload.get("release_date") or payload.get("first_air_date")
    release_date = _date(release_value)
    if release_date and release_date > date.today():
        return "upcoming"
    if media_type == "movie" and release_date and release_date <= date.today():
        return "stable"
    if media_type == "game":
        timestamp = payload.get("first_release_date")
        if timestamp:
            try:
                released = datetime.fromtimestamp(int(timestamp), tz=timezone.utc).date()
                return "upcoming" if released > date.today() else "stable"
            except (TypeError, ValueError, OSError):
                pass
    return "active"


def release_state(provider_key: str, media_type: str, *, code: str, released: str, ended: str) -> CacheState:
    """The same states for stored facts, from the release code and the release and end dates."""
    if code == "upcoming":
        return "upcoming"
    if code == "ongoing":
        return "active"
    if code in {"finished", "cancelled"}:
        end = _release_date(ended or released)
        return "active" if end and date.today() - end <= RECENT_END else "stable"
    if media_type in STATIC_MEDIA_TYPES or provider_key in BOOK_PROVIDERS:
        return "static"
    release = _release_date(released)
    if release and release > date.today():
        return "upcoming"
    if release and media_type in {"movie", "game"}:
        return "stable"
    return "active"


def cache_ttl(state: CacheState, *, structure: bool = False) -> int:
    setting = {
        "upcoming": "PLOT_CACHE_UPCOMING_SECONDS",
        "active": "PLOT_CACHE_ACTIVE_SECONDS",
        "stable": "PLOT_STRUCTURE_STABLE_CACHE_SECONDS" if structure else "PLOT_DETAIL_STABLE_CACHE_SECONDS",
        "static": "PLOT_STATIC_CACHE_SECONDS",
    }[state]
    defaults = {
        "upcoming": 3_600,
        "active": 21_600,
        "stable": 31_536_000 if structure else 15_552_000,
        "static": 31_536_000,
    }
    return int(getattr(settings, setting, defaults[state]))


def _next_episode_ends_at(provider_key: str, media_type: str, payload: dict[str, Any]) -> datetime | None:
    """When the next episode details name is out: a timed one when it airs, a dated one when its day ends
    in the server's time zone, as the schedule counts them."""
    if provider_key == "anilist":
        node = payload.get("nextAiringEpisode")
        try:
            return datetime.fromtimestamp(int(node["airingAt"]), tz=timezone.utc)
        except (TypeError, KeyError, ValueError, OSError, OverflowError):
            return None
    if provider_key == "tmdb" and media_type == "tv":
        node = payload.get("next_episode_to_air")
        day = _date(node.get("air_date")) if isinstance(node, dict) else None
        if day is None:
            return None
        return datetime.combine(day + timedelta(days=1), datetime.min.time(), django_timezone.get_default_timezone())
    return None


def detail_cache_ttl(provider_key: str, media_type: str, payload: dict[str, Any]) -> int:
    """The state's cache time, cut short when the next episode the details name comes out, so the next
    fetch names the one after it."""
    ttl = cache_ttl(classify_media_state(provider_key, media_type, payload))
    ends_at = _next_episode_ends_at(provider_key, media_type, payload or {})
    if ends_at is None:
        return ttl
    remaining = int((ends_at - django_timezone.now()).total_seconds())
    return min(ttl, max(remaining, AIRED_EPISODE_CACHE_SECONDS))


def structure_cache_ttl(
    provider_key: str,
    media_type: str,
    group: str,
    structure: dict[str, Any],
    detail: dict[str, Any] | None = None,
) -> int:
    if media_type == "tv" and group:
        selected = next((item for item in structure.get("groups", []) if str(item.get("id")) == group), None)
        items = structure.get("items", [])
        expected = selected.get("item_count") if isinstance(selected, dict) else None
        release_dates = [_date((item.get("released_at") or {}).get("value")) for item in items if isinstance(item, dict)]
        known_dates = [value for value in release_dates if value is not None]
        if any(value > date.today() for value in known_dates):
            return cache_ttl("upcoming", structure=True)
        if expected is not None and int(expected) > 0 and len(items) >= int(expected) and len(known_dates) >= int(expected):
            return cache_ttl("stable", structure=True)
    state = classify_media_state(provider_key, media_type, detail)
    return cache_ttl(state, structure=True)


def metadata_refresh_ttl(state: CacheState) -> int:
    setting = {
        "upcoming": "PLOT_METADATA_UPCOMING_REFRESH_SECONDS",
        "active": "PLOT_METADATA_ACTIVE_REFRESH_SECONDS",
        "stable": "PLOT_METADATA_STABLE_REFRESH_SECONDS",
        "static": "PLOT_METADATA_STATIC_REFRESH_SECONDS",
    }[state]
    defaults = {
        "upcoming": 21_600,
        "active": 86_400,
        "stable": 15_552_000,
        "static": 31_536_000,
    }
    return int(getattr(settings, setting, defaults[state]))
