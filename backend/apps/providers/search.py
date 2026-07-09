from __future__ import annotations

import re
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any

import httpx

from .models import ProviderConfig


class ProviderSearchError(Exception):
    pass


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
    if provider_key == "naver-books":
        if credentials.get("client_id") and credentials.get("client_secret"):
            return ""
        return "Naver client ID and client secret are required"
    if provider_key == "igdb":
        if credentials.get("client_id") and (credentials.get("client_secret") or credentials.get("access_token")):
            return ""
        return "IGDB client ID and client secret are required"
    return ""


def search_enabled_providers(
    query: str,
    media_type: str | None = None,
) -> tuple[list[ProviderSearchResult], list[ProviderSearchProblem]]:
    providers = ProviderConfig.objects.filter(enabled=True).order_by("priority", "display_name")
    results: list[ProviderSearchResult] = []
    problems: list[ProviderSearchProblem] = []

    for provider in providers:
        if "search" not in provider.capabilities:
            continue
        target_types = [media_type] if media_type else list(provider.media_types)
        target_types = [item for item in target_types if item in provider.media_types]
        if not target_types:
            continue

        if missing_required_credentials(provider):
            continue

        try:
            results.extend(search_provider(provider, query, target_types))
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

    return results, problems


def search_provider(
    provider: ProviderConfig,
    query: str,
    media_types: list[str],
) -> list[ProviderSearchResult]:
    query = query.strip()
    if not query:
        raise ProviderSearchError("Query is required")

    if provider.provider_key == "tmdb":
        return search_tmdb(provider, query, media_types)
    if provider.provider_key == "anilist":
        return search_anilist(provider, query, media_types)
    if provider.provider_key == "open-library":
        return search_open_library(provider, query)
    if provider.provider_key == "kakao-books":
        return search_kakao_books(provider, query)
    if provider.provider_key == "naver-books":
        return search_naver_books(provider, query)
    if provider.provider_key == "igdb":
        return search_igdb(provider, query)
    raise ProviderSearchError("No search adapter implemented")


def client(provider: ProviderConfig) -> httpx.Client:
    timeout = float(provider.settings.get("timeout_seconds", 8))
    return httpx.Client(timeout=timeout, follow_redirects=True)


def max_results(provider: ProviderConfig) -> int:
    value = provider.settings.get("max_results", 10)
    try:
        return max(1, min(int(value), 20))
    except (TypeError, ValueError):
        return 10


def search_tmdb(
    provider: ProviderConfig,
    query: str,
    media_types: list[str],
) -> list[ProviderSearchResult]:
    credentials = provider.get_credentials()
    api_key = credentials.get("api_key")
    access_token = credentials.get("access_token") or credentials.get("bearer_token")
    if not api_key and not access_token:
        raise ProviderSearchError("TMDB api_key or access_token is required")

    headers = {"Authorization": f"Bearer {access_token}"} if access_token else {}
    locale = str(provider.settings.get("locale", "ko-KR"))
    results: list[ProviderSearchResult] = []

    with client(provider) as http:
        for media_type in media_types:
            if media_type not in {"movie", "tv"}:
                continue
            params = {
                "query": query,
                "language": locale,
                "include_adult": "false",
                "page": 1,
            }
            if api_key:
                params["api_key"] = api_key
            response = http.get(f"https://api.themoviedb.org/3/search/{media_type}", params=params, headers=headers)
            response.raise_for_status()
            for item in response.json().get("results", [])[: max_results(provider)]:
                date_value = item.get("release_date") if media_type == "movie" else item.get("first_air_date")
                title = item.get("title") if media_type == "movie" else item.get("name")
                original_title = item.get("original_title") if media_type == "movie" else item.get("original_name")
                poster_path = item.get("poster_path") or ""
                results.append(
                    ProviderSearchResult(
                        provider_key=provider.provider_key,
                        provider_name=provider.display_name,
                        provider_id=str(item.get("id")),
                        media_type=media_type,
                        title=title or original_title or "Untitled",
                        subtitle=original_title or "",
                        year=year_from_iso_date(date_value),
                        poster_url=f"https://image.tmdb.org/t/p/w342{poster_path}" if poster_path else "",
                        external_url=f"https://www.themoviedb.org/{media_type}/{item.get('id')}",
                        raw=item,
                    )
                )
    return results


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
                name { userPreferred full native }
                image { large medium }
              }
              voiceActors(language: JAPANESE, sort: [RELEVANCE]) {
                name { userPreferred full native }
                image { large medium }
              }
            }
          }
        }
      }
    }
    """
    results: list[ProviderSearchResult] = []

    with client(provider) as http:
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
                        "perPage": max_results(provider),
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
                        title=title.get("userPreferred") or title.get("romaji") or title.get("english") or "Untitled",
                        subtitle=title.get("native") or "",
                        year=(item.get("startDate") or {}).get("year"),
                        poster_url=(item.get("coverImage") or {}).get("large") or "",
                        external_url=item.get("siteUrl") or "",
                        total=item.get("episodes") if media_type == "anime" else item.get("chapters"),
                        raw=item,
                    )
                )
    return results


def fetch_provider_detail(provider_key: str, provider_id: str, media_type: str) -> dict[str, Any]:
    provider = ProviderConfig.objects.filter(provider_key=provider_key).first()
    if not provider:
        return {}
    if provider.provider_key == "anilist":
        return fetch_anilist_detail(provider, provider_id, media_type)
    return {}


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
        characters(sort: [ROLE, RELEVANCE], perPage: 6) {
          edges {
            role
            node {
              name { userPreferred full native }
              image { large medium }
            }
            voiceActors(language: JAPANESE, sort: [RELEVANCE]) {
              name { userPreferred full native }
              image { large medium }
            }
          }
        }
      }
    }
    """
    with client(provider) as http:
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


def search_open_library(provider: ProviderConfig, query: str) -> list[ProviderSearchResult]:
    fields = "key,title,author_name,first_publish_year,cover_i,edition_count"
    params = {"q": query, "limit": max_results(provider), "fields": fields}
    with client(provider) as http:
        response = http.get("https://openlibrary.org/search.json", params=params)
        response.raise_for_status()
    results: list[ProviderSearchResult] = []
    for item in response.json().get("docs", []):
        key = item.get("key") or ""
        cover_id = item.get("cover_i")
        authors = ", ".join(item.get("author_name", [])[:3])
        results.append(
            ProviderSearchResult(
                provider_key=provider.provider_key,
                provider_name=provider.display_name,
                provider_id=key,
                media_type="book",
                title=item.get("title") or "Untitled",
                subtitle=authors,
                year=item.get("first_publish_year"),
                poster_url=f"https://covers.openlibrary.org/b/id/{cover_id}-M.jpg" if cover_id else "",
                external_url=f"https://openlibrary.org{key}" if key else "",
                raw=item,
            )
        )
    return results


def search_kakao_books(provider: ProviderConfig, query: str) -> list[ProviderSearchResult]:
    credentials = provider.get_credentials()
    api_key = credentials.get("api_key") or credentials.get("rest_api_key")
    if not api_key:
        raise ProviderSearchError("Kakao REST API key is required")

    with client(provider) as http:
        response = http.get(
            "https://dapi.kakao.com/v3/search/book",
            params={"query": query, "size": max_results(provider)},
            headers={"Authorization": f"KakaoAK {api_key}"},
        )
        response.raise_for_status()

    results: list[ProviderSearchResult] = []
    for item in response.json().get("documents", []):
        provider_id = item.get("isbn") or item.get("url") or item.get("title")
        results.append(
            ProviderSearchResult(
                provider_key=provider.provider_key,
                provider_name=provider.display_name,
                provider_id=provider_id,
                media_type="book",
                title=item.get("title") or "Untitled",
                subtitle=", ".join(item.get("authors") or []),
                year=year_from_iso_date(item.get("datetime")),
                poster_url=item.get("thumbnail") or "",
                external_url=item.get("url") or "",
                raw=item,
            )
        )
    return results


def search_naver_books(provider: ProviderConfig, query: str) -> list[ProviderSearchResult]:
    credentials = provider.get_credentials()
    client_id = credentials.get("client_id")
    client_secret = credentials.get("client_secret")
    if not client_id or not client_secret:
        raise ProviderSearchError("Naver client_id and client_secret are required")

    with client(provider) as http:
        response = http.get(
            "https://openapi.naver.com/v1/search/book.json",
            params={"query": query, "display": max_results(provider)},
            headers={
                "X-Naver-Client-Id": client_id,
                "X-Naver-Client-Secret": client_secret,
            },
        )
        response.raise_for_status()

    results: list[ProviderSearchResult] = []
    for item in response.json().get("items", []):
        provider_id = item.get("isbn") or item.get("link") or item.get("title")
        results.append(
            ProviderSearchResult(
                provider_key=provider.provider_key,
                provider_name=provider.display_name,
                provider_id=provider_id,
                media_type="book",
                title=strip_html(item.get("title") or "Untitled"),
                subtitle=strip_html(item.get("author") or ""),
                year=year_from_naver_date(item.get("pubdate")),
                poster_url=item.get("image") or "",
                external_url=item.get("link") or "",
                raw=item,
            )
        )
    return results


def search_igdb(provider: ProviderConfig, query: str) -> list[ProviderSearchResult]:
    credentials = provider.get_credentials()
    client_id = credentials.get("client_id")
    client_secret = credentials.get("client_secret")
    access_token = credentials.get("access_token")
    if not client_id:
        raise ProviderSearchError("IGDB client_id is required")
    if not access_token:
        if not client_secret:
            raise ProviderSearchError("IGDB client_secret or access_token is required")
        access_token = fetch_igdb_token(provider, client_id, client_secret)

    body = (
        f'search "{escape_apicalypse(query)}"; '
        "fields name,first_release_date,cover.image_id,url,platforms.name; "
        f"limit {max_results(provider)};"
    )
    with client(provider) as http:
        response = http.post(
            "https://api.igdb.com/v4/games",
            content=body,
            headers={
                "Client-ID": client_id,
                "Authorization": f"Bearer {access_token}",
                "Accept": "application/json",
            },
        )
        response.raise_for_status()

    results: list[ProviderSearchResult] = []
    for item in response.json():
        cover = item.get("cover") or {}
        image_id = cover.get("image_id")
        platforms = ", ".join(platform.get("name", "") for platform in item.get("platforms", [])[:3])
        results.append(
            ProviderSearchResult(
                provider_key=provider.provider_key,
                provider_name=provider.display_name,
                provider_id=str(item.get("id")),
                media_type="game",
                title=item.get("name") or "Untitled",
                subtitle=platforms,
                year=year_from_timestamp(item.get("first_release_date")),
                poster_url=f"https://images.igdb.com/igdb/image/upload/t_cover_big/{image_id}.jpg" if image_id else "",
                external_url=item.get("url") or "",
                raw=item,
            )
        )
    return results


def fetch_igdb_token(provider: ProviderConfig, client_id: str, client_secret: str) -> str:
    with client(provider) as http:
        response = http.post(
            "https://id.twitch.tv/oauth2/token",
            params={
                "client_id": client_id,
                "client_secret": client_secret,
                "grant_type": "client_credentials",
            },
        )
        response.raise_for_status()
    token = response.json().get("access_token")
    if not token:
        raise ProviderSearchError("IGDB token response did not include access_token")
    return token


def year_from_iso_date(value: str | None) -> int | None:
    if not value:
        return None
    try:
        return int(value[:4])
    except (TypeError, ValueError):
        return None


def year_from_naver_date(value: str | None) -> int | None:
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
