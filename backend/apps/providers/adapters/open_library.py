from __future__ import annotations

import re
from typing import Any

import httpx

from apps.providers.types import ProviderSearchResult

from .. import http_client, parsing, types
from ..models import ProviderConfig


def search_open_library(provider: ProviderConfig, query: str, *, page: int = 1) -> types.ProviderSearchResults:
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
    params = {"q": query, "limit": parsing.max_results(provider), "fields": fields, "lang": locale, "page": page}
    with http_client.client(provider) as http:
        response = http.get("https://openlibrary.org/search.json", params=params)
        response.raise_for_status()
    results: list[ProviderSearchResult] = []
    payload = response.json()
    items = payload.get("docs", [])
    for item in items:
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
                total=None,
                raw=item,
            )
        )
    total = payload.get("numFound", payload.get("num_found"))
    has_more = page * parsing.max_results(provider) < int(total) if total is not None else len(items) >= parsing.max_results(provider)
    return types.ProviderSearchResults(results, has_more=has_more, pagination=[
        parsing.search_page_info(provider, page, parsing.max_results(provider), total=total, media_type="book")
    ])


def _author_names(http, key: str) -> list[str] | None:
    """The search index's author names for a work or edition, which detail records only hold as keys.

    One search request gives the same names search results show. None when it fails or does not find the
    record, so a lookup problem never clears the stored names.
    """
    field = "key" if key.startswith("/works/") else "edition_key"
    value = key if field == "key" else key.rsplit("/", 1)[-1]
    try:
        response = http.get("https://openlibrary.org/search.json", params={"q": f"{field}:{value}", "fields": "key,author_name", "limit": 1})
        response.raise_for_status()
        docs = response.json().get("docs")
    except (httpx.HTTPError, ValueError, AttributeError):
        return None
    if not isinstance(docs, list) or len(docs) != 1 or not isinstance(docs[0], dict):
        return None
    if field == "key" and docs[0].get("key") != key:
        return None
    names = docs[0].get("author_name", [])
    return names if isinstance(names, list) and all(isinstance(name, str) for name in names) else None


def fetch_open_library_detail(provider: ProviderConfig, provider_id: str) -> dict[str, Any]:
    key = provider_id if provider_id.startswith("/") else f"/{provider_id}"
    if not re.fullmatch(r"/(?:works/OL\d+W|books/OL\d+M)", key):
        return {}
    with http_client.client(provider) as http:
        response = http.get(f"https://openlibrary.org{key}.json")
        response.raise_for_status()
        record = response.json()
        authors = _author_names(http, key)
        if key.startswith("/books/"):
            return {"_edition": record, **({"author_name": authors} if authors is not None else {})}
        editions_response = http.get(f"https://openlibrary.org{key}/editions.json", params={"limit": 50})
        editions_response.raise_for_status()
        editions = editions_response.json().get("entries", [])

    preferred = str(provider.settings.get("locale", "en")).split("-", 1)[0]
    language_codes = {"en": "eng", "ko": "kor", "ja": "jpn"}
    preferred_code = language_codes.get(preferred, preferred)

    def edition_rank(edition: dict[str, Any]) -> tuple[int, int, int]:
        languages = edition.get("languages") if isinstance(edition.get("languages"), list) else []
        codes = {str(item.get("key") or "").rsplit("/", 1)[-1] for item in languages if isinstance(item, dict)}
        return (
            int(preferred_code in codes),
            int(bool(edition.get("number_of_pages"))),
            int(bool(edition.get("covers"))),
        )

    candidates = [item for item in editions if isinstance(item, dict)]
    edition = max(candidates, key=edition_rank, default={})
    return {"_work": record, "_edition": edition, **({"author_name": authors} if authors is not None else {})}
