from __future__ import annotations

from typing import Any

from .. import search as search_core
from ..models import ProviderConfig
from ..search import ProviderSearchError, ProviderSearchResult
from ..classification import isbn_identifiers, isbn_keys


def search_kakao_books(provider: ProviderConfig, query: str) -> list[ProviderSearchResult]:
    credentials = provider.get_credentials()
    api_key = credentials.get("api_key") or credentials.get("rest_api_key")
    if not api_key:
        raise ProviderSearchError("Kakao REST API key is required")

    with search_core.client(provider) as http:
        response = http.get(
            "https://dapi.kakao.com/v3/search/book",
            params={"query": query, "size": search_core.max_results(provider)},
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
                year=search_core.year_from_iso_date(item.get("datetime")),
                poster_url=item.get("thumbnail") or "",
                external_url=item.get("url") or "",
                raw=item,
            )
        )
    return results


def fetch_kakao_detail(provider: ProviderConfig, provider_id: str) -> dict[str, Any]:
    identifiers = isbn_identifiers(provider_id)
    expected = isbn_keys(provider_id)
    if not identifiers or len(expected) != 1:
        return {}
    credentials = provider.get_credentials()
    api_key = credentials.get("api_key") or credentials.get("rest_api_key")
    if not api_key:
        raise ProviderSearchError("Kakao REST API key is required")
    with search_core.client(provider) as http:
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
