from __future__ import annotations

from typing import Any

from .. import search as search_core
from ..models import ProviderConfig
from ..search import ProviderSearchError, ProviderSearchResult


def search_anilist(
    provider: ProviderConfig,
    query: str,
    media_types: list[str],
) -> list[ProviderSearchResult]:
    graph_query = """
    query ($search: String, $type: MediaType, $perPage: Int) {
      Page(page: 1, perPage: $perPage) {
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
                    },
                },
            )
            response.raise_for_status()
            payload = response.json()
            if "errors" in payload:
                raise ProviderSearchError(payload["errors"][0].get("message", "AniList query failed"))
            for item in payload.get("data", {}).get("Page", {}).get("media", []):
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
        response.raise_for_status()
        payload = response.json()
    if "errors" in payload:
        raise ProviderSearchError(payload["errors"][0].get("message", "AniList detail query failed"))
    return payload.get("data", {}).get("Media") or {}
