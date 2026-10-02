from __future__ import annotations

from typing import Any

from apps.providers.titles import original_title as source_original_title

import httpx

from apps.providers.types import ProviderSearchError, ProviderSearchResult

from .. import http_client, parsing, types
from ..models import ProviderConfig
from ..normalization import clean_localized_title

TMDB_REQUEST_ATTEMPTS = 2


def search_tmdb(
    provider: ProviderConfig,
    query: str,
    media_types: list[str],
    *, page: int = 1,
) -> types.ProviderSearchResults:
    api_key, access_token = _tmdb_credentials(provider)

    headers = {"Authorization": f"Bearer {access_token}"} if access_token else {}
    locale = str(provider.settings.get("locale", "ko-KR"))
    results: list[ProviderSearchResult] = []
    has_more = False
    pagination = []

    with http_client.client(provider) as http:
        for media_type in media_types:
            if media_type not in {"movie", "tv"}:
                continue
            params = {
                "query": query,
                "language": locale,
                "include_adult": "false",
                "page": page,
            }
            if api_key:
                params["api_key"] = api_key
            response = _tmdb_get(
                http,
                f"https://api.themoviedb.org/3/search/{media_type}",
                params=params,
                headers=headers,
            )
            payload = response.json()
            items = payload.get("results", [])
            info = parsing.search_page_info(provider, page, 20, total=payload.get("total_results"), total_pages=payload.get("total_pages"), media_type=media_type)
            if info["total_pages"] is not None:
                info["total_pages"] = min(info["total_pages"], 500)
            pagination.append(info)
            has_more = has_more or (page < min(int(payload["total_pages"]), 500) if payload.get("total_pages") is not None else len(items) >= 20 and page < 500)
            for item in items:
                results.append(_tmdb_search_result(provider, media_type, item))
    return types.ProviderSearchResults(results, has_more=has_more, pagination=pagination)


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
        original_title=source_original_title(provider.provider_key, media_type, item),
        year=parsing.year_from_iso_date(date_value),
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
        media_type: base_quota + (1 if index < remainder else 0) for index, media_type in enumerate(requested_types)
    }
    ranked: dict[str, list[ProviderSearchResult]] = {media_type: [] for media_type in requested_types}

    with http_client.client(provider) as http:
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


TMDB_DISCOVER_ENDPOINTS = {
    ("movie", "trending"): "/trending/movie/week",
    ("movie", "now_playing"): "/movie/now_playing",
    ("movie", "upcoming"): "/movie/upcoming",
    ("tv", "trending"): "/trending/tv/week",
    ("tv", "on_the_air"): "/tv/on_the_air",
    ("tv", "popular"): "/tv/popular",
}


def discover_tmdb_section(
    provider: ProviderConfig,
    media_type: str,
    section_key: str,
    *,
    limit: int = 20,
) -> list[ProviderSearchResult]:
    endpoint = TMDB_DISCOVER_ENDPOINTS.get((media_type, section_key))
    if not endpoint:
        raise ProviderSearchError("Unsupported TMDB discovery section")

    api_key, access_token = _tmdb_credentials(provider)
    headers = {"Authorization": f"Bearer {access_token}"} if access_token else {}
    params: dict[str, Any] = {
        "language": str(provider.settings.get("locale", "ko-KR")),
        "page": 1,
    }
    if api_key:
        params["api_key"] = api_key
    if media_type == "movie" and section_key in {"now_playing", "upcoming"}:
        params["region"] = str(provider.settings.get("region", "KR"))
    if media_type == "tv" and section_key == "on_the_air":
        params["timezone"] = str(provider.settings.get("timezone", "Asia/Seoul"))

    with http_client.client(provider) as http:
        response = _tmdb_get(
            http,
            f"https://api.themoviedb.org/3{endpoint}",
            params=params,
            headers=headers,
        )
        items = response.json().get("results", [])

    results: list[ProviderSearchResult] = []
    seen_ids: set[str] = set()
    for item in items if isinstance(items, list) else []:
        if not isinstance(item, dict) or item.get("adult") is True or not item.get("poster_path"):
            continue
        result = _tmdb_search_result(provider, media_type, item)
        if result.provider_id in seen_ids:
            continue
        seen_ids.add(result.provider_id)
        results.append(result)
        if len(results) >= limit:
            break
    return results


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
    with http_client.client(provider) as http:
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
