"""MAL's score of a work: its mean, how many scored it, how its users' statuses spread, and where it ranks."""

from apps.providers.adapters.myanimelist import fetch_myanimelist_rating
from apps.providers.ratings.types import RatingSource, count_value, statuses_value

# MAL's list statuses by Plot's.
STATUS_NAMES = {"plan_to_watch": "planned", "watching": "in_progress", "completed": "completed", "on_hold": "paused", "dropped": "dropped"}


def _statuses(raw: dict) -> dict | None:
    statistics = raw.get("statistics") if isinstance(raw.get("statistics"), dict) else {}
    counts = statistics.get("status") if isinstance(statistics.get("status"), dict) else {}
    # MAL writes these counts as strings of digits.
    return statuses_value({
        status: int(value) if isinstance(value, str) and value.isdigit() else value
        for name, status in STATUS_NAMES.items() if (value := counts.get(name)) is not None
    })


def myanimelist_rating(raw: dict) -> dict:
    """MAL's answer as its row."""
    mean = raw.get("mean")
    url = raw.get("url")
    return {
        # The mean is the score MAL shows; a work nobody has scored yet has none.
        "score": {"value": float(mean), "scale": 10} if type(mean) in {int, float} and 0 < mean <= 10 else None,
        "mean": None,
        "scored": count_value(raw.get("num_scoring_users")),
        "listed": count_value(raw.get("num_list_users")),
        "favourites": None,
        "distribution": [],
        "statuses": _statuses(raw),
        # MAL ranks every work among all of its kind, not within a format or a year.
        "rankings": [
            {"rank": rank, "kind": kind, "format": None, "year": None, "season": None}
            for kind, field in (("rated", "rank"), ("popular", "popularity"))
            if type(rank := raw.get(field)) is int and rank >= 1
        ],
        "url": url if isinstance(url, str) and url.startswith("https://myanimelist.net/") else None,
    }


SOURCE = RatingSource(
    key="myanimelist",
    provider_key="myanimelist",
    media_types=("anime", "manga"),
    fetch=fetch_myanimelist_rating,
    read=myanimelist_rating,
)
