"""AniList's score of a work: its averages, how its users' scores and statuses spread, and its rankings."""

from typing import Any
from urllib.parse import urlsplit

from apps.providers.adapters.anilist import fetch_anilist_rating
from apps.providers.ratings.types import SEASONS, RatingSource, count_value, statuses_value

# AniList's list statuses by Plot's.
STATUS_NAMES = {"PLANNING": "planned", "CURRENT": "in_progress", "COMPLETED": "completed", "PAUSED": "paused", "DROPPED": "dropped"}


def _score(value: Any) -> dict | None:
    # 0 means nobody's score counts yet, as for the work's own rating.
    if type(value) not in {int, float} or not 0 < value <= 100:
        return None
    return {"value": float(value), "scale": 100}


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
    """AniList's answer as its row."""
    stats = raw.get("stats") if isinstance(raw.get("stats"), dict) else {}
    distribution = {}
    for item in stats.get("scoreDistribution") or []:
        if not isinstance(item, dict):
            continue
        # AniList groups every user's score into tens, whatever scale they score in.
        score, count = item.get("score"), count_value(item.get("amount"))
        if type(score) is int and 10 <= score <= 100 and score % 10 == 0 and count is not None:
            distribution[score] = count
    statuses = {
        STATUS_NAMES[item["status"]]: item.get("amount")
        for item in stats.get("statusDistribution") or []
        if isinstance(item, dict) and item.get("status") in STATUS_NAMES
    }
    return {
        # The weighted average AniList shows, and the plain one.
        "score": _score(raw.get("averageScore")),
        "mean": _score(raw.get("meanScore")),
        # AniList tells how many scored only through its spread.
        "scored": sum(distribution.values()) if distribution else None,
        "listed": count_value(raw.get("popularity")),
        "favourites": count_value(raw.get("favourites")),
        "distribution": [{"score": score, "count": distribution[score]} for score in sorted(distribution)],
        "statuses": statuses_value(statuses),
        "rankings": [ranking for item in raw.get("rankings") or [] if (ranking := _ranking(item))],
        "url": _url(raw.get("siteUrl")),
    }


SOURCE = RatingSource(
    key="anilist",
    provider_key="anilist",
    media_types=("anime", "manga"),
    fetch=fetch_anilist_rating,
    read=anilist_rating,
)
