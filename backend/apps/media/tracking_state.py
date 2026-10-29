"""Input normalization and state invariants shared by every tracking mutation."""

import math
from datetime import date, datetime
from decimal import Decimal

from django.utils import timezone
from ninja.errors import HttpError

from .models import MAX_NOTES_LENGTH, MAX_PROGRESS, TrackingEntry, latest_day_on_earth, latest_watch_time

MAX_REPEATS = 10_000


def progress_change_value(value):
    """A progress change's `from` or `to` as stored: a progress value (0 to MAX_PROGRESS) kept as it is, text
    holding one as its number, and anything else none, as activity queries could not compare it."""
    if isinstance(value, str):
        try:
            value = float(value)
        except ValueError:
            return None
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    if isinstance(value, float) and not math.isfinite(value):
        return None
    return value if 0 <= value <= MAX_PROGRESS else None


def first_int(*values) -> int | None:
    for value in values:
        if value in (None, ""):
            continue
        try:
            return int(value)
        except (TypeError, ValueError):
            continue
    return None


def validate_status(status: str) -> str:
    allowed = {choice for choice, _ in TrackingEntry.Status.choices}
    if status not in allowed:
        raise HttpError(400, "Invalid tracking status")
    return status


def normalize_score(score: float | None) -> Decimal | None:
    if score is None:
        return None
    if not math.isfinite(score) or score < 0 or score > 10:
        raise HttpError(400, "Score must be between 0 and 10")
    return Decimal(str(score)).quantize(Decimal("0.1"))


def normalize_progress(progress: float | Decimal, total: int | None) -> Decimal:
    if not math.isfinite(float(progress)):
        raise HttpError(400, "Progress must be a finite number")
    # Clamp before rounding: quantizing a huge value to one decimal needs more digits than the
    # Decimal context has and raises InvalidOperation.
    value = min(max(Decimal(str(progress)), Decimal("0")), Decimal(MAX_PROGRESS))
    if total is not None:
        value = min(value, Decimal(total))
    return value.quantize(Decimal("0.1"))


def normalize_total(total: int | None) -> int | None:
    if total is None:
        return None
    if total < 0 or total > MAX_PROGRESS:
        raise HttpError(400, f"Total must be between 0 and {MAX_PROGRESS}")
    return total


def normalize_notes(notes: str) -> str:
    if len(notes) > MAX_NOTES_LENGTH:
        raise HttpError(400, f"Notes cannot exceed {MAX_NOTES_LENGTH} characters")
    return notes


def validate_date_range(started_on: date | None, finished_on: date | None) -> None:
    if started_on and finished_on and started_on > finished_on:
        raise HttpError(400, "Start date cannot be after finish date")
    if any(day and day > latest_day_on_earth() for day in (started_on, finished_on)):
        raise HttpError(400, "아직 오지 않은 날짜는 기록할 수 없습니다")


def validate_watched_at(watched_at: datetime) -> None:
    if watched_at > latest_watch_time():
        raise HttpError(400, "아직 오지 않은 시각은 기록할 수 없습니다")


def fill_started_on(entry: TrackingEntry, day: date | None, preferences) -> None:
    """The automatic start date: an empty start, not marked unknown, takes the day when the setting is on and the
    day keeps the dates in order. A date the user gave stays."""
    if (
        day is not None
        and preferences.set_started_on_progress
        and entry.started_on is None
        and not entry.started_on_unknown
        and (entry.finished_on is None or day <= entry.finished_on)
    ):
        entry.started_on = day


def fill_finished_on(entry: TrackingEntry, day: date | None, preferences) -> None:
    """The automatic finish date, as fill_started_on."""
    if (
        day is not None
        and preferences.set_finished_on_complete
        and entry.finished_on is None
        and not entry.finished_on_unknown
        and (entry.started_on is None or entry.started_on <= day)
    ):
        entry.finished_on = day


def apply_status_invariants(entry: TrackingEntry, previous_status: str | None, preferences) -> None:
    """Apply the same automatic dates and completion progress on every create and patch."""
    if entry.status != previous_status:
        if entry.status == TrackingEntry.Status.IN_PROGRESS:
            fill_started_on(entry, timezone.localdate(), preferences)
        if entry.status == TrackingEntry.Status.COMPLETED:
            fill_finished_on(entry, timezone.localdate(), preferences)
    if entry.status == TrackingEntry.Status.COMPLETED and entry.total is not None and entry.counts_its_own_total:
        entry.progress = entry.total
    entry.progress = normalize_progress(entry.progress, entry.total)
    validate_date_range(entry.started_on, entry.finished_on)
