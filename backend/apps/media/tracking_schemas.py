from datetime import date
from typing import Any, Literal

from ninja import Schema

from .models import TrackingEntry

LibraryCategory = Literal["movie", "tv", "anime", "manga", "game", "book", "comic", "boardgame"]


class AddLibraryItemIn(Schema):
    library_category_override: LibraryCategory | None = None
    provider_key: str
    provider_id: str
    media_type: str
    title: str
    subtitle: str = ""
    year: int | None = None
    poster_url: str = ""
    external_url: str = ""
    total: int | None = None
    raw: dict[str, Any] | None = None
    status: str = TrackingEntry.Status.PLANNED
    progress: float = 0
    score: float | None = None
    started_on: date | None = None
    finished_on: date | None = None
    started_on_unknown: bool = False
    finished_on_unknown: bool = False
    notes: str = ""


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
    library_category_override: LibraryCategory | None = None
    status: str | None = None
    progress: float | None = None
    total: int | None = None
    score: float | None = None
    started_on: date | None = None
    finished_on: date | None = None
    started_on_unknown: bool | None = None
    finished_on_unknown: bool | None = None
    notes: str | None = None


class ProgressAdjustmentIn(Schema):
    delta: int
