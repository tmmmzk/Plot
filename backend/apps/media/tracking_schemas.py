from dataclasses import dataclass
from datetime import date
from typing import Literal

from ninja import Schema

from apps.core.api_errors import ApiError
from .models import MediaItem, TrackingEntry

# A field named `date` would shadow the type inside its schema.
CalendarDate = date

# The stored kinds, so a kind added there reaches every schema that takes one.
LibraryCategory = Literal[*MediaItem.MediaType.values]


class RecordProgressIn(Schema):
    value: float | None = None
    total: int | None = None


class RecordDateIn(Schema):
    # Either a date, or unknown: true for one the user knows happened but not when.
    date: CalendarDate | None = None
    unknown: bool = False


class RecordDatesIn(Schema):
    # Omitted keeps the saved date, null clears it.
    started: RecordDateIn | None = None
    finished: RecordDateIn | None = None


class TrackingCreateIn(Schema):
    status: str = TrackingEntry.Status.PLANNED
    progress: RecordProgressIn | None = None
    score: float | None = None
    dates: RecordDatesIn | None = None
    notes: str = ""
    # The work's category, saved with the record. Omitted keeps it; null returns it to the automatic one.
    library_category_override: LibraryCategory | None = None


class TrackingPatchIn(Schema):
    """Only the fields sent change; inside progress and dates, likewise."""
    status: str | None = None
    progress: RecordProgressIn | None = None
    score: float | None = None
    dates: RecordDatesIn | None = None
    notes: str | None = None
    # The work's category, saved with the record. Omitted keeps it; null returns it to the automatic one.
    library_category_override: LibraryCategory | None = None


class SourceIn(Schema):
    provider: str
    id: str
    url: str = ""


class PosterIn(Schema):
    url: str = ""


class SeedImagesIn(Schema):
    poster: PosterIn = PosterIn()


class MediaSeedIn(Schema):
    """A work's summary from a search result as a seed; the server fetches the facts."""
    source: SourceIn
    media_type: str
    title: str
    release_year: int | None = None
    images: SeedImagesIn = SeedImagesIn()


class AddLibraryItemIn(TrackingCreateIn):
    """A work for the library and its first record."""
    item: MediaSeedIn


@dataclass(frozen=True)
class MediaSeed:
    """The seed fields the addition code works with."""
    provider_key: str
    provider_id: str
    media_type: str
    title: str
    year: int | None
    poster_url: str
    external_url: str


def seed_input(payload: MediaSeedIn) -> MediaSeed:
    return MediaSeed(
        provider_key=payload.source.provider,
        provider_id=payload.source.id,
        media_type=payload.media_type,
        title=payload.title,
        year=payload.release_year,
        poster_url=payload.images.poster.url,
        external_url=payload.source.url,
    )


class ItemPatchIn(Schema):
    # null returns the work to its automatic category.
    library_category_override: LibraryCategory | None


# The record fields the tracking code works with; requests arrive in the grouped shapes above.
class TrackingEntryCreateIn(Schema):
    library_category_override: LibraryCategory | None = None
    status: str = TrackingEntry.Status.PLANNED
    progress: float = 0
    total: int | None = None
    score: float | None = None
    started_on: date | None = None
    finished_on: date | None = None
    started_on_unknown: bool = False
    finished_on_unknown: bool = False
    notes: str = ""


class TrackingEntryPatchIn(Schema):
    status: str | None = None
    progress: float | None = None
    total: int | None = None
    score: float | None = None
    started_on: date | None = None
    finished_on: date | None = None
    started_on_unknown: bool | None = None
    finished_on_unknown: bool | None = None
    notes: str | None = None
    library_category_override: LibraryCategory | None = None


class ProgressAdjustmentIn(Schema):
    delta: int


def _date_fields(name: str, value: RecordDateIn | None) -> dict:
    if value is None:
        return {f"{name}_on": None, f"{name}_on_unknown": False}
    if value.unknown and value.date is None:
        return {f"{name}_on": None, f"{name}_on_unknown": True}
    if value.date is not None and not value.unknown:
        return {f"{name}_on": value.date, f"{name}_on_unknown": False}
    raise ApiError(400, "invalid_request")


def record_fields(payload: TrackingCreateIn | TrackingPatchIn) -> dict:
    """The flat record fields the payload sets, keeping omission distinct from null."""
    sent = payload.model_fields_set
    fields = {name: getattr(payload, name) for name in ("status", "score", "notes", "library_category_override") if name in sent}
    if "progress" in sent:
        if payload.progress is None:
            raise ApiError(400, "invalid_request")
        fields.update({
            {"value": "progress", "total": "total"}[name]: getattr(payload.progress, name)
            for name in ("value", "total") if name in payload.progress.model_fields_set
        })
    if "dates" in sent:
        if payload.dates is None:
            raise ApiError(400, "invalid_request")
        for name in ("started", "finished"):
            if name in payload.dates.model_fields_set:
                fields.update(_date_fields(name, getattr(payload.dates, name)))
    return fields


def create_input(payload: TrackingCreateIn) -> TrackingEntryCreateIn:
    fields = record_fields(payload)
    if fields.get("progress", 0) is None:
        raise ApiError(400, "invalid_request")
    return TrackingEntryCreateIn(**fields)


def patch_input(payload: TrackingPatchIn) -> TrackingEntryPatchIn:
    return TrackingEntryPatchIn(**record_fields(payload))
