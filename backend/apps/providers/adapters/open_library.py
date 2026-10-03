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


# A work with more authors than this keeps its stored names rather than a truncated list.
MAX_AUTHORS = 20


def _author_names(http, record: dict[str, Any]) -> list[str] | None:
    """Names for the record's author keys, which only search results carry as text.

    None when the record lists no authors field or any author cannot be read, so a partial list never
    replaces the stored one.
    """
    authors = record.get("authors")
    if not isinstance(authors, list) or len(authors) > MAX_AUTHORS:
        return None
    names: list[str] = []
    try:
        for entry in authors:
            # Works nest the key under "author"; editions list it directly.
            ref = entry.get("author") if isinstance(entry, dict) and isinstance(entry.get("author"), dict) else entry
            key = ref.get("key") if isinstance(ref, dict) else None
            if not isinstance(key, str) or not re.fullmatch(r"/authors/OL\d+A", key):
                return None
            response = http.get(f"https://openlibrary.org{key}.json")
            response.raise_for_status()
            name = response.json().get("name")
            if not isinstance(name, str) or not name.strip():
                return None
            if name.strip() not in names:
                names.append(name.strip())
    except (httpx.HTTPError, ValueError, AttributeError):
        return None
    return names


def fetch_open_library_detail(provider: ProviderConfig, provider_id: str) -> dict[str, Any]:
    key = provider_id if provider_id.startswith("/") else f"/{provider_id}"
    if not re.fullmatch(r"/(?:works/OL\d+W|books/OL\d+M)", key):
        return {}
    with http_client.client(provider) as http:
        response = http.get(f"https://openlibrary.org{key}.json")
        response.raise_for_status()
        record = response.json()
        authors = _author_names(http, record) if isinstance(record, dict) else None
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
