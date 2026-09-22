from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from typing import TypedDict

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
    kind: str
    season_number: int | None
    episode_number: int | None
    label: str
    precision: str
    airs_at: datetime
