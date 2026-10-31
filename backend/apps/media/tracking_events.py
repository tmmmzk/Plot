"""Activity events that record what changed on a tracking entry."""
from datetime import date, datetime
from decimal import Decimal
from typing import Any

from .models import TrackingEntry, TrackingEvent

# The sources of the provider's changes before events kept who made them.
LEGACY_PROVIDER_SOURCES = {"metadata_sync", "metadata_refresh"}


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
    origin: str = TrackingEvent.Origin.USER,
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
                origin=origin,
            )
        )
    if events:
        TrackingEvent.objects.bulk_create(events)


def legacy_event_origin(entry_kind: str, source: str) -> str:
    """Who made an event stored before events kept it, as migration 0068 and restoring an older backup read it: a
    series record's change its season made had the source prefixed with `season_`, and the provider's changes had
    their own sources. A season record's own `season_tracking_created` was the user adding it."""
    if source in LEGACY_PROVIDER_SOURCES:
        return TrackingEvent.Origin.PROVIDER
    if entry_kind == TrackingEntry.Kind.TV_SERIES and source.startswith("season_"):
        return TrackingEvent.Origin.SEASON
    return TrackingEvent.Origin.USER
