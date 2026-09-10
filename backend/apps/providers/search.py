from __future__ import annotations

import hashlib
import json
import re
import unicodedata
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any

import httpx
from django.conf import settings
from django.core.cache import cache

from .cache_policy import detail_cache_ttl
from .models import ProviderConfig
from .search_sources import SEARCH_SOURCES, matches_search_category, resolved_search_sources


class ProviderSearchError(Exception):
    pass


class SearchCacheError(Exception):
    pass


class SearchCacheRateLimitError(Exception):
    pass


SHARED_SEARCH_CACHE_NAMESPACE = "shared"
SEARCH_CACHE_USER_GENERATION_PREFIX = "provider-search:user-generation"
SEARCH_CACHE_CLEAR_COOLDOWN_PREFIX = "provider-search:clear-cooldown"
TMDB_REQUEST_ATTEMPTS = 2
TMDB_POPULAR_CACHE_SECONDS = 3_600
TMDB_POPULAR_STALE_SECONDS = 604_800


@dataclass
class ProviderSearchResult:
    provider_key: str
    provider_name: str
    provider_id: str
    media_type: str
    title: str
    subtitle: str = ""
    year: int | None = None
    poster_url: str = ""
    external_url: str = ""
    total: int | None = None
    raw: dict[str, Any] = field(default_factory=dict)


@dataclass
class ProviderSearchProblem:
    provider_key: str
    provider_name: str
    message: str


class ProviderSearchResults(list):
    """A provider page, retaining the existing list interface for adapters."""
    def __init__(self, results=(), *, has_more=False, pagination=None):
        super().__init__(results)
        self.has_more = has_more
        self.pagination = pagination or []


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


def missing_required_credentials(provider: ProviderConfig) -> str:
    credentials = provider.get_credentials()
    provider_key = provider.provider_key

    if provider_key in {"anilist", "open-library"}:
        return ""
    if provider_key == "tmdb":
        if credentials.get("api_key") or credentials.get("access_token") or credentials.get("bearer_token"):
            return ""
        return "TMDB API key or access token is required"
    if provider_key == "kakao-books":
        if credentials.get("api_key") or credentials.get("rest_api_key"):
            return ""
        return "Kakao REST API key is required"
    if provider_key == "national-library-korea":
        if credentials.get("cert_key"):
            return ""
        return "National Library of Korea certification key is required"
    if provider_key == "yes24":
        if credentials.get("api_key"):
            return ""
        return "YES24 API key is required"
    if provider_key == "igdb":
        if credentials.get("client_id") and (credentials.get("client_secret") or credentials.get("access_token")):
            return ""
        return "IGDB client ID and client secret are required"
    return ""


def search_enabled_providers(
    query: str,
    media_type: str | None = None,
    *,
    cache_namespace: str = SHARED_SEARCH_CACHE_NAMESPACE,
    search_sources: dict[str, list[str]] | None = None,
    page: int = 1,
) -> tuple[list[ProviderSearchResult], list[ProviderSearchProblem], bool]:
    query = normalize_search_query(query)
    providers = list(ProviderConfig.objects.filter(enabled=True).order_by("priority", "display_name"))
    results = ProviderSearchResults()
    problems: list[ProviderSearchProblem] = []
    has_next = False
    selected_sources = resolved_search_sources(search_sources) if search_sources is not None else None
    if selected_sources is not None:
        categories = [media_type] if media_type else list(selected_sources)
        ordered_keys = list(
            dict.fromkeys(
                provider_key
                for category in categories
                for provider_key in selected_sources.get(category, [])
            )
        )
        source_priority = {provider_key: index for index, provider_key in enumerate(ordered_keys)}
        providers.sort(
            key=lambda provider: (
                source_priority.get(provider.provider_key, len(source_priority)),
                provider.priority,
                provider.display_name,
            )
        )

    for provider in providers:
        if "search" not in provider.capabilities:
            continue
        categories = []
        if selected_sources is None:
            target_types = [media_type] if media_type else list(provider.media_types)
        else:
            categories = [
                category
                for category, sources in selected_sources.items()
                if (not media_type or category == media_type) and provider.provider_key in sources
            ]
            target_types = list(
                dict.fromkeys(
                    native_type
                    for category in categories
                    for native_type in SEARCH_SOURCES[category][provider.provider_key]
                )
            )
        target_types = [item for item in target_types if item in provider.media_types]
        if not target_types:
            continue

        if missing_required_credentials(provider):
            continue

        try:
            # Known provider limits come from the cached first page. Do not send
            # out-of-range requests when another source has more pages.
            if page > 1:
                first = search_provider_cached(provider, query, target_types, cache_namespace=cache_namespace)
                bounds = getattr(first, "pagination", [])
                if bounds and all(info.get("total_pages") is not None for info in bounds) and page > max(info["total_pages"] for info in bounds):
                    results.pagination.extend(bounds)
                    continue
            provider_results = search_provider_cached(
                provider,
                query,
                target_types,
                cache_namespace=cache_namespace,
                page=page,
            )
            if getattr(provider_results, "has_more", False):
                has_next = True
            results.pagination.extend(getattr(provider_results, "pagination", []))
            results.extend(
                result
                for result in provider_results
                if selected_sources is None or any(matches_search_category(category, result) for category in categories)
            )
        except ProviderSearchError as exc:
            problems.append(
                ProviderSearchProblem(
                    provider_key=provider.provider_key,
                    provider_name=provider.display_name,
                    message=str(exc),
                )
            )
        except httpx.HTTPError as exc:
            problems.append(
                ProviderSearchProblem(
                    provider_key=provider.provider_key,
                    provider_name=provider.display_name,
                    message=f"Network error: {exc.__class__.__name__}",
                )
            )
        except (ValueError, TypeError, AttributeError):
            problems.append(ProviderSearchProblem(provider.provider_key, provider.display_name, "공급자 검색 응답을 읽지 못했습니다. 다시 시도해 주세요."))

    return results, problems, has_next


def search_provider(
    provider: ProviderConfig,
    query: str,
    media_types: list[str],
    *, page: int = 1,
) -> list[ProviderSearchResult]:
    query = normalize_search_query(query)
    if not query:
        raise ProviderSearchError("Query is required")

    if provider.provider_key == "tmdb":
        return search_tmdb(provider, query, media_types, page=page)
    if provider.provider_key == "anilist":
        return search_anilist(provider, query, media_types, page=page)
    if provider.provider_key == "open-library":
        return search_open_library(provider, query, page=page)
    if provider.provider_key == "kakao-books":
        return search_kakao_books(provider, query, page=page)
    if provider.provider_key == "national-library-korea":
        return search_national_library_korea(provider, query, page=page)
    if provider.provider_key == "yes24":
        return search_yes24_books(provider, query, page=page)
    if provider.provider_key == "igdb":
        return search_igdb(provider, query, page=page)
    raise ProviderSearchError("No search adapter implemented")


def client(provider: ProviderConfig) -> httpx.Client:
    try:
        timeout = float(provider.settings.get("timeout_seconds", 8))
    except (TypeError, ValueError):
        timeout = 8
    timeout = max(2, min(timeout, 30))
    return httpx.Client(timeout=timeout, follow_redirects=False)


def _cache_key(namespace: str, *parts: Any) -> str:
    payload = json.dumps(parts, ensure_ascii=True, separators=(",", ":"), sort_keys=True, default=str)
    digest = hashlib.sha256(payload.encode("utf-8")).hexdigest()
    return f"plot:{namespace}:{digest}"


def _cache_get(key: str) -> Any:
    try:
        return cache.get(key)
    except Exception:
        return None


def _cache_set(key: str, value: Any, timeout: int) -> None:
    try:
        cache.set(key, value, timeout=timeout)
    except Exception:
        return


def normalize_search_query(query: str) -> str:
    """Return the canonical text used both for provider calls and cache identity."""
    return " ".join(unicodedata.normalize("NFKC", query).split())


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


def search_provider_cached(
    provider: ProviderConfig,
    query: str,
    media_types: list[str],
    *,
    cache_namespace: str = SHARED_SEARCH_CACHE_NAMESPACE,
    page: int = 1,
) -> list[ProviderSearchResult]:
    normalized_query = normalize_search_query(query)
    locale = str(provider.settings.get("locale", "")).strip()
    key = _cache_key(
        "provider-search",
        "pagination-v3",
        page,
        cache_namespace,
        provider.provider_key,
        provider.updated_at.isoformat(),
        normalized_query.casefold(),
        sorted(set(media_types)),
        locale,
    )
    cached = _cache_get(key)
    if isinstance(cached, dict) and isinstance(cached.get("results"), list):
        return ProviderSearchResults([ProviderSearchResult(**item) for item in cached["results"]], has_more=cached.get("has_more", False), pagination=cached.get("pagination", []))
    results = search_provider(provider, normalized_query, media_types, **({"page": page} if page != 1 else {}))
    _cache_set(
        key,
        {"results": [result.__dict__ for result in results], "has_more": getattr(results, "has_more", False), "pagination": getattr(results, "pagination", [])},
        int(getattr(settings, "PLOT_SEARCH_CACHE_SECONDS", 86_400)),
    )
    return results


def max_results(provider: ProviderConfig) -> int:
    value = provider.settings.get("max_results", 20)
    try:
        return max(1, min(int(value), 20))
    except (TypeError, ValueError):
        return 20


def popular_tmdb_cached(
    provider: ProviderConfig,
    media_types: list[str],
    *,
    limit: int = 30,
) -> list[ProviderSearchResult]:
    normalized_types = sorted(set(media_types))
    key = _cache_key(
        "tmdb-popular",
        provider.provider_key,
        provider.updated_at.isoformat(),
        normalized_types,
        str(provider.settings.get("locale", "ko-KR")),
        limit,
    )
    stale_key = _cache_key(
        "tmdb-popular-stale",
        provider.provider_key,
        provider.updated_at.isoformat(),
        normalized_types,
        str(provider.settings.get("locale", "ko-KR")),
        limit,
    )
    cached = _cache_get(key)
    if isinstance(cached, list):
        return [ProviderSearchResult(**item) for item in cached if isinstance(item, dict)]
    try:
        results = popular_tmdb(provider, normalized_types, limit=limit)
    except httpx.HTTPError as exc:
        status_code = exc.response.status_code if isinstance(exc, httpx.HTTPStatusError) else None
        if status_code is not None and status_code not in {429, 500, 502, 503, 504}:
            raise
        stale = _cache_get(stale_key)
        if isinstance(stale, list):
            return [ProviderSearchResult(**item) for item in stale if isinstance(item, dict)]
        raise
    serialized = [result.__dict__ for result in results]
    _cache_set(key, serialized, TMDB_POPULAR_CACHE_SECONDS)
    _cache_set(stale_key, serialized, TMDB_POPULAR_STALE_SECONDS)
    return results


def fetch_provider_detail(
    provider_key: str,
    provider_id: str,
    media_type: str,
    *,
    force: bool = False,
) -> dict[str, Any]:
    provider = ProviderConfig.objects.filter(provider_key=provider_key).first()
    if not provider or not provider.enabled or "details" not in provider.capabilities:
        return {}
    key = _cache_key(
        "provider-detail",
        "v3",
        provider.provider_key,
        provider.updated_at.isoformat(),
        provider_id,
        media_type,
    )
    if not force:
        cached = _cache_get(key)
        if isinstance(cached, dict):
            return cached
    if provider.provider_key == "anilist":
        detail = fetch_anilist_detail(provider, provider_id, media_type)
    elif provider.provider_key == "tmdb":
        detail = fetch_tmdb_detail(provider, provider_id, media_type)
    elif provider.provider_key == "open-library":
        detail = fetch_open_library_detail(provider, provider_id)
    elif provider.provider_key == "igdb":
        detail = fetch_igdb_detail(provider, provider_id)
    elif provider.provider_key == "yes24":
        detail = fetch_yes24_detail(provider, provider_id)
    elif provider.provider_key == "kakao-books":
        detail = fetch_kakao_detail(provider, provider_id)
    elif provider.provider_key == "national-library-korea":
        detail = fetch_national_library_detail(provider, provider_id)
    else:
        detail = {}
    if detail:
        _cache_set(
            key,
            detail,
            detail_cache_ttl(provider.provider_key, media_type, detail),
        )
    return detail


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


from .adapters.anilist import fetch_anilist_detail, search_anilist
from .adapters.igdb import fetch_igdb_detail, fetch_igdb_token, search_igdb
from .adapters.kakao_books import fetch_kakao_detail, search_kakao_books
from .adapters.national_library import fetch_national_library_detail, _national_library_items, search_national_library_korea
from .adapters.open_library import fetch_open_library_detail, search_open_library
from .adapters.tmdb import (
    _tmdb_auth,
    _tmdb_credentials,
    _tmdb_get,
    _tmdb_search_result,
    fetch_tmdb_detail,
    popular_tmdb,
    search_tmdb,
)
from .adapters.yes24 import fetch_yes24_detail, search_yes24_books
