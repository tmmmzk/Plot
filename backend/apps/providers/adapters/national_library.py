from __future__ import annotations

from typing import Any

from apps.providers.types import ProviderSearchError, ProviderSearchResult

from .. import http_client, pagination, parsing, types
from ..classification import isbn_identifiers, isbn_keys, page_count
from ..models import ProviderConfig
from ..normalization import national_library_creators


def search_national_library_korea(provider: ProviderConfig, query: str, *, page: int = 1) -> types.ProviderSearchResults:
    cert_key = provider.get_credentials().get("cert_key")
    if not cert_key:
        raise ProviderSearchError("National Library of Korea certification key is required")

    with http_client.client(provider) as http:
        response = http.get(
            "https://www.nl.go.kr/seoji/SearchApi.do",
            params={
                "cert_key": cert_key,
                "result_style": "json",
                "page_no": page,
                "page_size": pagination.max_results(provider),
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
                subtitle=", ".join(national_library_creators(item.get("AUTHOR") or item.get("author"))),
                year=parsing.year_from_compact_date(publish_date.replace("-", "")),
                poster_url=cover if cover.startswith(("http://", "https://")) else "",
                external_url="https://www.nl.go.kr/seoji/",
                total=page_count(item.get("PAGE") or item.get("page")),
                raw=item,
            )
        )
    total = payload.get("TOTAL_COUNT") if isinstance(payload, dict) else None
    has_more = page * pagination.max_results(provider) < int(total) if total is not None else len(items) >= pagination.max_results(provider)
    return types.ProviderSearchResults(results, has_more=has_more, pagination=[
        pagination.search_page_info(provider, page, pagination.max_results(provider), total=total, media_type="book")
    ])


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


def fetch_national_library_detail(provider: ProviderConfig, provider_id: str) -> dict[str, Any]:
    identifiers = isbn_identifiers(provider_id)
    expected = isbn_keys(provider_id)
    if not identifiers or len(expected) != 1:
        return {}
    cert_key = provider.get_credentials().get("cert_key")
    if not cert_key:
        raise ProviderSearchError("National Library of Korea certification key is required")
    with http_client.client(provider) as http:
        response = http.get("https://www.nl.go.kr/seoji/SearchApi.do", params={
            "cert_key": cert_key, "result_style": "json", "page_no": 1,
            "page_size": 10, "isbn": next(iter(expected)),
        })
        response.raise_for_status()
    return next((item for item in _national_library_items(response.json()) if expected == isbn_keys(item.get("EA_ISBN"))), {})
