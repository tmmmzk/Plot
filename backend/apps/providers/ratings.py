"""A provider's score of a work in detail, read when a screen opens it.

Scores and rankings keep moving, so they are not stored with the work's details: a screen asks when it
needs them and the answer is kept for a day, so each work costs the provider at most one request a day.
"""

from typing import Any, Literal, get_args
from urllib.parse import urlsplit

import httpx
from pydantic import BaseModel, ConfigDict, Field

from apps.providers.adapters.anilist import fetch_anilist_rating
from apps.providers.cache import cache_get, cache_key, cache_set
from apps.providers.models import ProviderConfig

RATING_CACHE_SECONDS = 86_400
# Kept in place of a rating for a work the provider does not know.
NO_RATING = "none"
RATING_PROVIDERS = {"anilist"}
Season = Literal["WINTER", "SPRING", "SUMMER", "FALL"]
SEASONS = set(get_args(Season))


class RatingValue(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class ProviderRatingScore(RatingValue):
    value: float = Field(gt=0, le=100)
    scale: Literal[100]


class ProviderScoreCount(RatingValue):
    # AniList groups every user's score into tens, whatever scale they score in.
    score: int = Field(ge=10, le=100, multiple_of=10)
    count: int = Field(ge=0)


class ProviderRanking(RatingValue):
    rank: int = Field(ge=1)
    kind: Literal["rated", "popular"]
    # AniList's format code (TV, MOVIE, MANGA ...), which the screen names as it does elsewhere.
    format: str | None = Field(min_length=1, max_length=20)
    # A ranking within a year, or within a season of it; neither means all time.
    year: int | None = Field(ge=1900, le=2100)
    season: Season | None


class ProviderRatingOut(RatingValue):
    provider: Literal["anilist"]
    # The weighted average AniList shows, and the plain one; either is missing when too few scored.
    score: ProviderRatingScore | None
    mean_score: ProviderRatingScore | None
    distribution: list[ProviderScoreCount]
    rankings: list[ProviderRanking]
    # How many users have it on their list, and how many marked it a favourite.
    popularity: int | None = Field(ge=0)
    favourites: int | None = Field(ge=0)
    url: str | None


def _count(value: Any) -> int | None:
    return value if type(value) is int and value >= 0 else None


def _score(value: Any) -> dict | None:
    # 0 means nobody's score counts yet, as for the work's own rating.
    return {"value": float(value), "scale": 100} if type(value) in {int, float} and 0 < value <= 100 else None


def _url(value: Any) -> str | None:
    if not isinstance(value, str):
        return None
    parsed = urlsplit(value)
    return value if parsed.scheme == "https" and parsed.hostname == "anilist.co" else None


def _ranking(item: Any) -> dict | None:
    if not isinstance(item, dict) or type(item.get("rank")) is not int or item["rank"] < 1:
        return None
    kind = {"RATED": "rated", "POPULAR": "popular"}.get(item.get("type"))
    if kind is None:
        return None
    year = item.get("year") if type(item.get("year")) is int and 1900 <= item["year"] <= 2100 else None
    if item.get("allTime") is not True and year is None:
        # Neither all time nor a year it can be named by.
        return None
    format_code = item.get("format") if isinstance(item.get("format"), str) and 0 < len(item["format"]) <= 20 else None
    return {
        "rank": item["rank"],
        "kind": kind,
        "format": format_code,
        "year": None if item.get("allTime") is True else year,
        "season": item.get("season") if item.get("allTime") is not True and item.get("season") in SEASONS else None,
    }


def anilist_rating(raw: dict) -> dict:
    """AniList's answer as the screen reads it; a malformed part is left out rather than failing the rest."""
    stats = raw.get("stats") if isinstance(raw.get("stats"), dict) else {}
    distribution = {}
    for item in stats.get("scoreDistribution") or []:
        if not isinstance(item, dict):
            continue
        score, count = item.get("score"), _count(item.get("amount"))
        if type(score) is int and 10 <= score <= 100 and score % 10 == 0 and count is not None:
            distribution[score] = count
    rankings = [ranking for item in raw.get("rankings") or [] if (ranking := _ranking(item))]
    return ProviderRatingOut.model_validate({
        "provider": "anilist",
        "score": _score(raw.get("averageScore")),
        "mean_score": _score(raw.get("meanScore")),
        "distribution": [{"score": score, "count": distribution[score]} for score in sorted(distribution)],
        "rankings": rankings,
        "popularity": _count(raw.get("popularity")),
        "favourites": _count(raw.get("favourites")),
        "url": _url(raw.get("siteUrl")),
    }).model_dump()


def supports_rating(provider_key: str) -> bool:
    """Whether the provider tells a work's score in detail, so a screen offers it."""
    return provider_key in RATING_PROVIDERS


def provider_rating(provider_key: str, provider_id: str, media_type: str) -> dict | None:
    """The work's score in detail, or None when its provider gives none."""
    provider = ProviderConfig.objects.filter(provider_key=provider_key, enabled=True).first()
    if provider is None or not supports_rating(provider.provider_key) or media_type not in provider.media_types:
        return None
    key = cache_key("provider-rating", "v1", provider.provider_key, provider.updated_at.isoformat(), provider_id, media_type)
    cached = cache_get(key)
    if cached == NO_RATING:
        return None
    if isinstance(cached, dict):
        return cached
    try:
        raw = fetch_anilist_rating(provider, provider_id, media_type)
    except httpx.HTTPStatusError as exc:
        # AniList answers a work it does not know with a 404, and sometimes with no work at all.
        if exc.response.status_code != 404:
            raise
        raw = {}
    # A work the provider does not know is kept for the day too, so asking again costs it nothing either.
    rating = anilist_rating(raw) if raw else None
    cache_set(key, NO_RATING if rating is None else rating, RATING_CACHE_SECONDS)
    return rating
