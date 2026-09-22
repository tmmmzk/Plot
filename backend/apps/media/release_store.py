from __future__ import annotations

from datetime import UTC, date, datetime, timedelta

from django.db import transaction
from django.utils import timezone

from .models import MediaItem, ReleaseEvent, ReleaseScheduleSync
from .release_types import ReleaseDefinition, ReleaseScheduleSnapshot


def _event_day(definition: ReleaseDefinition) -> date:
    scheduled_on = definition.get("scheduled_on")
    if scheduled_on is not None:
        return scheduled_on
    airs_at = definition.get("airs_at")
    if airs_at is None:
        raise ValueError("A release definition needs scheduled_on or airs_at")
    if timezone.is_naive(airs_at):
        airs_at = timezone.make_aware(airs_at, timezone=UTC)
    return timezone.localtime(airs_at).date()


def _event_key(definition: ReleaseDefinition) -> str:
    explicit = str(definition.get("event_key") or "").strip()
    if explicit:
        return explicit[:160]
    if definition.get("kind") == ReleaseEvent.Kind.EPISODE:
        return f"episode:{definition.get('season_number') or 0}:{definition.get('episode_number')}"
    return f"release:{definition['source_event_id']}"


def _next_refresh_at(media: MediaItem, refreshed_at: datetime) -> datetime:
    metadata = media.metadata if isinstance(media.metadata, dict) else {}
    normalized = metadata.get("normalized") if isinstance(metadata.get("normalized"), dict) else {}
    status = str(normalized.get("media_status") or "").strip().upper().replace("-", "_").replace(" ", "_")
    if status in {"RELEASING", "ONGOING", "RETURNING_SERIES", "CURRENTLY_AIRING", "IN_PRODUCTION"}:
        return refreshed_at + timedelta(hours=6)
    if status in {"NOT_YET_RELEASED", "PLANNED", "UPCOMING", "PILOT"}:
        return refreshed_at + timedelta(hours=12)
    if status in {"ENDED", "FINISHED", "RELEASED", "CANCELLED", "CANCELED"}:
        return refreshed_at + timedelta(days=180)
    return refreshed_at + timedelta(days=1)


@transaction.atomic
def persist_release_definitions(
    media: MediaItem,
    source: str,
    definitions: list[ReleaseDefinition],
    refreshed_at: datetime,
) -> tuple[int, int]:
    """Compatibility wrapper for an authoritative future schedule snapshot."""
    return persist_release_snapshot(
        media,
        ReleaseScheduleSnapshot(
            source=source,
            definitions=definitions,
            fetched_at=refreshed_at,
            scope="full_future",
        ),
    )


@transaction.atomic
def persist_release_snapshot(
    media: MediaItem,
    snapshot: ReleaseScheduleSnapshot,
) -> tuple[int, int]:
    """Reconcile one normalized provider snapshot without over-deleting partial data."""
    valid_event_keys: list[str] = []
    for definition in snapshot.definitions:
        event_key = _event_key(definition)
        valid_event_keys.append(event_key)
        values = {
            "source_event_id": definition["source_event_id"],
            "kind": definition.get("kind", ReleaseEvent.Kind.EPISODE),
            "season_number": definition.get("season_number"),
            "episode_number": definition.get("episode_number"),
            "label": str(definition.get("label") or "")[:160],
            "precision": definition.get("precision", ReleaseEvent.Precision.DATETIME),
            "scheduled_on": _event_day(definition),
            "scheduled_at": definition.get("scheduled_at", definition.get("airs_at"))
            if definition.get("precision", ReleaseEvent.Precision.DATETIME) == ReleaseEvent.Precision.DATETIME
            else None,
            "airs_at": definition.get("airs_at"),
            "status": ReleaseEvent.Status.SCHEDULED,
            "cancelled_at": None,
        }
        candidates = ReleaseEvent.all_objects.filter(media=media, source=snapshot.source)
        event = candidates.filter(event_key=event_key).order_by("-updated_at", "-id").first()
        if event is None:
            event = candidates.filter(source_event_id=definition["source_event_id"]).order_by("-updated_at", "-id").first()
        if event is None and values["kind"] == ReleaseEvent.Kind.EPISODE:
            event = candidates.filter(
                kind=ReleaseEvent.Kind.EPISODE,
                season_number=values["season_number"],
                episode_number=values["episode_number"],
            ).order_by("-updated_at", "-id").first()
        if event is None:
            ReleaseEvent.all_objects.create(
                media=media,
                source=snapshot.source,
                event_key=event_key,
                **values,
            )
        else:
            event.event_key = event_key
            for field, value in values.items():
                setattr(event, field, value)
            event.save(update_fields=["event_key", *values, "updated_at"])

    removed = _cancel_missing_events(media, snapshot, valid_event_keys)
    _mark_schedule_refreshed(media, snapshot.source, snapshot.fetched_at)
    return len(snapshot.definitions), removed

def _cancel_missing_events(
    media: MediaItem,
    snapshot: ReleaseScheduleSnapshot,
    valid_event_keys: list[str],
) -> int:
    if snapshot.scope == "next_only":
        return 0
    stale = ReleaseEvent.all_objects.filter(
        media=media,
        source=snapshot.source,
        status=ReleaseEvent.Status.SCHEDULED,
    )
    if snapshot.scope == "full_future":
        stale = stale.filter(scheduled_on__gte=timezone.localdate(snapshot.fetched_at))
    elif snapshot.scope == "season":
        stale = stale.filter(season_number=snapshot.season_number)
    elif snapshot.scope == "date_range":
        if snapshot.range_start is not None:
            stale = stale.filter(scheduled_on__gte=snapshot.range_start)
        if snapshot.range_end is not None:
            stale = stale.filter(scheduled_on__lt=snapshot.range_end)
    if valid_event_keys:
        stale = stale.exclude(event_key__in=valid_event_keys)
    count = stale.count()
    if count:
        stale.update(status=ReleaseEvent.Status.CANCELLED, cancelled_at=snapshot.fetched_at)
    return count


def _mark_schedule_refreshed(media: MediaItem, source: str, refreshed_at: datetime) -> None:
    ReleaseScheduleSync.objects.update_or_create(
        media=media,
        source=source,
        defaults={
            "refreshed_at": refreshed_at,
            "last_attempted_at": refreshed_at,
            "next_refresh_at": _next_refresh_at(media, refreshed_at),
            "status": ReleaseScheduleSync.Status.READY,
            "last_error": "",
            "lease_token": None,
            "lease_expires_at": None,
        },
    )


def mark_schedule_failed(media: MediaItem, source: str, error: str, *, attempted_at: datetime | None = None) -> None:
    attempted_at = attempted_at or timezone.now()
    existing = ReleaseScheduleSync.objects.filter(media=media, source=source).first()
    refreshed_at = existing.refreshed_at if existing is not None else None
    ReleaseScheduleSync.objects.update_or_create(
        media=media,
        source=source,
        defaults={
            "refreshed_at": refreshed_at,
            "last_attempted_at": attempted_at,
            "next_refresh_at": attempted_at + timedelta(minutes=5),
            "status": ReleaseScheduleSync.Status.FAILED,
            "last_error": str(error)[:500],
            "lease_token": None,
            "lease_expires_at": None,
        },
    )
