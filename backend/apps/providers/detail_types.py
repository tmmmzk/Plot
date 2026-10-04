"""Overview, screen and game facts. `received` lists the fields a server response has confirmed, so a
field that was never fetched (absent) differs from one the provider cleared (listed, with an empty value)."""

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

from .publication_types import PublicationDate, ReleaseStatus


class DetailValue(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


MAX_RUNTIME_MINUTES = 10_000


class Runtime(DetailValue):
    minutes: int = Field(ge=1, le=MAX_RUNTIME_MINUTES)
    scope: Literal["work", "episode"]
    # sample: one episode's runtime; average: a season's episodes; legacy: moved from old metadata.
    basis: Literal["reported", "sample", "average", "legacy"]


class BroadcastSeason(DetailValue):
    """The quarter an anime first aired in (AniList), not a TV season."""
    quarter: Literal["WINTER", "SPRING", "SUMMER", "FALL"]
    year: int | None = Field(ge=1, le=9999)


ScreenField = Literal[
    "runtime", "original_language", "format", "status", "broadcast_season", "episode_count", "released_at", "ended_at",
]


class ScreenDetails(DetailValue):
    received: list[ScreenField]
    runtime: Runtime | None
    original_language: str | None
    # The provider's format code (AniList TV, MOVIE, OVA ...). TMDB has none; movie or TV is the work's type.
    format: str | None = Field(min_length=1, max_length=40)
    status: ReleaseStatus | None
    broadcast_season: BroadcastSeason | None
    episode_count: int | None = Field(ge=0, le=100_000)
    # First release or first airing; the end only for a run that has ended.
    released_at: PublicationDate | None
    ended_at: PublicationDate | None

    @model_validator(mode="after")
    def language_code(self):
        from apps.providers.normalization import language_code
        if self.original_language is not None and language_code(self.original_language) != self.original_language:
            raise ValueError("Invalid original language code")
        return self


class TimeToBeat(DetailValue):
    hastily_seconds: int | None = Field(ge=0)
    normally_seconds: int | None = Field(ge=0)
    completely_seconds: int | None = Field(ge=0)
    sample_count: int | None = Field(ge=0)
    # legacy: converted from the old hour values rounded to a tenth, so not second-accurate.
    basis: Literal["reported", "legacy"]


GameField = Literal["platforms", "version_title", "time_to_beat", "game_type", "status", "released_at"]


class GameDetails(DetailValue):
    received: list[GameField]
    platforms: list[str]
    version_title: str | None
    time_to_beat: TimeToBeat | None
    # IGDB's own names (Main Game, Remake; Alpha, Released), not translations.
    game_type: str | None = Field(min_length=1, max_length=60)
    status: str | None = Field(min_length=1, max_length=60)
    released_at: PublicationDate | None


class Rating(DetailValue):
    value: float = Field(gt=0)
    scale: Literal[10, 100]

    @model_validator(mode="after")
    def within_scale(self):
        if self.value > self.scale:
            raise ValueError("Rating above its scale")
        return self


OverviewField = Literal["description", "genres", "rating", "source_material", "backdrop_url"]


class OverviewDetails(DetailValue):
    """Facts every kind of work can have."""
    received: list[OverviewField]
    description: str | None = Field(min_length=1)
    genres: list[str]
    rating: Rating | None
    # What the work adapts, as AniList's source code (MANGA, LIGHT_NOVEL, ORIGINAL ...).
    source_material: str | None = Field(min_length=1, max_length=40)
    # Never stored empty; a response may show "" where the image proxy drops a malformed address.
    backdrop_url: str | None
