"""AniList's score of a work: its averages, how its users' scores spread, and its rankings."""

from typing import Any
from urllib.parse import urlsplit

import httpx

from apps.providers.adapters.anilist import fetch_anilist_rating
from apps.providers.models import ProviderConfig
from apps.providers.ratings.types import SEASONS, RatingSource


def _fetch(provider: ProviderConfig, provider_id: str, media_type: str) -> dict[str, Any]:
    try:
        return fetch_anilist_rating(provider, provider_id, media_type)
    except httpx.HTTPStatusError as exc:
        # AniList answers a work it does not know with a 404, and sometimes with no work at all.
        if exc.response.status_code != 404:
            raise
        return {}


def _count(value: Any) -> int | None:
    return value if type(value) is int and value >= 0 else None


def _score(kind: str, value: Any) -> dict | None:
    # 0 means nobody's score counts yet, as for the work's own rating.
    if type(value) not in {int, float} or not 0 < value <= 100:
        return None
    return {"kind": kind, "value": float(value), "scale": 100, "count": None}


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


def anilist_sites(raw: dict) -> list[dict]:
    """AniList's answer as one row, AniList's own."""
    stats = raw.get("stats") if isinstance(raw.get("stats"), dict) else {}
    distribution = {}
    for item in stats.get("scoreDistribution") or []:
        if not isinstance(item, dict):
            continue
        # AniList groups every user's score into tens, whatever scale they score in.
        score, count = item.get("score"), _count(item.get("amount"))
        if type(score) is int and 10 <= score <= 100 and score % 10 == 0 and count is not None:
            distribution[score] = count
    counts = [
        {"kind": kind, "count": count}
        for kind, field in (("listed", "popularity"), ("favourites", "favourites"))
        if (count := _count(raw.get(field))) is not None
    ]
    return [{
        "site": "anilist",
        "scope": "work",
        # The weighted average AniList shows, and the plain one.
        "scores": [score for score in (_score("average", raw.get("averageScore")), _score("mean", raw.get("meanScore"))) if score],
        "distribution": [{"score": score, "count": distribution[score]} for score in sorted(distribution)],
        "rankings": [ranking for item in raw.get("rankings") or [] if (ranking := _ranking(item))],
        "counts": counts,
        "url": _url(raw.get("siteUrl")),
    }]


SOURCE = RatingSource(
    key="anilist",
    provider_key="anilist",
    media_types=("anime", "manga"),
    fetch=_fetch,
    read=anilist_sites,
)
