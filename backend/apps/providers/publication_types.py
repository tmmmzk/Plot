"""Publication facts describe a work and its selected edition, never a tracking record."""

import re
from datetime import date
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator


class PublicationValue(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class PartialDate(PublicationValue):
    """A date known as far as its source tells it: a publication's, a season's, or a person's birthday,
    which may have no year (ISO `--MM-DD`)."""
    value: str = Field(min_length=1, max_length=512)
    precision: Literal["year", "month", "day", "month_day", "text"]
    basis: Literal["reported", "scheduled", "legacy"] = "reported"

    @model_validator(mode="after")
    def valid_calendar(self):
        patterns = {"year": r"\d{4}", "month": r"\d{4}-\d{2}", "day": r"\d{4}-\d{2}-\d{2}", "month_day": r"--\d{2}-\d{2}"}
        if self.precision != "text":
            if not re.fullmatch(patterns[self.precision], self.value):
                raise ValueError("Invalid date precision")
            # A leap year, so that a birthday on February 29 is a day.
            date.fromisoformat({"year": f"{self.value}-01-01", "month": f"{self.value}-01", "day": self.value,
                                "month_day": f"2000{self.value[1:]}"}[self.precision])
        return self


ReleaseCode = Literal["ongoing", "finished", "upcoming", "cancelled", "hiatus"]


class ReleaseStatus(PublicationValue):
    """Where a work's release stands. The provider's own wording is kept; a wording no code covers has a
    null code. Shared by screen works and serialized publications."""
    code: ReleaseCode | None
    source_text: str = Field(min_length=1, max_length=80)


class PublicationQuantity(PublicationValue):
    value: int = Field(ge=0, le=1_000_000)
    unit: Literal["page", "chapter", "volume"]
    basis: Literal["reported", "estimate", "legacy"]


class PublicationEdition(PublicationValue):
    id: str | None = None
    title: str | None = None
    subtitle: str | None = None
    published_at: PartialDate | None = None
    languages: list[str] = Field(default_factory=list)
    isbns: list[str] = Field(default_factory=list)
    publishers: list[str] = Field(default_factory=list)
    pages: PublicationQuantity | None = None
    format: str | None = None
    binding: str | None = None
    physical_description: str | None = None
    statement: str | None = None
    volume_label: str | None = None
    series_title: str | None = None
    availability: str | None = None

    @model_validator(mode="after")
    def edition_page_unit(self):
        if self.pages and self.pages.unit != "page":
            raise ValueError("Edition pages must use the page unit")
        from apps.providers.classification import isbn_identifiers
        from apps.providers.normalization import language_code
        if any(isbn_identifiers(value) != [value] for value in self.isbns):
            raise ValueError("Invalid publication ISBN")
        if any(language_code(value) != value for value in self.languages):
            raise ValueError("Invalid publication language code")
        return self


class Publication(PublicationValue):
    work_id: str | None = None
    first_published_at: PartialDate | None = None
    last_published_at: PartialDate | None = None
    chapters: PublicationQuantity | None = None
    volumes: PublicationQuantity | None = None
    estimated_pages: PublicationQuantity | None = None
    subjects: list[str] = Field(default_factory=list)
    edition: PublicationEdition | None = None
    # Serialization of the work (AniList manga and novels).
    status: ReleaseStatus | None = None
    work_format: str | None = Field(default=None, min_length=1, max_length=40)

    @model_validator(mode="after")
    def work_quantity_units(self):
        for field, unit in (("chapters", "chapter"), ("volumes", "volume"), ("estimated_pages", "page")):
            quantity = getattr(self, field)
            if quantity and (quantity.unit != unit or (field == "estimated_pages" and quantity.basis != "estimate")):
                raise ValueError("Invalid publication quantity scope")
        return self
