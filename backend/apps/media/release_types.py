from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass
from datetime import date, datetime
from typing import TypedDict

ANILIST_SOURCE = "anilist"
TMDB_SOURCE = "tmdb"
IGDB_SOURCE = "igdb"
METADATA_SOURCE = "metadata"


class ReleaseScheduleError(Exception):
    """A schedule refresh failed.

    `blocked_sources` names providers that cannot be asked at all right now (switched off, or missing or
    rejected credentials), so their works did not fail on their own. `failed_media_ids` names works that
    did fail on their own, including ones that failed before their provider turned out to be blocked.
    """

    def __init__(
        self, message: str = "", *, blocked_sources: Iterable[str] = (), failed_media_ids: Iterable[int] = (),
    ):
        super().__init__(message)
        self.blocked_sources = frozenset(blocked_sources)
        self.failed_media_ids = frozenset(failed_media_ids)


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
    release_type: str
    region: str
    platforms: list[str]
    precision: str
    airs_at: datetime
    # The day of a date-only release; None for a timed one.
    release_date: date | None


def release_name_fields() -> dict:
    """What names a release, all unset; writers of releases set the ones their provider gives, and each refresh
    sets them all so a value the provider no longer gives does not stay."""
    return {"label": "", "release_type": "", "region": "", "platforms": []}
