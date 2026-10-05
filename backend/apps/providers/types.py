from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any


class ProviderSearchError(Exception):
    pass


class ProviderUnavailableError(ProviderSearchError):
    pass


class SearchCacheError(Exception):
    pass


class SearchCacheRateLimitError(Exception):
    pass


def item_summary(
    *,
    provider: str,
    provider_id: str,
    url: str,
    title: str,
    original_title: str | None,
    media_type: str,
    release_year: int | None,
    poster_url: str,
) -> dict[str, Any]:
    """How every response that points at a work names it (ItemSummaryOut)."""
    return {
        "title": title,
        "original_title": original_title,
        "media_type": media_type,
        "release_year": release_year,
        "source": {"provider": provider, "id": provider_id, "url": url},
        "images": {"poster": {"url": poster_url}},
    }


@dataclass
class ProviderSearchResult:
    provider_key: str
    provider_name: str
    provider_id: str
    media_type: str
    title: str
    original_title: str | None = None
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


@dataclass
class ProviderSearchResults:
    results: list[ProviderSearchResult] = field(default_factory=list)
    has_more: bool = False
    pagination: list[dict[str, Any]] = field(default_factory=list)
