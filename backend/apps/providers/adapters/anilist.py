from __future__ import annotations

import time
from typing import Any

from apps.providers.titles import original_title

from apps.providers.types import (
    ProviderSearchError,
    ProviderSearchResult,
    ProviderThrottledError,
    ProviderUnavailableError,
)

from .. import http_client, parsing, types
from ..models import ProviderConfig

ANILIST_OUTAGE_MESSAGE = "서비스 안정성 문제로 API가 일시 중단되었습니다. 복구 후 다시 시도해 주세요."
# AniList's largest page of a work's characters (a larger perPage is cut to it). The details carry the first page.
ANILIST_CHARACTERS_PER_PAGE = 25
CHARACTER_FIELDS = """
          pageInfo { hasNextPage }
          edges {
            role
            node {
              id
              name { userPreferred full native }
              siteUrl
              image { large medium }
            }
            voiceActors(language: JAPANESE, sort: [RELEVANCE]) {
              id
              name { userPreferred full native }
              siteUrl
              image { large medium }
              languageV2
            }
          }
"""


def anilist_payload(response: Any, fallback_message: str) -> dict[str, Any]:
    try:
        payload = response.json()
    except (TypeError, ValueError):
        response.raise_for_status()
        raise ProviderUnavailableError(fallback_message)

    errors = payload.get("errors") if isinstance(payload, dict) else None
    if isinstance(errors, list) and errors:
        first_error = errors[0] if isinstance(errors[0], dict) else {}
        message = str(first_error.get("message") or "")
        if "temporarily disabled due to severe stability issues" in message.lower():
            raise ProviderUnavailableError(ANILIST_OUTAGE_MESSAGE)
        # Preserve retryable HTTP status errors so discovery can use stale data,
        # while keeping successful GraphQL errors as provider errors.
        response.raise_for_status()
        raise ProviderSearchError(message or fallback_message)

    response.raise_for_status()
    return payload if isinstance(payload, dict) else {}


def _anilist_result(provider: ProviderConfig, media_type: str, item: dict[str, Any]) -> ProviderSearchResult:
    title = item.get("title") or {}
    return ProviderSearchResult(
        provider_key=provider.provider_key,
        provider_name=provider.display_name,
        provider_id=str(item.get("id")),
        media_type=media_type,
        title=title.get("english") or title.get("userPreferred") or title.get("romaji") or "Untitled",
        original_title=original_title(provider.provider_key, media_type, item),
        year=(item.get("startDate") or {}).get("year"),
        poster_url=(item.get("coverImage") or {}).get("large") or "",
        external_url=item.get("siteUrl") or "",
        total=item.get("episodes") if media_type == "anime" else item.get("chapters"),
        raw=item,
    )


def search_anilist(
    provider: ProviderConfig,
    query: str,
    media_types: list[str],
    *, page: int = 1,
) -> types.ProviderSearchResults:
    graph_query = """
    query ($search: String, $type: MediaType, $perPage: Int, $page: Int) {
      Page(page: $page, perPage: $perPage) {
        pageInfo { hasNextPage }
        media(search: $search, type: $type, sort: SEARCH_MATCH) {
          id
          type
          title { userPreferred romaji english native }
          startDate { year }
          episodes
          chapters
          volumes
          coverImage { large }
          bannerImage
          siteUrl
          description(asHtml: false)
          genres
          averageScore
          duration
          format
          status
          season
          seasonYear
          source
          studios(isMain: true) { nodes { name } }
        }
      }
    }
    """
    results: list[ProviderSearchResult] = []
    has_more = False
    pagination = []

    with http_client.client(provider) as http:
        for media_type in media_types:
            anilist_type = {"anime": "ANIME", "manga": "MANGA"}.get(media_type)
            if not anilist_type:
                continue
            response = http.post(
                "https://graphql.anilist.co",
                json={
                    "query": graph_query,
                    "variables": {
                        "search": query,
                        "type": anilist_type,
                        "perPage": parsing.max_results(provider),
                        "page": page,
                    },
                },
            )
            payload = anilist_payload(response, "AniList 검색에 실패했습니다")
            page_data = payload.get("data", {}).get("Page", {})
            items = page_data.get("media", [])
            # AniList total/lastPage are not reliable; retain unknown totals.
            pagination.append(parsing.search_page_info(provider, page, parsing.max_results(provider), media_type=media_type))
            has_more = has_more or page_data.get("pageInfo", {}).get("hasNextPage", len(items) >= parsing.max_results(provider))
            results.extend(_anilist_result(provider, media_type, item) for item in items)
    return types.ProviderSearchResults(results, has_more=has_more, pagination=pagination)


ANILIST_DISCOVER_SECTIONS = {
    ("anime", "trending"): {"sort": ["TRENDING_DESC"]},
    ("anime", "airing"): {"sort": ["POPULARITY_DESC"], "status": "RELEASING"},
    ("anime", "upcoming"): {"sort": ["POPULARITY_DESC"], "status": "NOT_YET_RELEASED"},
    ("manga", "trending"): {"sort": ["TRENDING_DESC"]},
    ("manga", "popular"): {"sort": ["POPULARITY_DESC"]},
    ("manga", "new"): {"sort": ["START_DATE_DESC", "POPULARITY_DESC"], "recent": True},
}


def discover_anilist_section(
    provider: ProviderConfig,
    media_type: str,
    section_key: str,
    *,
    limit: int = 20,
) -> list[ProviderSearchResult]:
    from datetime import date, timedelta

    configuration = ANILIST_DISCOVER_SECTIONS.get((media_type, section_key))
    anilist_type = {"anime": "ANIME", "manga": "MANGA"}.get(media_type)
    if not configuration or not anilist_type:
        raise ProviderSearchError("Unsupported AniList discovery section")

    recent = bool(configuration.get("recent"))
    status = configuration.get("status")
    graph_query = """
    query (
      $type: MediaType
      $sort: [MediaSort]
      $status: MediaStatus
      $perPage: Int
      $startDateGreater: FuzzyDateInt
      $startDateLesser: FuzzyDateInt
    ) {
      Page(page: 1, perPage: $perPage) {
        media(
          type: $type
          sort: $sort
          status: $status
          startDate_greater: $startDateGreater
          startDate_lesser: $startDateLesser
          isAdult: false
        ) {
          id
          type
          title { userPreferred romaji english native }
          startDate { year month day }
          episodes
          chapters
          volumes
          coverImage { large }
          bannerImage
          siteUrl
          description(asHtml: false)
          genres
          averageScore
          duration
          format
          status
          season
          seasonYear
          source
          studios(isMain: true) { nodes { name } }
        }
      }
    }
    """
    variables: dict[str, Any] = {
        "type": anilist_type,
        "sort": configuration["sort"],
        "perPage": max(1, min(int(limit), 50)),
    }
    if status:
        variables["status"] = status
    if recent:
        today = date.today()
        variables["startDateGreater"] = int((today - timedelta(days=365)).strftime("%Y%m%d"))
        variables["startDateLesser"] = int(today.strftime("%Y%m%d"))

    with http_client.client(provider) as http:
        response = http.post(
            "https://graphql.anilist.co",
            json={"query": graph_query, "variables": variables},
        )
        payload = anilist_payload(response, "AniList 둘러보기를 불러오지 못했습니다")

    items = payload.get("data", {}).get("Page", {}).get("media", [])
    if not isinstance(items, list):
        return []
    return [_anilist_result(provider, media_type, item) for item in items if isinstance(item, dict)]


def fetch_anilist_detail(provider: ProviderConfig, provider_id: str, media_type: str) -> dict[str, Any]:
    anilist_type = {"anime": "ANIME", "manga": "MANGA"}.get(media_type)
    if not anilist_type:
        return {}
    try:
        anilist_id = int(provider_id)
    except (TypeError, ValueError):
        return {}

    graph_query = """
    query ($id: Int, $type: MediaType, $charactersPerPage: Int) {
      Media(id: $id, type: $type) {
        id
        type
        title { userPreferred romaji english native }
        startDate { year month day }
        endDate { year month day }
        episodes
        chapters
        volumes
        coverImage { large extraLarge color }
        bannerImage
        siteUrl
        description(asHtml: false)
        genres
        averageScore
        duration
        format
        status
        season
        seasonYear
        source
        studios(isMain: true) { nodes { name } }
        relations {
          edges {
            relationType(version: 2)
            node {
              id
              type
              format
              title { userPreferred romaji english native }
              coverImage { large }
              siteUrl
              startDate { year month day }
            }
          }
        }
        characters(sort: [ROLE, RELEVANCE], perPage: $charactersPerPage) {""" + CHARACTER_FIELDS + """}
      }
    }
    """
    with http_client.client(provider) as http:
        response = http.post(
            "https://graphql.anilist.co",
            json={
                "query": graph_query,
                "variables": {
                    "id": anilist_id,
                    "type": anilist_type,
                    "charactersPerPage": ANILIST_CHARACTERS_PER_PAGE,
                },
            },
        )
        payload = anilist_payload(response, "AniList 상세 정보를 불러오지 못했습니다")
    return payload.get("data", {}).get("Media") or {}


# The longest anyone waits on AniList's word; a wrong or far reset must not stop reads for long.
MAX_WAIT_SECONDS = 600


def _retry_at(response: Any) -> float:
    """When AniList allows the next request: its reset or Retry-After after a 429, otherwise (a 403, an
    outage or a block in front of it) the longest wait."""
    now = time.time()
    wait = MAX_WAIT_SECONDS
    if response.status_code == 429:
        try:
            wait = float(response.headers["X-RateLimit-Reset"]) - now
        except (KeyError, TypeError, ValueError):
            try:
                wait = float(response.headers["Retry-After"])
            except (KeyError, TypeError, ValueError):
                wait = 60
    return now + min(max(wait, 0), MAX_WAIT_SECONDS)


def fetch_anilist_character_pages(
    provider: ProviderConfig, provider_id: str, media_type: str, first_page: int, count: int,
) -> list[dict[str, Any]]:
    """`count` pages of a work's characters from `first_page`, in one request.

    AniList counts a request, not the pages in it. A page after the last comes back empty. Any error or
    missing page fails the whole request, so a caller never mistakes a broken answer for the end.
    """
    anilist_type = {"anime": "ANIME", "manga": "MANGA"}.get(media_type)
    anilist_id = int(provider_id)
    if not anilist_type or first_page < 1 or count < 1:
        raise ValueError("Invalid character pages")
    pages = range(first_page, first_page + count)
    aliases = "".join(
        f"\n        p{page}: characters(sort: [ROLE, RELEVANCE], page: {page}, perPage: $perPage) {{{CHARACTER_FIELDS}}}"
        for page in pages
    )
    graph_query = "query ($id: Int, $type: MediaType, $perPage: Int) {\n      Media(id: $id, type: $type) {" + aliases + "\n      }\n    }"
    with http_client.client(provider) as http:
        response = http.post(
            "https://graphql.anilist.co",
            json={"query": graph_query, "variables": {"id": anilist_id, "type": anilist_type, "perPage": ANILIST_CHARACTERS_PER_PAGE}},
        )
        # Too many requests, an outage or a block: AniList as a whole is closed, not this work.
        if response.status_code in (403, 429):
            raise ProviderThrottledError("AniList asked to wait", _retry_at(response))
        payload = anilist_payload(response, "AniList 캐릭터 목록을 불러오지 못했습니다")
    media = (payload.get("data") or {}).get("Media")
    result = []
    for page in pages:
        value = media.get(f"p{page}") if isinstance(media, dict) else None
        info = value.get("pageInfo") if isinstance(value, dict) else None
        if not isinstance(info, dict) or type(info.get("hasNextPage")) is not bool or not isinstance(value.get("edges"), list):
            raise ProviderUnavailableError("AniList returned an incomplete character page")
        result.append(value)
    return result
