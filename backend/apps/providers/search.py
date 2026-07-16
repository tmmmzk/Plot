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
from .normalization import clean_localized_title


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
    if provider_key == "national-library-korea":
        if credentials.get("cert_key"):
            return ""
        return "National Library of Korea certification key is required"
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
) -> tuple[list[ProviderSearchResult], list[ProviderSearchProblem]]:
    query = normalize_search_query(query)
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
            results.extend(
                search_provider_cached(
                    provider,
                    query,
                    target_types,
                    cache_namespace=cache_namespace,
                )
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

    return results, problems


def search_provider(
    provider: ProviderConfig,
    query: str,
    media_types: list[str],
) -> list[ProviderSearchResult]:
    query = normalize_search_query(query)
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
    if provider.provider_key == "national-library-korea":
        return search_national_library_korea(provider, query)
    if provider.provider_key == "igdb":
        return search_igdb(provider, query)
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
) -> list[ProviderSearchResult]:
    normalized_query = normalize_search_query(query)
    locale = str(provider.settings.get("locale", "")).strip()
    key = _cache_key(
        "provider-search",
        cache_namespace,
        provider.provider_key,
        provider.updated_at.isoformat(),
        normalized_query.casefold(),
        sorted(set(media_types)),
        locale,
    )
    cached = _cache_get(key)
    if isinstance(cached, list):
        return [ProviderSearchResult(**item) for item in cached if isinstance(item, dict)]
    results = search_provider(provider, normalized_query, media_types)
    _cache_set(
        key,
        [result.__dict__ for result in results],
        int(getattr(settings, "PLOT_SEARCH_CACHE_SECONDS", 86_400)),
    )
    return results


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
    api_key, access_token = _tmdb_credentials(provider)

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
            response = _tmdb_get(
                http,
                f"https://api.themoviedb.org/3/search/{media_type}",
                params=params,
                headers=headers,
            )
            for item in response.json().get("results", [])[: max_results(provider)]:
                results.append(_tmdb_search_result(provider, media_type, item))
    return results


def _tmdb_credentials(provider: ProviderConfig) -> tuple[str | None, str | None]:
    credentials = provider.get_credentials()
    api_key = credentials.get("api_key")
    access_token = credentials.get("access_token") or credentials.get("bearer_token")
    if not api_key and not access_token:
        raise ProviderSearchError("TMDB api_key or access_token is required")
    return api_key, access_token


def _tmdb_get(
    http: httpx.Client,
    url: str,
    *,
    params: dict[str, Any],
    headers: dict[str, str],
) -> httpx.Response:
    last_transport_error: httpx.TransportError | None = None
    for attempt in range(TMDB_REQUEST_ATTEMPTS):
        try:
            response = http.get(url, params=params, headers=headers)
            status_code = int(getattr(response, "status_code", 200))
            if status_code in {500, 502, 503, 504} and attempt + 1 < TMDB_REQUEST_ATTEMPTS:
                continue
            response.raise_for_status()
            return response
        except httpx.TransportError as exc:
            last_transport_error = exc
            if attempt + 1 >= TMDB_REQUEST_ATTEMPTS:
                raise
    assert last_transport_error is not None
    raise last_transport_error


def _tmdb_search_result(
    provider: ProviderConfig,
    media_type: str,
    item: dict[str, Any],
) -> ProviderSearchResult:
    date_value = item.get("release_date") if media_type == "movie" else item.get("first_air_date")
    title = item.get("title") if media_type == "movie" else item.get("name")
    original_title = item.get("original_title") if media_type == "movie" else item.get("original_name")
    title = clean_localized_title(title, original_title)
    poster_path = item.get("poster_path") or ""
    return ProviderSearchResult(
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


def popular_tmdb(
    provider: ProviderConfig,
    media_types: list[str],
    *,
    limit: int = 30,
) -> list[ProviderSearchResult]:
    requested_types = list(dict.fromkeys(item for item in media_types if item in {"movie", "tv"}))
    if not requested_types:
        raise ProviderSearchError("Movie or TV media type is required")
    limit = max(1, min(int(limit), 30))
    api_key, access_token = _tmdb_credentials(provider)
    headers = {"Authorization": f"Bearer {access_token}"} if access_token else {}
    locale = str(provider.settings.get("locale", "ko-KR"))
    base_quota, remainder = divmod(limit, len(requested_types))
    quotas = {
        media_type: base_quota + (1 if index < remainder else 0)
        for index, media_type in enumerate(requested_types)
    }
    ranked: dict[str, list[ProviderSearchResult]] = {media_type: [] for media_type in requested_types}

    with client(provider) as http:
        for media_type in requested_types:
            seen_ids: set[str] = set()
            page = 1
            while len(ranked[media_type]) < quotas[media_type] and page <= 5:
                params: dict[str, Any] = {"language": locale, "page": page}
                if api_key:
                    params["api_key"] = api_key
                response = _tmdb_get(
                    http,
                    f"https://api.themoviedb.org/3/{media_type}/popular",
                    params=params,
                    headers=headers,
                )
                items = response.json().get("results", [])
                if not isinstance(items, list) or not items:
                    break
                for item in items:
                    if not isinstance(item, dict) or item.get("adult") is True or not item.get("poster_path"):
                        continue
                    result = _tmdb_search_result(provider, media_type, item)
                    if result.provider_id in seen_ids:
                        continue
                    seen_ids.add(result.provider_id)
                    ranked[media_type].append(result)
                    if len(ranked[media_type]) >= quotas[media_type]:
                        break
                page += 1

    results: list[ProviderSearchResult] = []
    for index in range(max((len(items) for items in ranked.values()), default=0)):
        for media_type in requested_types:
            if index < len(ranked[media_type]):
                results.append(ranked[media_type][index])
    return results[:limit]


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
        "v2",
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
    else:
        detail = {}
    if detail:
        _cache_set(
            key,
            detail,
            detail_cache_ttl(provider.provider_key, media_type, detail),
        )
    return detail


def _tmdb_auth(provider: ProviderConfig) -> tuple[dict[str, str], dict[str, Any]]:
    credentials = provider.get_credentials()
    api_key = credentials.get("api_key")
    access_token = credentials.get("access_token") or credentials.get("bearer_token")
    if not api_key and not access_token:
        raise ProviderSearchError("TMDB api_key or access_token is required")
    headers = {"Authorization": f"Bearer {access_token}"} if access_token else {}
    params: dict[str, Any] = {}
    if api_key:
        params["api_key"] = api_key
    return headers, params


def fetch_tmdb_detail(provider: ProviderConfig, provider_id: str, media_type: str) -> dict[str, Any]:
    if media_type not in {"movie", "tv"} or not provider_id.isdigit():
        return {}
    headers, auth_params = _tmdb_auth(provider)
    locale = str(provider.settings.get("locale", "ko-KR"))
    params = {
        **auth_params,
        "language": locale,
        "append_to_response": "aggregate_credits" if media_type == "tv" else "credits",
    }
    with client(provider) as http:
        response = http.get(f"https://api.themoviedb.org/3/{media_type}/{provider_id}", params=params, headers=headers)
        response.raise_for_status()
        detail = response.json()
        fallback_locale = str(provider.settings.get("fallback_locale", "en-US"))
        if fallback_locale and fallback_locale != locale and not detail.get("overview"):
            fallback_response = http.get(
                f"https://api.themoviedb.org/3/{media_type}/{provider_id}",
                params={**auth_params, "language": fallback_locale},
                headers=headers,
            )
            fallback_response.raise_for_status()
            fallback = fallback_response.json()
            for field in ("overview", "tagline"):
                detail[field] = detail.get(field) or fallback.get(field)
    return detail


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
    fields = ",".join(
        (
            "key",
            "title",
            "author_name",
            "first_publish_year",
            "cover_i",
            "edition_count",
            "number_of_pages_median",
            "publisher",
            "publish_date",
            "isbn",
            "subject",
            "first_sentence",
        )
    )
    locale = str(provider.settings.get("locale", "en")).split("-", 1)[0]
    params = {"q": query, "limit": max_results(provider), "fields": fields, "lang": locale}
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
                poster_url=f"https://covers.openlibrary.org/b/id/{cover_id}-L.jpg" if cover_id else "",
                external_url=f"https://openlibrary.org{key}" if key else "",
                total=item.get("number_of_pages_median"),
                raw=item,
            )
        )
    return results


def fetch_open_library_detail(provider: ProviderConfig, provider_id: str) -> dict[str, Any]:
    key = provider_id if provider_id.startswith("/") else f"/{provider_id}"
    if not re.fullmatch(r"/(?:works/OL\d+W|books/OL\d+M)", key):
        return {}
    with client(provider) as http:
        response = http.get(f"https://openlibrary.org{key}.json")
        response.raise_for_status()
        record = response.json()
        if key.startswith("/books/"):
            return {"_edition": record}
        editions_response = http.get(f"https://openlibrary.org{key}/editions.json", params={"limit": 50})
        editions_response.raise_for_status()
        editions = editions_response.json().get("entries", [])

    preferred = str(provider.settings.get("locale", "en")).split("-", 1)[0]
    language_codes = {"en": "eng", "ko": "kor", "ja": "jpn"}
    preferred_code = language_codes.get(preferred, preferred)

    def edition_rank(edition: dict[str, Any]) -> tuple[int, int, int]:
        languages = edition.get("languages") if isinstance(edition.get("languages"), list) else []
        codes = {
            str(item.get("key") or "").rsplit("/", 1)[-1]
            for item in languages
            if isinstance(item, dict)
        }
        return (
            int(preferred_code in codes),
            int(bool(edition.get("number_of_pages"))),
            int(bool(edition.get("covers"))),
        )

    candidates = [item for item in editions if isinstance(item, dict)]
    edition = max(candidates, key=edition_rank, default={})
    return {"_work": record, "_edition": edition}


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


def search_national_library_korea(provider: ProviderConfig, query: str) -> list[ProviderSearchResult]:
    cert_key = provider.get_credentials().get("cert_key")
    if not cert_key:
        raise ProviderSearchError("National Library of Korea certification key is required")

    with client(provider) as http:
        response = http.get(
            "https://www.nl.go.kr/seoji/SearchApi.do",
            params={
                "cert_key": cert_key,
                "result_style": "json",
                "page_no": 1,
                "page_size": max_results(provider),
                "title": query,
            },
        )
        response.raise_for_status()
    payload = response.json()
    items = _national_library_items(payload)
    results: list[ProviderSearchResult] = []
    for item in items:
        title = str(item.get("TITLE") or item.get("title") or "").strip()
        if not title:
            continue
        isbn = str(item.get("EA_ISBN") or item.get("isbn") or "").strip()
        control_no = str(item.get("CONTROL_NO") or item.get("control_no") or "").strip()
        cover = str(item.get("TITLE_URL") or item.get("title_url") or "").strip()
        publish_date = str(item.get("PUBLISH_PREDATE") or item.get("publish_predate") or "").strip()
        results.append(
            ProviderSearchResult(
                provider_key=provider.provider_key,
                provider_name=provider.display_name,
                provider_id=isbn or control_no or title,
                media_type="book",
                title=title,
                subtitle=str(item.get("AUTHOR") or item.get("author") or "").strip(),
                year=year_from_naver_date(publish_date.replace("-", "")),
                poster_url=cover if cover.startswith(("http://", "https://")) else "",
                external_url="https://www.nl.go.kr/seoji/",
                total=first_positive_int(item.get("PAGE") or item.get("page"), 0) or None,
                raw=item,
            )
        )
    return results


def _national_library_items(payload: Any) -> list[dict[str, Any]]:
    if isinstance(payload, list):
        return [item for item in payload if isinstance(item, dict)]
    if not isinstance(payload, dict):
        return []
    for key in ("docs", "items", "data", "result", "results"):
        value = payload.get(key)
        if isinstance(value, list):
            return [item for item in value if isinstance(item, dict)]
        if isinstance(value, dict):
            nested = _national_library_items(value)
            if nested:
                return nested
    return []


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


def fetch_igdb_detail(provider: ProviderConfig, provider_id: str) -> dict[str, Any]:
    if not provider_id.isdigit():
        return {}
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
    fields = ",".join(
        (
            "name",
            "summary",
            "storyline",
            "first_release_date",
            "cover.image_id",
            "artworks.image_id",
            "screenshots.image_id",
            "genres.name",
            "themes.name",
            "platforms.name",
            "involved_companies.developer",
            "involved_companies.publisher",
            "involved_companies.company.name",
            "total_rating",
            "rating",
            "url",
            "game_status.status",
            "game_type.type",
            "collections.name",
            "franchises.name",
            "version_parent",
            "version_title",
        )
    )
    headers = {
        "Client-ID": client_id,
        "Authorization": f"Bearer {access_token}",
        "Accept": "application/json",
    }
    with client(provider) as http:
        response = http.post(
            "https://api.igdb.com/v4/games",
            content=f"fields {fields}; where id = {provider_id}; limit 1;",
            headers=headers,
        )
        response.raise_for_status()
        time_response = http.post(
            "https://api.igdb.com/v4/game_time_to_beats",
            content=f"fields hastily,normally,completely,count; where game_id = {provider_id}; limit 1;",
            headers=headers,
        )
        time_response.raise_for_status()
    results = response.json()
    if not results:
        return {}
    detail = results[0]
    time_results = time_response.json()
    if time_results:
        detail["_time_to_beat"] = time_results[0]
    if detail.get("first_release_date"):
        detail["release_date_text"] = datetime.fromtimestamp(detail["first_release_date"], tz=timezone.utc).date().isoformat()
    return detail


def fetch_igdb_token(provider: ProviderConfig, client_id: str, client_secret: str) -> str:
    key = _cache_key("igdb-token", client_id)
    cached = _cache_get(key)
    if isinstance(cached, str) and cached:
        return cached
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
    payload = response.json()
    token = payload.get("access_token")
    if not token:
        raise ProviderSearchError("IGDB token response did not include access_token")
    expires_in = max(60, first_positive_int(payload.get("expires_in"), 3600) - 60)
    _cache_set(key, token, expires_in)
    return token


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
