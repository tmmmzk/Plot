"""Screen and game facts. `received` lists the fields a server response has confirmed, so a field that
was never fetched (absent) differs from one the provider cleared (listed, with an empty value)."""

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator


class DetailValue(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


MAX_RUNTIME_MINUTES = 10_000


class Runtime(DetailValue):
    minutes: int = Field(ge=1, le=MAX_RUNTIME_MINUTES)
    scope: Literal["work", "episode"]
    # sample: one episode's runtime; average: a season's episodes; legacy: moved from old metadata.
    basis: Literal["reported", "sample", "average", "legacy"]


class ScreenDetails(DetailValue):
    received: list[Literal["runtime", "original_language"]]
    runtime: Runtime | None
    original_language: str | None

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


class GameDetails(DetailValue):
    received: list[Literal["platforms", "version_title", "time_to_beat"]]
    platforms: list[str]
    version_title: str | None
    time_to_beat: TimeToBeat | None
