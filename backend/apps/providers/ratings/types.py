"""What a rating source answers: a row for each rating site it tells, as the screen reads it."""

from collections.abc import Callable
from dataclasses import dataclass
from typing import Any, Literal, get_args

from pydantic import BaseModel, ConfigDict, Field

from apps.providers.models import ProviderConfig

# The APIs Plot asks for scores, and the sites their answers show; one source may tell several sites.
RatingSourceKey = Literal["anilist"]
RatingSiteKey = Literal["anilist"]
Season = Literal["WINTER", "SPRING", "SUMMER", "FALL"]
SEASONS = set(get_args(Season))


class RatingValue(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class RatingScore(RatingValue):
    # "average" is the score the site shows; "mean" its plain average, where the one it shows is weighted.
    kind: Literal["average", "mean"]
    value: float = Field(gt=0, le=100)
    scale: Literal[100]
    # How many scored, where the site says so apart from its spread.
    count: int | None = Field(ge=0)


class RatingScoreCount(RatingValue):
    # On the scale of the site's scores.
    score: int = Field(ge=1, le=100)
    count: int = Field(ge=0)


class RatingRanking(RatingValue):
    rank: int = Field(ge=1)
    kind: Literal["rated", "popular"]
    # AniList's format code (TV, MOVIE, MANGA ...), which the screen names as it does elsewhere.
    format: str | None = Field(min_length=1, max_length=20)
    # A ranking within a year, or within a season of it; neither means all time.
    year: int | None = Field(ge=1900, le=2100)
    season: Season | None


class RatingCount(RatingValue):
    # How many users have the work on their list, and how many marked it a favourite.
    kind: Literal["listed", "favourites"]
    count: int = Field(ge=0)


class RatingSiteOut(RatingValue):
    site: RatingSiteKey
    # What the scores are of: the work itself, for now the only one a site is asked about.
    scope: Literal["work"]
    # Missing ones are left out, as when too few scored yet.
    scores: list[RatingScore]
    distribution: list[RatingScoreCount]
    rankings: list[RatingRanking]
    counts: list[RatingCount]
    url: str | None


class RatingOut(RatingValue):
    source: RatingSourceKey
    sites: list[RatingSiteOut] = Field(min_length=1)


def count_value(value: Any) -> int | None:
    """A count in a source's answer, or None when it is not one."""
    return value if type(value) is int and value >= 0 else None


@dataclass(frozen=True)
class RatingSource:
    key: RatingSourceKey
    # The provider whose configuration holds the source's switch and credentials.
    provider_key: str
    media_types: tuple[str, ...]
    # The source's answer for its own ID of the work: {} or a 404 when it does not know the work.
    fetch: Callable[[ProviderConfig, str, str], dict[str, Any]]
    # The rows its answer shows; a malformed part is left out rather than failing the rest.
    read: Callable[[dict[str, Any]], list[dict]]
