from __future__ import annotations

import hashlib
import json
from typing import Any

from django.conf import settings
from django.core.cache import cache

from apps.providers.types import SearchCacheError, SearchCacheRateLimitError

SHARED_SEARCH_CACHE_NAMESPACE = "shared"


SEARCH_CACHE_USER_GENERATION_PREFIX = "provider-search:user-generation"


SEARCH_CACHE_CLEAR_COOLDOWN_PREFIX = "provider-search:clear-cooldown"


def cache_key(namespace: str, *parts: Any) -> str:
    payload = json.dumps(parts, ensure_ascii=True, separators=(",", ":"), sort_keys=True, default=str)
    digest = hashlib.sha256(payload.encode("utf-8")).hexdigest()
    return f"plot:{namespace}:{digest}"


def cache_get(key: str) -> Any:
    try:
        return cache.get(key)
    except Exception:
        return None


def cache_set(key: str, value: Any, timeout: int) -> None:
    try:
        cache.set(key, value, timeout=timeout)
    except Exception:
        return


def _user_search_generation_key(user_id: int) -> str:
    return f"{SEARCH_CACHE_USER_GENERATION_PREFIX}:{user_id}"


def search_cache_namespace(user_id: int) -> str:
    """Keep untouched users on one shared namespace and isolate manual refreshes."""
    try:
        generation = int(cache.get(_user_search_generation_key(user_id), 0))
        if generation > 0:
            return f"user:{user_id}:{generation}"
        return SHARED_SEARCH_CACHE_NAMESPACE
    except Exception:
        # Search remains available when the cache service is temporarily unavailable.
        return SHARED_SEARCH_CACHE_NAMESPACE


def _release_search_cache_clear_cooldown(user_id: int) -> None:
    try:
        cache.delete(f"{SEARCH_CACHE_CLEAR_COOLDOWN_PREFIX}:{user_id}")
    except Exception:
        pass


def invalidate_search_cache(user_id: int) -> int:
    """Move one user's searches to a fresh namespace without evicting shared data."""
    cooldown_key = f"{SEARCH_CACHE_CLEAR_COOLDOWN_PREFIX}:{user_id}"
    cooldown_seconds = int(getattr(settings, "PLOT_SEARCH_CACHE_CLEAR_COOLDOWN_SECONDS", 60))
    try:
        if not cache.add(cooldown_key, 1, timeout=max(60, cooldown_seconds)):
            raise SearchCacheRateLimitError("Search cache was cleared recently")

        generation_key = _user_search_generation_key(user_id)
        cache.add(generation_key, 0, timeout=None)
        return int(cache.incr(generation_key))
    except SearchCacheRateLimitError:
        raise
    except Exception as exc:
        _release_search_cache_clear_cooldown(user_id)
        raise SearchCacheError("Search cache is unavailable") from exc
