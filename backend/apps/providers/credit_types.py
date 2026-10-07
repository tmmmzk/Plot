"""The stored credits contract. Provider IDs always identify a person or a character."""

from typing import Literal
from urllib.parse import urlsplit

from pydantic import BaseModel, ConfigDict, Field, model_validator

from apps.providers.detail_types import GameFacts, OverviewFacts, ScreenFacts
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


Coverage = Literal["complete", "partial", "unknown"]
Availability = Literal["not_requested", "available", "unavailable"]


# Responses give credits by who they are about: a character with the performances that play it, and a
# performer with the performances that tie to no listed character. A page never splits either one.
class CharacterCredit(CharacterParticipation):
    performances: list[PerformanceCredit]


class PerformerCredit(CreditValue):
    performer: CreditEntity
    performances: list[PerformanceCredit]


class CharacterCreditsOut(CreditValue):
    # The first characters only; the rest are read page by page.
    items: list[CharacterCredit]
    # How many the server holds; with partial coverage the provider has more.
    total: int
    coverage: Coverage
    availability: Availability


class PerformerCreditsOut(CreditValue):
    items: list[PerformerCredit]
    total: int
    coverage: Coverage
    availability: Availability


class CatalogCreditsOut(CreditValue):
    characters: CharacterCreditsOut
    performers: PerformerCreditsOut


# complete: the whole list. collecting: the server is reading the rest from the provider. limited: the
# server holds part of the list and will not read more.
CreditListState = Literal["complete", "collecting", "limited"]


class CharacterCreditPageOut(CreditValue):
    items: list[CharacterCredit]
    # Passed back to read the next page; null after the last one.
    next: str | None
    state: CreditListState


class PerformerCreditPageOut(CreditValue):
    items: list[PerformerCredit]
    next: str | None
    state: CreditListState


PersonRole = Literal[
    "director", "screenplay", "writer", "original_creator", "creator", "author", "artist", "editor",
    "creative_other", "translator", "supervisor", "other",
]
CompanyRole = Literal["animation_studio", "production", "network", "developer", "publisher", "other"]
# The provider field a contribution came from. Each one is replaced on its own, so a response that
# carries only some of them leaves the others in place.
SourceField = Literal[
    "credits.crew", "created_by", "production_companies", "networks", "studios", "involved_companies",
    "author", "AUTHOR", "authors", "translators", "author_name",
]


class PersonContribution(CreditValue):
    person: CreditEntity
    # Empty when the provider gave a name without a role.
    roles: list[PersonRole]
    source_roles: list[str]
    source: SourceField

    @model_validator(mode="after")
    def person_reference(self):
        if self.person.ref and self.person.ref.entity_type != "person":
            raise ValueError("Expected a person reference")
        if len(set(self.roles)) != len(self.roles):
            raise ValueError("Duplicate contribution role")
        return self


class CompanyContribution(CreditValue):
    name: str = Field(min_length=1, pattern=r"\S")
    # Identifies the company within its provider only; never used to match another provider.
    provider_id: str | None = Field(default=None, max_length=120)
    roles: list[CompanyRole]
    source: SourceField

    @model_validator(mode="after")
    def unique_roles(self):
        if len(set(self.roles)) != len(self.roles):
            raise ValueError("Duplicate contribution role")
        return self


def _sourced(collection):
    if any(item.source not in collection.sources for item in collection.items):
        raise ValueError("Contribution from an unrecorded source")
    return collection


class PersonCollection(CreditValue):
    items: list[PersonContribution]
    # Unknown coverage marks names moved from old metadata until their field is fetched again.
    sources: dict[SourceField, Coverage]

    _sourced = model_validator(mode="after")(_sourced)


class CompanyCollection(CreditValue):
    items: list[CompanyContribution]
    sources: dict[SourceField, Coverage]

    _sourced = model_validator(mode="after")(_sourced)


class StoredContributors(CreditValue):
    people: PersonCollection | None
    companies: CompanyCollection | None


class PersonCollectionOut(PersonCollection):
    availability: Availability


class CompanyCollectionOut(CompanyCollection):
    availability: Availability


class CatalogContributorsOut(CreditValue):
    people: PersonCollectionOut
    companies: CompanyCollectionOut


class CatalogOut(CreditValue):
    credits: CatalogCreditsOut
    contributors: CatalogContributorsOut
    publication: Publication | None = None
    # None when the work's provider and type have no such facts.
    screen: ScreenFacts | None = None
    game: GameFacts | None = None
    overview: OverviewFacts | None = None
