"""TV records as the app kept them before a work held one series record, settled into the records it holds since.

Migration 0066 settles the stored records by these rules and restoring a backup settles the file's records by them,
so both end the same. They decide only; each caller writes what they decide. The rules stay as they stood then:
the app's own rules are in `tv_records`.

Until #266 each new season started another series record that copied the season's values, so a work could hold
several. The one kept is the latest that a regular season the user had started was under, as its values followed
that season; else the latest a regular season was under, else the latest. A season only planned, as one added before
it airs, does not speak for the work. A TV season no series record of its work holds goes under the latest one, or
under one made from the season when there is none. A season number on a work without seasons, which the importer of
the time kept, is that work's next playthrough.
"""
from dataclasses import dataclass
from datetime import datetime
from typing import Any

# The user's own additions, the oldest recorded by 0007 when it gave every record its creation.
USER_CREATION_SOURCES = {"create", "migration"}
# What a series record made from a season does not take from it: what makes it that season, and what the record
# gets of its own.
NOT_COPIED = {
    "id", "kind", "season_number", "season_title", "season_poster_url", "parent_entry", "parent_entry_id",
    "playthrough", "series_progress", "series_key", "created_at", "updated_at",
}


@dataclass(frozen=True)
class OldRecord:
    """One of a user's records of a work. `key` tells them apart and orders those made at the same time; `parent`
    is the key of the series record a season was under, none when it was under none of the work's."""

    key: int
    season_number: int | None
    playthrough: int
    status: str
    parent: int | None = None
    created_at: datetime | None = None
    updated_at: datetime | None = None


@dataclass(frozen=True)
class SettledSeries:
    """A TV work's records once settled. With no series record kept, one is made from `made_from`."""

    kept: int | None
    made_from: int | None
    # The other series records; their seasons and events go to the kept one.
    merged: tuple[int, ...]
    # Every season, under the kept or made series record.
    seasons: tuple[int, ...]
    # When the work was added: its first series record, or its first season when it had none.
    added_at: datetime | None
    # When a made series record was last changed: when its seasons last were. A kept one keeps its own.
    updated_at: datetime | None


def settle_tv_work(records: list[OldRecord]) -> SettledSeries:
    series = sorted((record for record in records if record.season_number is None), key=_latest_first)
    seasons = [record for record in records if record.season_number is not None]
    keys = {record.key for record in series}
    latest = series[0].key if series else None
    parent = {season.key: season.parent if season.parent in keys else latest for season in seasons}
    regular = [season for season in seasons if season.season_number >= 1]
    with_regular = {parent[season.key] for season in regular}
    with_started = {parent[season.key] for season in regular if season.status != "planned"}
    kept = next(
        (record.key for record in series if record.key in with_started),
        next((record.key for record in series if record.key in with_regular), latest),
    )
    made_from = None
    if kept is None and seasons:
        made_from = max(seasons, key=lambda season: (season.season_number, season.playthrough, season.key)).key
    dated = [record.created_at for record in (series or seasons) if record.created_at is not None]
    changed = [season.updated_at for season in seasons if made_from is not None and season.updated_at is not None]
    return SettledSeries(
        kept=kept,
        made_from=made_from,
        merged=tuple(record.key for record in series if record.key != kept),
        seasons=tuple(season.key for season in seasons),
        added_at=min(dated, default=None),
        updated_at=max(changed, default=None),
    )


def settle_other_work(records: list[OldRecord]) -> dict[int, int]:
    """The playthrough each record with a season number takes on a work without seasons, after the work's others.
    It follows from the records alone, so settling the same ones again gives the same playthroughs."""
    latest = max([0, *(record.playthrough for record in records if record.season_number is None)])
    playthroughs = {}
    for record in sorted((record for record in records if record.season_number is not None), key=lambda r: r.key):
        latest += 1
        playthroughs[record.key] = latest
    return playthroughs


def series_values(season_values: dict[str, Any]) -> dict[str, Any]:
    """A series record made from a season takes the season's values, as the series records of the time followed
    their season."""
    return {field: value for field, value in season_values.items() if field not in NOT_COPIED}


def series_creation_source(source: str) -> str:
    """A series record's creation the user did not make was a season's, as each season used to start one."""
    if source in USER_CREATION_SOURCES or source.startswith("season_"):
        return source
    return f"season_{source}"


def _latest_first(record: OldRecord) -> tuple[int, int]:
    return (-record.playthrough, -record.key)
