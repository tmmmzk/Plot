"""Per-user search request throttling."""

from django.conf import settings
from django.core.cache import cache
from django.utils import timezone
from apps.core.api_errors import ApiError


def seconds_over_minute_limit(name: str, user_id: int, limit: int) -> int | None:
    """Counts one request of a kind for the user in the current minute. Once the minute holds more than `limit`,
    returns the seconds until the next minute; otherwise None. A cache outage lets the request through.

    The minute is part of the key: a missing Redis TTL must never leave an account blocked indefinitely. Keys outlive
    their minute so add/incr cannot race with normal expiry within it."""
    now = int(timezone.now().timestamp())
    key = f"{name}:{user_id}:{now // 60}"
    try:
        if cache.add(key, 1, timeout=120):
            return None
        if cache.incr(key) > limit:
            return 60 - now % 60
    except Exception:
        return None
    return None


def enforce_search_rate_limit(user_id: int) -> None:
    seconds = seconds_over_minute_limit("media-search-rate:v2", user_id, settings.PLOT_SEARCH_REQUESTS_PER_MINUTE)
    if seconds is not None:
        raise ApiError(429, "search_rate_limited", seconds=seconds)
