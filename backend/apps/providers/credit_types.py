"""The stored credits contract. Provider IDs always identify a person or a character."""

from typing import Literal
from urllib.parse import urlsplit

from pydantic import BaseModel, ConfigDict, Field, model_validator

from apps.providers.publication_types import Publication


class CreditValue(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class EntityRef(CreditValue):
    provider: Literal["anilist", "tmdb"]
    entity_type: Literal["character", "person"]
    provider_id: str = Field(pattern=r"^[1-9][0-9]*$", max_length=120)


class CreditEntity(CreditValue):
    ref: EntityRef | None
    name: str = Field(min_length=1, pattern=r"\S")
    native_name: str | None
    image_url: str | None
    external_url: str | None

    @model_validator(mode="after")
    def external_link(self):
        if self.external_url:
            parsed = urlsplit(self.external_url)
            if parsed.scheme not in {"http", "https"} or not parsed.hostname or parsed.username or parsed.password:
                raise ValueError("Invalid external URL")
        return self


class CharacterParticipation(CreditValue):
    character: CreditEntity
    participation_role: Literal["MAIN", "SUPPORTING", "BACKGROUND", "unknown"]
    source_role: str | None

    @model_validator(mode="after")
    def character_reference(self):
        if self.character.ref and self.character.ref.entity_type != "character":
            raise ValueError("Expected a character reference")
        return self


class PerformanceCredit(CreditValue):
    performer: CreditEntity
    character_ref: EntityRef | None
    character_name: str | None
    performance_type: Literal["voice", "unknown"]
    language: str | None
    source_credit_id: str | None
    episode_count: int | None = Field(ge=0)

    @model_validator(mode="after")
    def person_reference(self):
        if self.performer.ref and self.performer.ref.entity_type != "person":
            raise ValueError("Expected a person reference")
        if self.character_ref and (self.character_ref.entity_type != "character" or (self.performer.ref and self.character_ref.provider != self.performer.ref.provider)):
            raise ValueError("Invalid character reference")
        return self


class CharacterCollection(CreditValue):
    items: list[CharacterParticipation]
    coverage: Literal["complete", "partial", "unknown"]
    language_filter: str | None


class PerformanceCollection(CreditValue):
    items: list[PerformanceCredit]
    coverage: Literal["complete", "partial", "unknown"]
    language_filter: str | None


class StoredCredits(CreditValue):
    character_participations: CharacterCollection | None
    performances: PerformanceCollection | None


class CharacterCollectionOut(CharacterCollection):
    availability: Literal["not_requested", "available", "unavailable"]


class PerformanceCollectionOut(PerformanceCollection):
    availability: Literal["not_requested", "available", "unavailable"]


class CatalogCreditsOut(CreditValue):
    character_participations: CharacterCollectionOut
    performances: PerformanceCollectionOut


class CatalogOut(CreditValue):
    credits: CatalogCreditsOut
    publication: Publication | None = None
