from __future__ import annotations

from datetime import datetime

from django.db import transaction

from .models import MediaItem, ReleaseEvent, ReleaseScheduleSync
from .release_types import ReleaseDefinition


@transaction.atomic
def persist_release_definitions(
    media: MediaItem,
    source: str,
    definitions: list[ReleaseDefinition],
    refreshed_at: datetime,
) -> tuple[int, int]:
    """Store one provider's normalized schedule and reconcile future rows."""
    valid_source_ids: list[str] = []
    existing = {
        event.source_event_id: event
        for event in ReleaseEvent.objects.select_for_update().filter(
            source=source,
            source_event_id__in=[definition["source_event_id"] for definition in definitions],
        )
    }
    for definition in definitions:
        source_event_id = definition["source_event_id"]
        valid_source_ids.append(source_event_id)
        values = {key: value for key, value in definition.items() if key != "source_event_id"}
        event = existing.get(source_event_id)
        if event is None:
            event, _ = ReleaseEvent.objects.select_for_update().get_or_create(
                source=source,
                source_event_id=source_event_id,
                defaults={"media": media, **values},
            )
            existing[source_event_id] = event
        if event.media_id != media.id or any(getattr(event, key) != value for key, value in values.items()):
            for key, value in values.items():
                setattr(event, key, value)
            event.media = media
            event.save(update_fields=[*values, "media", "updated_at"])
    removed = _remove_stale_future_events(media, source, valid_source_ids, refreshed_at)
    _mark_schedule_refreshed(media, source, refreshed_at)
    return len(definitions), removed

def _remove_stale_future_events(
    media: MediaItem,
    source: str,
    valid_source_ids: list[str],
    refreshed_at: datetime,
) -> int:
    stale = ReleaseEvent.objects.filter(media=media, source=source)
    if source != "igdb":
        stale = stale.filter(airs_at__gte=refreshed_at)
    if valid_source_ids:
        stale = stale.exclude(source_event_id__in=valid_source_ids)
    count = stale.count()
    if count:
        stale.delete()
    return count


def _mark_schedule_refreshed(media: MediaItem, source: str, refreshed_at: datetime) -> None:
    ReleaseScheduleSync.objects.update_or_create(
        media=media,
        source=source,
        defaults={"refreshed_at": refreshed_at},
    )
