"""Activity events that record what changed on a tracking entry."""
from datetime import date, datetime
from decimal import Decimal
from typing import Any

from .models import TrackingEntry, TrackingEvent


TRACKED_ACTIVITY_FIELDS = (
    "status",
    "progress",
    "total",
    "score",
    "repeats",
    "started_on",
    "finished_on",
    "started_on_unknown",
    "finished_on_unknown",
    "notes",
)


ACTIVITY_KIND_BY_FIELD = {field: f"{field}_changed" for field in TRACKED_ACTIVITY_FIELDS}


def activity_value(value: Any) -> Any:
    if isinstance(value, Decimal):
        return float(value)
    if isinstance(value, (date, datetime)):
        return value.isoformat()
    return value


def tracking_snapshot(entry: TrackingEntry) -> dict[str, Any]:
    return {
        "status": entry.status,
        "progress": activity_value(entry.progress),
        "total": entry.total,
        "score": activity_value(entry.score),
        "repeats": entry.repeats,
        "playthrough": entry.playthrough,
        "started_on": activity_value(entry.started_on),
        "finished_on": activity_value(entry.finished_on),
        "started_on_unknown": entry.started_on_unknown,
        "finished_on_unknown": entry.finished_on_unknown,
        "notes": entry.notes,
    }


def record_created_event(entry: TrackingEntry, *, source: str = "create") -> None:
    TrackingEvent.objects.create(
        entry=entry,
        kind="created",
        payload={
            "field": "tracking",
            "from": None,
            "to": tracking_snapshot(entry),
            "source": source,
        },
    )


def record_change_events(
    entry: TrackingEntry,
    before: dict[str, Any],
    *,
    source: str,
    extra_by_field: dict[str, dict[str, Any]] | None = None,
) -> None:
    after = tracking_snapshot(entry)
    events = []
    for field in TRACKED_ACTIVITY_FIELDS:
        if before[field] == after[field]:
            continue
        payload = {
            "field": field,
            "from": before[field],
            "to": after[field],
            "source": source,
        }
        if extra_by_field and field in extra_by_field:
            payload.update(extra_by_field[field])
        events.append(
            TrackingEvent(
                entry=entry,
                kind=ACTIVITY_KIND_BY_FIELD[field],
                payload=payload,
            )
        )
    if events:
        TrackingEvent.objects.bulk_create(events)
