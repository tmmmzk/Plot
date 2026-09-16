from __future__ import annotations

from typing import Any

from .. import search as search_core
from ..models import ProviderConfig
from ..search import ProviderSearchError, ProviderSearchResult


ANILIST_OUTAGE_MESSAGE = "서비스 안정성 문제로 API가 일시 중단되었습니다. 복구 후 다시 시도해 주세요."


def anilist_payload(response: Any, fallback_message: str) -> dict[str, Any]:
    try:
        payload = response.json()
    except (TypeError, ValueError):
        response.raise_for_status()
        raise ProviderSearchError(fallback_message)

    errors = payload.get("errors") if isinstance(payload, dict) else None
    if isinstance(errors, list) and errors:
        first_error = errors[0] if isinstance(errors[0], dict) else {}
        message = str(first_error.get("message") or "")
        if "temporarily disabled due to severe stability issues" in message.lower():
            raise ProviderSearchError(ANILIST_OUTAGE_MESSAGE)
        raise ProviderSearchError(message or fallback_message)

    response.raise_for_status()
    return payload if isinstance(payload, dict) else {}


def search_anilist(
    provider: ProviderConfig,
    query: str,
    media_types: list[str],
    *, page: int = 1,
) -> search_core.ProviderSearchResults:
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
          characters(sort: [ROLE, RELEVANCE], perPage: 6) {
            edges {
              role
              node {
                id
                name { userPreferred full native }
                image { large medium }
              }
              voiceActors(language: JAPANESE, sort: [RELEVANCE]) {
                id
                name { userPreferred full native }
                image { large medium }
                languageV2
              }
            }
          }
        }
      }
    }
    """
    results: list[ProviderSearchResult] = []
    has_more = False
    pagination = []

    with search_core.client(provider) as http:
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
                        "perPage": search_core.max_results(provider),
                        "page": page,
                    },
                },
            )
            payload = anilist_payload(response, "AniList 검색에 실패했습니다")
            page_data = payload.get("data", {}).get("Page", {})
            items = page_data.get("media", [])
            # AniList total/lastPage are not reliable; retain unknown totals.
            pagination.append(search_core.search_page_info(provider, page, search_core.max_results(provider), media_type=media_type))
            has_more = has_more or page_data.get("pageInfo", {}).get("hasNextPage", len(items) >= search_core.max_results(provider))
            for item in items:
                title = item.get("title") or {}
                results.append(
                    ProviderSearchResult(
                        provider_key=provider.provider_key,
                        provider_name=provider.display_name,
                        provider_id=str(item.get("id")),
                        media_type=media_type,
                        title=title.get("english") or title.get("userPreferred") or title.get("romaji") or "Untitled",
                        subtitle=title.get("native") or "",
                        year=(item.get("startDate") or {}).get("year"),
                        poster_url=(item.get("coverImage") or {}).get("large") or "",
                        external_url=item.get("siteUrl") or "",
                        total=item.get("episodes") if media_type == "anime" else item.get("chapters"),
                        raw=item,
                    )
                )
    return search_core.ProviderSearchResults(results, has_more=has_more, pagination=pagination)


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
    status_variable_definition = "$status: MediaStatus" if status else ""
    status_filter_argument = "status: $status" if status else ""
    date_variable_definitions = """
      $startDateGreater: FuzzyDateInt
      $startDateLesser: FuzzyDateInt
    """ if recent else ""
    date_filter_arguments = """
          startDate_greater: $startDateGreater
          startDate_lesser: $startDateLesser
    """ if recent else ""
    graph_query = """
    query (
      $type: MediaType
      $sort: [MediaSort]
      __STATUS_VARIABLE_DEFINITION__
      $perPage: Int
      __DATE_VARIABLE_DEFINITIONS__
    ) {
      Page(page: 1, perPage: $perPage) {
        media(
          type: $type
          sort: $sort
          __STATUS_FILTER_ARGUMENT__
          __DATE_FILTER_ARGUMENTS__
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
    """.replace("__STATUS_VARIABLE_DEFINITION__", status_variable_definition).replace(
        "__STATUS_FILTER_ARGUMENT__", status_filter_argument
    ).replace("__DATE_VARIABLE_DEFINITIONS__", date_variable_definitions).replace(
        "__DATE_FILTER_ARGUMENTS__", date_filter_arguments
    )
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

    with search_core.client(provider) as http:
        response = http.post(
            "https://graphql.anilist.co",
            json={"query": graph_query, "variables": variables},
        )
        payload = anilist_payload(response, "AniList 둘러보기를 불러오지 못했습니다")

    items = payload.get("data", {}).get("Page", {}).get("media", [])
    results: list[ProviderSearchResult] = []
    for item in items if isinstance(items, list) else []:
        if not isinstance(item, dict):
            continue
        title = item.get("title") or {}
        results.append(
            ProviderSearchResult(
                provider_key=provider.provider_key,
                provider_name=provider.display_name,
                provider_id=str(item.get("id")),
                media_type=media_type,
                title=title.get("english") or title.get("userPreferred") or title.get("romaji") or "Untitled",
                subtitle=title.get("native") or "",
                year=(item.get("startDate") or {}).get("year"),
                poster_url=(item.get("coverImage") or {}).get("large") or "",
                external_url=item.get("siteUrl") or "",
                total=item.get("episodes") if media_type == "anime" else item.get("chapters"),
                raw=item,
            )
        )
    return results


def fetch_anilist_detail(provider: ProviderConfig, provider_id: str, media_type: str) -> dict[str, Any]:
    anilist_type = {"anime": "ANIME", "manga": "MANGA"}.get(media_type)
    if not anilist_type:
        return {}
    try:
        anilist_id = int(provider_id)
    except (TypeError, ValueError):
        return {}

    graph_query = """
    query ($id: Int, $type: MediaType) {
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
        characters(sort: [ROLE, RELEVANCE], perPage: 6) {
          edges {
            role
            node {
              id
              name { userPreferred full native }
              image { large medium }
            }
            voiceActors(language: JAPANESE, sort: [RELEVANCE]) {
              id
              name { userPreferred full native }
              image { large medium }
              languageV2
            }
          }
        }
      }
    }
    """
    with search_core.client(provider) as http:
        response = http.post(
            "https://graphql.anilist.co",
            json={
                "query": graph_query,
                "variables": {
                    "id": anilist_id,
                    "type": anilist_type,
                },
            },
        )
        payload = anilist_payload(response, "AniList 상세 정보를 불러오지 못했습니다")
    return payload.get("data", {}).get("Media") or {}
