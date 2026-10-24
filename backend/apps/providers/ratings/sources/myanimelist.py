"""MAL's score of a work: its mean, how many scored it, and where it ranks."""

from apps.providers.adapters.myanimelist import fetch_myanimelist_rating
from apps.providers.ratings.types import RatingSource, count_value


def myanimelist_sites(raw: dict) -> list[dict]:
    """MAL's answer as one row, MAL's own."""
    mean = raw.get("mean")
    # A work nobody has scored yet has no mean.
    scores = [{
        "kind": "average", "value": float(mean), "scale": 10, "count": count_value(raw.get("num_scoring_users")),
    }] if type(mean) in {int, float} and 0 < mean <= 10 else []
    # MAL ranks every work among all of its kind, not within a format or a year.
    rankings = [
        {"rank": rank, "kind": kind, "format": None, "year": None, "season": None}
        for kind, field in (("rated", "rank"), ("popular", "popularity"))
        if type(rank := raw.get(field)) is int and rank >= 1
    ]
    listed = count_value(raw.get("num_list_users"))
    url = raw.get("url")
    return [{
        "site": "myanimelist",
        "scope": "work",
        "scores": scores,
        "distribution": [],
        "rankings": rankings,
        "counts": [{"kind": "listed", "count": listed}] if listed is not None else [],
        "url": url if isinstance(url, str) and url.startswith("https://myanimelist.net/") else None,
    }]


SOURCE = RatingSource(
    key="myanimelist",
    provider_key="myanimelist",
    media_types=("anime", "manga"),
    fetch=fetch_myanimelist_rating,
    read=myanimelist_sites,
)
