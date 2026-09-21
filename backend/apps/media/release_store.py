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
    for definition in definitions:
        source_event_id = definition["source_event_id"]
        valid_source_ids.append(source_event_id)
        ReleaseEvent.objects.update_or_create(
            source=source,
            source_event_id=source_event_id,
            defaults={
                "media": media,
                **{key: value for key, value in definition.items() if key != "source_event_id"},
            },
        )
    removed = _remove_stale_future_events(media, source, valid_source_ids, refreshed_at)
    _mark_schedule_refreshed(media, source, refreshed_at)
    return len(definitions), removed

def _remove_stale_future_events(
    media: MediaItem,
    source: str,
    valid_source_ids: list[str],
    refreshed_at: datetime,
) -> int:
    stale = ReleaseEvent.objects.filter(media=media, source=source, airs_at__gte=refreshed_at)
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
