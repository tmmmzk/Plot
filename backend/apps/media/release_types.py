from __future__ import annotations

from dataclasses import dataclass
from datetime import date, datetime
from typing import Literal, TypedDict

ANILIST_SOURCE = "anilist"
TMDB_SOURCE = "tmdb"
IGDB_SOURCE = "igdb"
METADATA_SOURCE = "metadata"


class ReleaseScheduleError(Exception):
    pass


@dataclass(frozen=True)
class ReleaseSyncResult:
    media_count: int
    event_count: int
    removed_event_count: int
    refreshed_at: datetime


class ReleaseDefinition(TypedDict, total=False):
    source_event_id: str
    event_key: str
    kind: str
    season_number: int | None
    episode_number: int | None
    label: str
    precision: str
    scheduled_on: date
    scheduled_at: datetime | None
    airs_at: datetime | None


ReleaseSnapshotScope = Literal["next_only", "season", "date_range", "full_future"]


@dataclass(frozen=True)
class ReleaseScheduleSnapshot:
    source: str
    definitions: list[ReleaseDefinition]
    fetched_at: datetime
    scope: ReleaseSnapshotScope = "full_future"
    season_number: int | None = None
    range_start: date | None = None
    range_end: date | None = None
