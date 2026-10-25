"""What a rating site answers about a work: one row, as the screen reads it."""

from collections.abc import Callable
from dataclasses import dataclass
from typing import Any, Literal, get_args

from pydantic import BaseModel, ConfigDict, Field, model_validator

from apps.providers.models import ProviderConfig

# The sites Plot asks for scores, each about the work itself.
RatingSourceKey = Literal["anilist", "myanimelist"]
Season = Literal["WINTER", "SPRING", "SUMMER", "FALL"]
SEASONS = set(get_args(Season))
STATUSES = ("planned", "in_progress", "completed", "paused", "dropped")


class RatingValue(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class RatingScore(RatingValue):
    value: float = Field(gt=0)
    # The top score: AniList scores out of 100, MAL out of 10.
    scale: Literal[10, 100]

    @model_validator(mode="after")
    def within_scale(self):
        if self.value > self.scale:
            raise ValueError("A score is above its scale")
        return self


class RatingScoreCount(RatingValue):
    # Out of 100, the only scale a site gives its spread in so far.
    score: int = Field(ge=1, le=100)
    count: int = Field(ge=0)


class RatingRanking(RatingValue):
    rank: int = Field(ge=1)
    kind: Literal["rated", "popular"]
    # AniList's format code (TV, MOVIE, MANGA ...), which the screen names as it does elsewhere; none ranks among all.
    format: str | None = Field(min_length=1, max_length=20)
    # A ranking within a year, or within a season of it; neither means all time.
    year: int | None = Field(ge=1900, le=2100)
    season: Season | None


class RatingStatuses(RatingValue):
    # How many users keep the work on their list under each of Plot's statuses.
    planned: int = Field(ge=0)
    in_progress: int = Field(ge=0)
    completed: int = Field(ge=0)
    paused: int = Field(ge=0)
    dropped: int = Field(ge=0)


class RatingOut(RatingValue):
    source: RatingSourceKey
    # The score the site shows, and its plain average where the one it shows is weighted; None when the site
    # has none, as when too few scored yet.
    score: RatingScore | None
    mean: RatingScore | None
    # How many scored the work, how many have it on their list, and how many marked it a favourite.
    scored: int | None = Field(ge=0)
    listed: int | None = Field(ge=0)
    favourites: int | None = Field(ge=0)
    distribution: list[RatingScoreCount]
    # None when the site does not tell them, as MAL does not for manga.
    statuses: RatingStatuses | None
    rankings: list[RatingRanking]
    url: str | None


def count_value(value: Any) -> int | None:
    """A count in a source's answer, or None when it is not one."""
    return value if type(value) is int and value >= 0 else None


def statuses_value(counts: dict[str, Any]) -> dict | None:
    """Each of Plot's statuses with its count, from counts keyed by them; None unless all five are counts."""
    statuses = {status: count_value(counts.get(status)) for status in STATUSES}
    return statuses if None not in statuses.values() else None


@dataclass(frozen=True)
class RatingSource:
    key: RatingSourceKey
    # The provider whose configuration holds the source's switch and credentials.
    provider_key: str
    media_types: tuple[str, ...]
    # The source's answer for its own ID of the work: {} or a 404 when it does not know the work.
    fetch: Callable[[ProviderConfig, str, str], dict[str, Any]]
    # The row its answer shows, without its key; a malformed part is left out rather than failing the rest.
    read: Callable[[dict[str, Any]], dict[str, Any]]
