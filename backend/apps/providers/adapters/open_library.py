from __future__ import annotations

from typing import Any

from .. import search as search_core
from ..models import ProviderConfig
from ..search import ProviderSearchError, ProviderSearchResult

import re


def search_open_library(provider: ProviderConfig, query: str, *, page: int = 1) -> search_core.ProviderSearchResults:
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
    params = {"q": query, "limit": search_core.max_results(provider), "fields": fields, "lang": locale, "page": page}
    with search_core.client(provider) as http:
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
                total=item.get("number_of_pages_median"),
                raw=item,
            )
        )
    total = payload.get("numFound", payload.get("num_found"))
    has_more = page * search_core.max_results(provider) < int(total) if total is not None else len(items) >= search_core.max_results(provider)
    return search_core.ProviderSearchResults(results, has_more=has_more, pagination=[
        search_core.search_page_info(provider, page, search_core.max_results(provider), total=total, media_type="book")
    ])


def fetch_open_library_detail(provider: ProviderConfig, provider_id: str) -> dict[str, Any]:
    key = provider_id if provider_id.startswith("/") else f"/{provider_id}"
    if not re.fullmatch(r"/(?:works/OL\d+W|books/OL\d+M)", key):
        return {}
    with search_core.client(provider) as http:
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
        codes = {str(item.get("key") or "").rsplit("/", 1)[-1] for item in languages if isinstance(item, dict)}
        return (
            int(preferred_code in codes),
            int(bool(edition.get("number_of_pages"))),
            int(bool(edition.get("covers"))),
        )

    candidates = [item for item in editions if isinstance(item, dict)]
    edition = max(candidates, key=edition_rank, default={})
    return {"_work": record, "_edition": edition}
