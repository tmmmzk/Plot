from __future__ import annotations

from typing import Any

from apps.providers.types import ProviderSearchError, ProviderSearchResult

from .. import http_client, pagination, parsing, types
from ..classification import isbn_identifiers, isbn_keys
from ..models import ProviderConfig


def search_kakao_books(provider: ProviderConfig, query: str, *, page: int = 1) -> types.ProviderSearchResults:
    credentials = provider.get_credentials()
    api_key = credentials.get("api_key") or credentials.get("rest_api_key")
    if not api_key:
        raise ProviderSearchError("Kakao REST API key is required")

    with http_client.client(provider) as http:
        response = http.get(
            "https://dapi.kakao.com/v3/search/book",
            params={"query": query, "size": pagination.max_results(provider), "page": page},
            headers={"Authorization": f"KakaoAK {api_key}"},
        )
        response.raise_for_status()

    results: list[ProviderSearchResult] = []
    payload = response.json()
    items = payload.get("documents", [])
    for item in items:
        provider_id = item.get("isbn") or item.get("url") or item.get("title")
        results.append(
            ProviderSearchResult(
                provider_key=provider.provider_key,
                provider_name=provider.display_name,
                provider_id=provider_id,
                media_type="book",
                title=item.get("title") or "Untitled",
                subtitle=", ".join(item.get("authors") or []),
                year=parsing.year_from_iso_date(item.get("datetime")),
                poster_url=item.get("thumbnail") or "",
                external_url=item.get("url") or "",
                raw=item,
            )
        )
    is_end = payload.get("meta", {}).get("is_end")
    has_more = not is_end if isinstance(is_end, bool) else len(items) >= pagination.max_results(provider)
    info = pagination.search_page_info(provider, page, pagination.max_results(provider), total=payload.get("meta", {}).get("pageable_count"), media_type="book")
    if info["total_pages"] is not None:
        info["total_pages"] = min(info["total_pages"], 50)
    return types.ProviderSearchResults(results, has_more=has_more and page < 50, pagination=[info])


def fetch_kakao_detail(provider: ProviderConfig, provider_id: str) -> dict[str, Any]:
    identifiers = isbn_identifiers(provider_id)
    expected = isbn_keys(provider_id)
    if not identifiers or len(expected) != 1:
        return {}
    credentials = provider.get_credentials()
    api_key = credentials.get("api_key") or credentials.get("rest_api_key")
    if not api_key:
        raise ProviderSearchError("Kakao REST API key is required")
    with http_client.client(provider) as http:
        response = http.get(
            "https://dapi.kakao.com/v3/search/book",
            params={"query": next(iter(expected)), "target": "isbn", "size": 10},
            headers={"Authorization": f"KakaoAK {api_key}"},
        )
        response.raise_for_status()
    payload = response.json()
    if not isinstance(payload, dict) or not isinstance(payload.get("documents"), list):
        raise ProviderSearchError("Kakao book response is missing a documents list")
    items = payload["documents"]
    return next((item for item in items if isinstance(item, dict) and expected == isbn_keys(item.get("isbn"))), {})
