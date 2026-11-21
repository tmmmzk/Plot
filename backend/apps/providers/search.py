from __future__ import annotations

import json
import time
from concurrent.futures import Future, ThreadPoolExecutor, wait
from typing import Any

import httpx
from django.conf import settings
from django.db import connections

from apps.providers.adapters.anilist import fetch_anilist_detail, search_anilist
from apps.providers.adapters.igdb import fetch_igdb_detail, search_igdb
from apps.providers.adapters.kakao_books import fetch_kakao_detail, search_kakao_books
from apps.providers.adapters.national_library import (
    fetch_national_library_detail,
    search_national_library_korea,
)
from apps.providers.adapters.open_library import (
    fetch_open_library_detail,
    search_open_library,
)
from apps.providers.adapters.tmdb import fetch_tmdb_detail, popular_tmdb, search_tmdb
from apps.providers.adapters.yes24 import fetch_yes24_detail, search_yes24_books
from apps.providers import http_client
from apps.providers.cache import (
    SHARED_SEARCH_CACHE_NAMESPACE,
    cache_get,
    cache_key,
    cache_set,
)
from apps.providers.credentials import missing_required_credentials
from apps.providers.parsing import normalize_search_query
from apps.providers.types import (
    ProviderSearchError,
    ProviderSearchProblem,
    ProviderSearchResult,
    ProviderSearchResults,
)

from .cache_policy import detail_cache_ttl
from .catalog_settings import provider_language
from .models import ProviderConfig
from .search_sources import (
    SEARCH_SOURCES,
    matches_search_category,
    resolved_search_sources,
)

TMDB_POPULAR_CACHE_SECONDS = 3_600
TMDB_POPULAR_STALE_SECONDS = 604_800
# Providers are separate services, so a search asks them at once and answers with what arrived by this many
# seconds. Each request has its own timeout and TMDB retries, so one provider alone could outlast the screen's
# 30 seconds. The deadline is passed down to every provider request, so none outlives the answer.
SEARCH_DEADLINE_SECONDS = 10
# Lets a call cut off at the deadline report itself before the answer is put together.
SEARCH_DEADLINE_GRACE_SECONDS = 1
LATE_PROVIDER_MESSAGE = "응답이 늦어 이번 검색 결과에서 빠졌습니다"


class ProviderLateError(ProviderSearchError):
    """A provider that answered past the search's deadline, however its request failed."""

    def __init__(self):
        super().__init__(LATE_PROVIDER_MESSAGE)


def search_enabled_providers(
    query: str,
    media_type: str | None = None,
    *,
    cache_namespace: str = SHARED_SEARCH_CACHE_NAMESPACE,
    search_sources: dict[str, list[str]] | None = None,
    page: int = 1,
) -> tuple[ProviderSearchResults, list[ProviderSearchProblem], bool]:
    query = normalize_search_query(query)
    providers = list(ProviderConfig.objects.filter(enabled=True).order_by("priority", "display_name"))
    results = ProviderSearchResults()
    problems: list[ProviderSearchProblem] = []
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

    # Each provider's place in the answer: page bounds already known, or a search running in the pool.
    asked: list[tuple[ProviderConfig, list[str], list[dict[str, Any]] | Future]] = []
    pool: ThreadPoolExecutor | None = None
    deadline = time.monotonic() + SEARCH_DEADLINE_SECONDS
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

        # Bounds are an optimization: a cold cache must not trigger page 1.
        if page > 1:
            first = cache_get(_search_cache_key(provider, query, target_types, cache_namespace, 1))
            bounds = first["pagination"] if first is not None else []
            if bounds and all(info["total_pages"] is not None for info in bounds) and page > max(info["total_pages"] for info in bounds):
                asked.append((provider, categories, bounds))
                continue
        pool = pool or ThreadPoolExecutor(max_workers=len(providers), thread_name_prefix="provider-search")
        asked.append((provider, categories, pool.submit(_search_in_thread, provider, query, target_types, cache_namespace, page, deadline)))

    if pool is not None:
        waiting = [future for _, _, future in asked if isinstance(future, Future)]
        wait(waiting, timeout=max(deadline - time.monotonic(), 0) + SEARCH_DEADLINE_GRACE_SECONDS)
        # Requests are cut off at the deadline, so only a response still trickling in can be left running.
        pool.shutdown(wait=False)

    for provider, categories, answer in asked:
        if not isinstance(answer, Future):
            results.pagination.extend(answer)
            continue
        if not answer.done():
            problems.append(ProviderSearchProblem(provider.provider_key, provider.display_name, LATE_PROVIDER_MESSAGE, code="late"))
            continue
        try:
            provider_results = answer.result()
            if provider_results.has_more:
                results.has_more = True
            results.pagination.extend(provider_results.pagination)
            results.results.extend(
                result
                for result in provider_results.results
                if selected_sources is None or any(matches_search_category(category, result) for category in categories)
            )
        except ProviderSearchError as exc:
            problems.append(
                ProviderSearchProblem(
                    provider_key=provider.provider_key,
                    provider_name=provider.display_name,
                    message=str(exc),
                    code="late" if isinstance(exc, ProviderLateError) else "",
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
        except json.JSONDecodeError:
            problems.append(ProviderSearchProblem(
                provider.provider_key, provider.display_name, "공급자 검색 응답을 읽지 못했습니다. 다시 시도해 주세요.",
                code="search_unreadable",
            ))

    return results, problems, results.has_more


def _search_in_thread(
    provider: ProviderConfig, query: str, media_types: list[str], cache_namespace: str, page: int, deadline: float,
) -> ProviderSearchResults:
    try:
        with http_client.deadline(deadline):
            return search_provider_cached(provider, query, media_types, cache_namespace=cache_namespace, page=page)
    except (ProviderSearchError, httpx.HTTPError) as exc:
        # Adapters word a timed-out request in their own ways; past the deadline it is simply late.
        if time.monotonic() >= deadline:
            raise ProviderLateError from exc
        raise
    finally:
        # A database connection this thread happened to open is its own; the request's stays open.
        connections.close_all()


def search_provider(
    provider: ProviderConfig,
    query: str,
    media_types: list[str],
    *, page: int = 1,
) -> ProviderSearchResults:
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


def _search_cache_key(provider, query, media_types, cache_namespace, page):
    return cache_key(
        # v6: results carry no display subtitle, so older entries no longer build a result.
        "provider-search", "pagination-v6", page, cache_namespace,
        provider.provider_key, provider.updated_at.isoformat(),
        normalize_search_query(query).casefold(), sorted(set(media_types)),
        provider_language(provider.provider_key),
    )


def search_provider_cached(
    provider: ProviderConfig,
    query: str,
    media_types: list[str],
    *,
    cache_namespace: str = SHARED_SEARCH_CACHE_NAMESPACE,
    page: int = 1,
) -> ProviderSearchResults:
    key = _search_cache_key(provider, query, media_types, cache_namespace, page)
    cached = cache_get(key)
    if cached is not None:
        return ProviderSearchResults(
            [ProviderSearchResult(**item) for item in cached["results"]],
            has_more=cached["has_more"], pagination=cached["pagination"],
        )
    results = search_provider(provider, normalize_search_query(query), media_types, page=page)
    cache_set(
        key,
        {"results": [result.__dict__ for result in results.results],
         "has_more": results.has_more, "pagination": results.pagination},
        int(getattr(settings, "PLOT_SEARCH_CACHE_SECONDS", 86_400)),
    )
    return results


def popular_tmdb_cached(
    provider: ProviderConfig,
    media_types: list[str],
    *,
    limit: int = 30,
) -> list[ProviderSearchResult]:
    normalized_types = sorted(set(media_types))
    key = cache_key(
        "tmdb-popular", "titles-v2",
        provider.provider_key,
        provider.updated_at.isoformat(),
        normalized_types,
        provider_language(provider.provider_key),
        limit,
    )
    stale_key = cache_key(
        "tmdb-popular-stale", "titles-v2",
        provider.provider_key,
        provider.updated_at.isoformat(),
        normalized_types,
        provider_language(provider.provider_key),
        limit,
    )
    cached = cache_get(key)
    if isinstance(cached, list):
        return [ProviderSearchResult(**item) for item in cached if isinstance(item, dict)]
    try:
        results = popular_tmdb(provider, normalized_types, limit=limit)
    except httpx.HTTPError as exc:
        status_code = exc.response.status_code if isinstance(exc, httpx.HTTPStatusError) else None
        if status_code is not None and status_code not in {429, 500, 502, 503, 504}:
            raise
        stale = cache_get(stale_key)
        if isinstance(stale, list):
            return [ProviderSearchResult(**item) for item in stale if isinstance(item, dict)]
        raise
    serialized = [result.__dict__ for result in results]
    cache_set(key, serialized, TMDB_POPULAR_CACHE_SECONDS)
    cache_set(stale_key, serialized, TMDB_POPULAR_STALE_SECONDS)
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
    # Bump when an adapter changes what its details carry, so cached copies are fetched again
    # (v5: Open Library author names, IGDB empty company lists; v6: IGDB empty platforms, version and times;
    # v7: IGDB release date precision and the rest of its empty fields; v8: AniList next airing episode;
    # v9: AniList MAL ID).
    key = cache_key(
        "provider-detail",
        "v9",
        provider.provider_key,
        provider.updated_at.isoformat(),
        provider_language(provider.provider_key),
        provider_id,
        media_type,
    )
    if not force:
        cached = cache_get(key)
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
        cache_set(
            key,
            detail,
            detail_cache_ttl(provider.provider_key, media_type, detail),
        )
    return detail
