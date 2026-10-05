"""Pure TV season and episode rules used by transactional tracking orchestration."""

from datetime import date
from typing import Any

from .models import TrackingEntry
from .tracking_state import first_int


def season_groups(structure: dict[str, Any]) -> list[dict[str, Any]]:
    groups = structure.get("groups", [])
    return [group for group in groups if isinstance(group, dict) and (first_int(group.get("number")) or 0) > 0]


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
