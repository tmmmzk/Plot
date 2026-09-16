from __future__ import annotations

import json
from concurrent.futures import Future, ThreadPoolExecutor
from dataclasses import dataclass, field

import httpx
from django.conf import settings

from .models import ProviderConfig
from .registry import provider_definition
from .search import (
    ProviderSearchError,
    ProviderSearchProblem,
    ProviderSearchResult,
    ProviderUnavailableError,
    _cache_get,
    _cache_key,
    _cache_set,
    missing_required_credentials,
)
from .adapters.anilist import discover_anilist_section
from .adapters.igdb import discover_igdb_section
from .adapters.tmdb import discover_tmdb_section
from .adapters.yes24 import discover_yes24_section


DISCOVER_SECTIONS: dict[str, tuple[str, tuple[tuple[str, str], ...]]] = {
    "movie": (
        "tmdb",
        (
            ("trending", "이번 주 인기 영화"),
            ("now_playing", "현재 상영 중"),
            ("upcoming", "개봉 예정"),
        ),
    ),
    "tv": (
        "tmdb",
        (
            ("trending", "이번 주 인기 TV"),
            ("on_the_air", "7일 내 방영 TV"),
            ("popular", "인기 TV"),
        ),
    ),
    "anime": (
        "anilist",
        (
            ("trending", "트렌딩 애니메이션"),
            ("airing", "현재 방영 중"),
            ("upcoming", "방영 예정"),
        ),
    ),
    "manga": (
        "anilist",
        (
            ("trending", "트렌딩 만화"),
            ("popular", "인기 만화"),
            ("new", "최근 1년 신작 만화"),
        ),
    ),
    "game": (
        "igdb",
        (
            ("popular", "많이 본 게임"),
            ("upcoming", "출시 예정 기대작"),
            ("recent", "최근 6개월 출시작"),
        ),
    ),
    "book": (
        "yes24",
        (
            ("realtime", "실시간 베스트셀러"),
            ("bestseller", "종합 베스트셀러"),
            ("new", "주목할 신상품"),
        ),
    ),
}

RETRYABLE_DISCOVER_STATUS_CODES = {429, 500, 502, 503, 504}
DISCOVER_STALE_RETRY_SECONDS = 60


@dataclass
class DiscoverSection:
    key: str
    title: str
    provider_key: str
    provider_name: str
    items: list[ProviderSearchResult] = field(default_factory=list)


def _fetch_discover_section(
    provider: ProviderConfig,
    media_type: str,
    section_key: str,
    *,
    limit: int,
) -> list[ProviderSearchResult]:
    if provider.provider_key == "tmdb":
        return discover_tmdb_section(provider, media_type, section_key, limit=limit)
    if provider.provider_key == "anilist":
        return discover_anilist_section(provider, media_type, section_key, limit=limit)
    if provider.provider_key == "igdb":
        return discover_igdb_section(provider, section_key, limit=limit)
    if provider.provider_key == "yes24":
        return discover_yes24_section(provider, section_key, limit=limit)
    raise ProviderSearchError("No discovery adapter implemented")


def _discover_cache_key(provider: ProviderConfig, media_type: str, section_key: str, limit: int, *, stale: bool) -> str:
    return _cache_key(
        "provider-discover-stale" if stale else "provider-discover",
        "v2",
        provider.provider_key,
        provider.updated_at.isoformat(),
        media_type,
        section_key,
        limit,
        str(provider.settings.get("locale", "")),
        str(provider.settings.get("region", "")),
        str(provider.settings.get("timezone", "")),
        str(provider.settings.get("discover_category_id", "")),
    )


def _can_use_stale_results(exc: Exception) -> bool:
    if isinstance(exc, httpx.HTTPStatusError):
        return exc.response.status_code in RETRYABLE_DISCOVER_STATUS_CODES
    return isinstance(exc, (ProviderUnavailableError, httpx.RequestError, json.JSONDecodeError))


def discover_section_cached(
    provider: ProviderConfig,
    media_type: str,
    section_key: str,
    *,
    limit: int = 20,
) -> list[ProviderSearchResult]:
    limit = max(1, min(int(limit), 20))
    key = _discover_cache_key(provider, media_type, section_key, limit, stale=False)
    stale_key = _discover_cache_key(provider, media_type, section_key, limit, stale=True)
    cached = _cache_get(key)
    if isinstance(cached, list):
        return [ProviderSearchResult(**item) for item in cached if isinstance(item, dict)]

    try:
        results = _fetch_discover_section(provider, media_type, section_key, limit=limit)
    except (ProviderUnavailableError, httpx.HTTPError, json.JSONDecodeError) as exc:
        if not _can_use_stale_results(exc):
            raise
        stale = _cache_get(stale_key)
        if isinstance(stale, list):
            _cache_set(key, stale, DISCOVER_STALE_RETRY_SECONDS)
            return [ProviderSearchResult(**item) for item in stale if isinstance(item, dict)]
        raise

    serialized = [result.__dict__ for result in results]
    _cache_set(key, serialized, int(getattr(settings, "PLOT_DISCOVER_CACHE_SECONDS", 3_600)))
    _cache_set(stale_key, serialized, int(getattr(settings, "PLOT_DISCOVER_STALE_SECONDS", 604_800)))
    return results


def discover_media_type(
    media_type: str,
    *,
    limit: int = 20,
) -> tuple[list[DiscoverSection], list[ProviderSearchProblem]]:
    configuration = DISCOVER_SECTIONS.get(media_type)
    if not configuration:
        raise ProviderSearchError("Unsupported discovery media type")
    provider_key, definitions = configuration
    provider = ProviderConfig.objects.filter(provider_key=provider_key, enabled=True).first()
    definition = provider_definition(provider_key)
    provider_name = provider.display_name if provider else definition.display_name if definition else provider_key
    if not provider:
        return [], [ProviderSearchProblem(provider_key, provider_name, "공급자가 비활성화되어 있습니다.")]
    missing_credentials = missing_required_credentials(provider)
    if missing_credentials:
        return [], [ProviderSearchProblem(provider_key, provider_name, missing_credentials)]

    sections: list[DiscoverSection] = []
    problems: list[ProviderSearchProblem] = []
    problem_messages: set[str] = set()
    with ThreadPoolExecutor(max_workers=len(definitions), thread_name_prefix="provider-discover") as executor:
        section_futures: list[tuple[str, str, Future[list[ProviderSearchResult]]]] = [
            (
                section_key,
                title,
                executor.submit(
                    discover_section_cached,
                    provider,
                    media_type,
                    section_key,
                    limit=limit,
                ),
            )
            for section_key, title in definitions
        ]
        for section_key, title, future in section_futures:
            try:
                items = future.result()
                sections.append(DiscoverSection(
                    key=section_key,
                    title=title,
                    provider_key=provider.provider_key,
                    provider_name=provider.display_name,
                    items=items,
                ))
            except ProviderSearchError as exc:
                message = str(exc)
                if message not in problem_messages:
                    problems.append(ProviderSearchProblem(provider.provider_key, provider.display_name, message))
                    problem_messages.add(message)
            except httpx.HTTPError as exc:
                message = f"Network error: {exc.__class__.__name__}"
                if message not in problem_messages:
                    problems.append(ProviderSearchProblem(provider.provider_key, provider.display_name, message))
                    problem_messages.add(message)
            except (json.JSONDecodeError, ValueError):
                message = "공급자 응답을 읽지 못했습니다. 다시 시도해 주세요."
                if message not in problem_messages:
                    problems.append(ProviderSearchProblem(provider.provider_key, provider.display_name, message))
                    problem_messages.add(message)
    return sections, problems
