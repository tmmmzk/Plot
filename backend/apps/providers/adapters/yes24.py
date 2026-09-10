from __future__ import annotations

from typing import Any

import httpx

from .. import search as search_core
from ..models import ProviderConfig
from ..search import ProviderSearchError, ProviderSearchResult


YES24_GOODS_BASE_URL = "https://apis.yes24.com/v1/goods"


def _api_key(provider: ProviderConfig) -> str:
    api_key = str(provider.get_credentials().get("api_key") or "").strip()
    if not api_key:
        raise ProviderSearchError("YES24 API key is required")
    return api_key


def _items(payload: Any) -> list[dict[str, Any]]:
    if not isinstance(payload, dict):
        return []
    if payload.get("success") is False:
        message = str(payload.get("message") or "YES24 request failed").strip()
        raise ProviderSearchError(message)
    data = payload.get("data") if isinstance(payload.get("data"), dict) else {}
    items = data.get("items") if isinstance(data.get("items"), list) else []
    return [item for item in items if isinstance(item, dict)]


def search_yes24_books(provider: ProviderConfig, query: str, *, page: int = 1) -> search_core.ProviderSearchResults:
    with search_core.client(provider) as http:
        response = http.get(
            f"{YES24_GOODS_BASE_URL}/itemList",
            params={
                "query": query,
                "category": "BOOK",
                "page": page,
                "pageSize": search_core.max_results(provider),
                "detail": "Y",
            },
            headers={"X-Api-Key": _api_key(provider)},
        )
        try:
            response.raise_for_status()
        except httpx.HTTPStatusError:
            if response.status_code == 404:
                try:
                    payload = response.json()
                except ValueError:
                    payload = None
                if isinstance(payload, dict) and payload.get("errorCode") == "SEARCH_001":
                    return search_core.ProviderSearchResults(pagination=[
                        search_core.search_page_info(
                            provider, page, search_core.max_results(provider), total=0, media_type="book"
                        )
                    ])
            raise

    results: list[ProviderSearchResult] = []
    payload = response.json()
    items = _items(payload)
    for item in items:
        provider_id = str(item.get("itemId") or "").strip()
        title = str(item.get("title") or "").strip()
        if not provider_id or not title:
            continue
        results.append(
            ProviderSearchResult(
                provider_key=provider.provider_key,
                provider_name=provider.display_name,
                provider_id=provider_id,
                media_type="book",
                title=title,
                subtitle=str(item.get("author") or "").strip(),
                year=search_core.year_from_iso_date(item.get("publishDate")),
                poster_url=str(item.get("cover") or "").strip(),
                external_url=str(item.get("link") or "").strip(),
                total=search_core.first_positive_int(item.get("pages"), 0) or None,
                raw=item,
            )
        )
    total = payload.get("data", {}).get("totalCount")
    has_more = page * search_core.max_results(provider) < int(total) if total is not None else len(items) >= search_core.max_results(provider)
    return search_core.ProviderSearchResults(results, has_more=has_more, pagination=[
        search_core.search_page_info(provider, page, search_core.max_results(provider), total=total, media_type="book")
    ])


def fetch_yes24_detail(provider: ProviderConfig, provider_id: str) -> dict[str, Any]:
    with search_core.client(provider) as http:
        response = http.get(
            f"{YES24_GOODS_BASE_URL}/itemDetail",
            params={"searchType": "ItemId", "query": provider_id, "detail": "Y"},
            headers={"X-Api-Key": _api_key(provider)},
        )
        response.raise_for_status()
    return next(iter(_items(response.json())), {})
