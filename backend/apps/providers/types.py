from __future__ import annotations

import re
from dataclasses import dataclass, field
from datetime import date
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator


class ProviderSearchError(Exception):
    pass


class ProviderUnavailableError(ProviderSearchError):
    pass


class ProviderThrottledError(ProviderUnavailableError):
    """The provider asked to be left alone until `retry_at` (a Unix time)."""

    def __init__(self, message: str, retry_at: float):
        super().__init__(message)
        self.retry_at = retry_at


class SearchCacheError(Exception):
    pass


class SearchCacheRateLimitError(Exception):
    pass


class PartialDate(BaseModel):
    """A date known as far as its source tells it: a publication's, a season's, or a person's birthday,
    which may have no year (ISO `--MM-DD`)."""
    model_config = ConfigDict(extra="forbid", strict=True)

    value: str = Field(min_length=1, max_length=512)
    precision: Literal["year", "month", "day", "month_day", "text"]
    basis: Literal["reported", "scheduled", "legacy"] = "reported"

    @model_validator(mode="after")
    def valid_calendar(self):
        patterns = {"year": r"\d{4}", "month": r"\d{4}-\d{2}", "day": r"\d{4}-\d{2}-\d{2}", "month_day": r"--\d{2}-\d{2}"}
        if self.precision != "text":
            if not re.fullmatch(patterns[self.precision], self.value):
                raise ValueError("Invalid date precision")
            # A leap year, so that a birthday on February 29 is a day.
            date.fromisoformat({"year": f"{self.value}-01-01", "month": f"{self.value}-01", "day": self.value,
                                "month_day": f"2000{self.value[1:]}"}[self.precision])
        return self


ReleaseCode = Literal["ongoing", "finished", "upcoming", "cancelled", "hiatus"]
# What a work's progress counts (see normalization.PROGRESS_UNITS).
ProgressUnit = Literal["item", "episode", "chapter", "issue", "hour", "page", "play"]
# What a work's structure lists: TV episodes, IGDB editions, an AniList series, or nothing.
StructureKind = Literal["none", "episodes", "editions", "series"]


class ReleaseStatus(BaseModel):
    """Where a work's release stands. The provider's own wording is kept; a wording no code covers has a
    null code. Shared by screen works, games and serialized publications."""
    model_config = ConfigDict(extra="forbid", strict=True)

    code: ReleaseCode | None
    source_text: str = Field(min_length=1, max_length=80)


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
