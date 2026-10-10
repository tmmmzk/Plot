"""Input normalization and state invariants shared by every tracking mutation."""

import math
from datetime import date
from decimal import Decimal

from django.utils import timezone
from ninja.errors import HttpError

from .models import TrackingEntry

MAX_PROGRESS = 10_000_000
MAX_REPEATS = 10_000
MAX_NOTES_LENGTH = 20_000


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


def _progress_value_sql(key: str) -> str:
    number = f"(payload->>'{key}')::numeric BETWEEN 0 AND {MAX_PROGRESS}"
    return f"CASE coalesce(jsonb_typeof(payload->'{key}'), 'null') WHEN 'number' THEN {number} WHEN 'null' THEN true ELSE false END"


# A progress change's `from` and `to` are progress values or null, as the app saves them; activity queries
# compare them as numbers. The database keeps this as a CHECK (media migration 0059).
PROGRESS_CHANGE_VALUES_SQL = f"kind <> 'progress_changed' OR (({_progress_value_sql('from')}) AND ({_progress_value_sql('to')}))"

_PLAIN_JSON = "('string', 'number', 'boolean', 'null')"
# An event's payload is an object, and a change's `from` and `to` are plain values, as responses give them;
# only a record's creation holds the whole record. A restore holds backups to the same shape, and the
# database keeps it as a CHECK (media migration 0059).
EVENT_PAYLOAD_SHAPE_SQL = (
    "jsonb_typeof(payload) = 'object' AND (kind = 'created' OR ("
    f"coalesce(jsonb_typeof(payload->'from'), 'null') IN {_PLAIN_JSON} "
    f"AND coalesce(jsonb_typeof(payload->'to'), 'null') IN {_PLAIN_JSON}))"
)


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


def apply_status_invariants(entry: TrackingEntry, previous_status: str | None, preferences) -> None:
    """Apply the same automatic dates and completion progress on create, patch and TV sync."""
    if entry.status != previous_status:
        if (
            entry.status == TrackingEntry.Status.IN_PROGRESS
            and preferences.set_started_on_progress
            and entry.started_on is None
            and not entry.started_on_unknown
        ):
            entry.started_on = timezone.localdate()
        if (
            entry.status == TrackingEntry.Status.COMPLETED
            and preferences.set_finished_on_complete
            and entry.finished_on is None
            and not entry.finished_on_unknown
        ):
            entry.finished_on = timezone.localdate()
    if entry.status == TrackingEntry.Status.COMPLETED and entry.total is not None:
        entry.progress = entry.total
    entry.progress = normalize_progress(entry.progress, entry.total)
    validate_date_range(entry.started_on, entry.finished_on)
