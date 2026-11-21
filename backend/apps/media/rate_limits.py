"""Per-user search request throttling."""

from django.conf import settings
from django.core.cache import cache
from django.utils import timezone
from ninja.errors import HttpError
from apps.core.api_errors import ApiError


def enforce_search_rate_limit(user_id: int) -> None:
    # The time window is part of the key: a missing Redis TTL must never leave
    # an account blocked indefinitely. Keep keys longer than their active window
    # so add/incr cannot race with normal expiry within that window.
    now = int(timezone.now().timestamp())
    key = f"media-search-rate:v2:{user_id}:{now // 60}"
    try:
        if cache.add(key, 1, timeout=120):
            return
        requests = cache.incr(key)
        if requests > settings.PLOT_SEARCH_REQUESTS_PER_MINUTE:
            raise ApiError(429, "search_rate_limited", seconds=60 - now % 60)
    except HttpError:
        raise
    except Exception:
        return
