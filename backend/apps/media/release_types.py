from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass
from datetime import datetime
from typing import TypedDict

ANILIST_SOURCE = "anilist"
TMDB_SOURCE = "tmdb"
IGDB_SOURCE = "igdb"
METADATA_SOURCE = "metadata"


class ReleaseScheduleError(Exception):
    """A schedule refresh failed.

    `blocked_sources` names providers that cannot be asked at all right now (switched off, or missing or
    rejected credentials), so their works did not fail on their own.
    """

    def __init__(self, message: str = "", *, blocked_sources: Iterable[str] = ()):
        super().__init__(message)
        self.blocked_sources = frozenset(blocked_sources)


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
