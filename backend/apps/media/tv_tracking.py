"""Pure TV season and episode rules used by transactional tracking orchestration."""

from collections.abc import Iterable
from datetime import date
from typing import Any

from .models import TrackingEntry
from .tracking_state import first_int


def season_groups(structure: dict[str, Any], *, specials: bool = False) -> list[dict[str, Any]]:
    """The series' numbered seasons. Specials (season 0) count toward none of the series' progress, so they come only
    when asked for, as where a watch of one needs its season."""
    first = 0 if specials else 1
    return [
        group for group in structure.get("groups", [])
        if isinstance(group, dict) and (number := first_int(group.get("number"))) is not None and number >= first
    ]


def season_label(number: int) -> str:
    return "스페셜" if number == 0 else f"시즌 {number}"


def season_group_title(group: dict[str, Any], number: int) -> str:
    """A season's name as a record keeps it; one the provider leaves unnamed goes by its number."""
    return str(group.get("title") or season_label(number))[:255]


def open_season(seasons: Iterable[TrackingEntry]) -> TrackingEntry | None:
    """Among a series' season records, the one a quick progress control on the series moves, up or down: the latest
    playthrough of the regular season being watched."""
    latest: dict[int, TrackingEntry] = {}
    for season in seasons:
        current = latest.get(season.season_number)
        if season.season_number >= 1 and (current is None or (season.playthrough, season.id) > (current.playthrough, current.id)):
            latest[season.season_number] = season
    candidates = [
        latest[number]
        for number in sorted(latest)
        if latest[number].status not in {TrackingEntry.Status.COMPLETED, TrackingEntry.Status.DROPPED}
    ]
    for status in (TrackingEntry.Status.IN_PROGRESS, TrackingEntry.Status.PAUSED, TrackingEntry.Status.PLANNED):
        season = next((season for season in candidates if season.status == status), None)
        if season is not None:
            return season
    return None


def episode_progress_status(current: str, progress: int, total: int | None, *, resume: bool) -> str:
    if progress == 0:
        if current in {TrackingEntry.Status.IN_PROGRESS, TrackingEntry.Status.COMPLETED}:
            return TrackingEntry.Status.PLANNED
        return current
    if total is not None and progress >= total:
        return TrackingEntry.Status.COMPLETED
    if progress > 0 and (resume or current == TrackingEntry.Status.COMPLETED):
        return TrackingEntry.Status.IN_PROGRESS
    return current


def _season_released(group: dict[str, Any], today_value: str) -> bool:
    """Aired by its date at the date's precision; a season with no readable date counts once it has episodes."""
    released = group.get("released_at")
    if isinstance(released, dict) and released.get("precision") in {"day", "month", "year"}:
        value = str(released.get("value") or "")
        return value <= today_value[: len(value)]
    return (first_int(group.get("item_count")) or 0) > 0


def released_season_groups(groups: list[dict[str, Any]], today: date) -> list[dict[str, Any]]:
    today_value = today.isoformat()
    return [group for group in groups if _season_released(group, today_value)]
