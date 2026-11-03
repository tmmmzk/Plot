from __future__ import annotations

from datetime import datetime, timedelta

from django.conf import settings
from django.db import transaction
from django.utils import timezone

from .media_summary import MAX_RETRY_DELAY
from .models import MediaItem, ReleaseEvent, ReleaseScheduleSync
from .release_types import ReleaseDefinition

SCHEDULE_RETRY_DELAY = timedelta(minutes=5)


def schedule_refresh_cutoff() -> datetime:
    """Schedules refreshed before this are due for the worker again."""
    refresh_seconds = max(int(getattr(settings, "PLOT_RELEASE_SCHEDULE_REFRESH_SECONDS", 86_400)), 60)
    return timezone.now() - timedelta(seconds=refresh_seconds)


@transaction.atomic
def persist_release_definitions(
    media: MediaItem,
    source: str,
    definitions: list[ReleaseDefinition],
    refreshed_at: datetime,
    *,
    reconcile_since: datetime | None = None,
) -> tuple[int, int]:
    """Store schedules and remove absent rows within the fetched time horizon."""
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
        if values.get("kind", ReleaseEvent.Kind.EPISODE) == ReleaseEvent.Kind.EPISODE:
            event = _episode_row(media, source, values, event)
        if event is None:
            event, _ = ReleaseEvent.objects.select_for_update().get_or_create(
                source=source,
                source_event_id=source_event_id,
                defaults={"media": media, **values},
            )
            existing[source_event_id] = event
        if (
            event.source_event_id != source_event_id
            or event.media_id != media.id
            or any(getattr(event, key) != value for key, value in values.items())
        ):
            for key, value in values.items():
                setattr(event, key, value)
            event.source_event_id = source_event_id
            event.media = media
            event.save(update_fields=[*values, "source_event_id", "media", "updated_at"])
            existing[source_event_id] = event
    removed = _remove_stale_events(
        media, source, valid_source_ids, reconcile_since if reconcile_since is not None else refreshed_at,
    )
    mark_schedule_refreshed(media, source, refreshed_at)
    return len(definitions), removed

def _episode_row(media: MediaItem, source: str, values: dict, by_id: ReleaseEvent | None) -> ReleaseEvent | None:
    """The one row an episode keeps, even when the provider gives the episode a new id.

    The row keeps its notification deliveries, so an episode whose id changed is not announced again. A row
    the new id belonged to, now naming another episode, gives way to the episode's own row.
    """
    episode_row = ReleaseEvent.objects.select_for_update().filter(
        media=media,
        source=source,
        kind=ReleaseEvent.Kind.EPISODE,
        season_number=values.get("season_number"),
        episode_number=values.get("episode_number"),
    ).first()
    if episode_row is None:
        return by_id
    if by_id is not None and by_id.pk != episode_row.pk:
        by_id.delete()
    return episode_row


def _remove_stale_events(
    media: MediaItem,
    source: str,
    valid_source_ids: list[str],
    reconcile_since: datetime,
) -> int:
    stale = ReleaseEvent.objects.filter(media=media, source=source, airs_at__gte=reconcile_since)
    if valid_source_ids:
        stale = stale.exclude(source_event_id__in=valid_source_ids)
    count = stale.count()
    if count:
        stale.delete()
    return count


def mark_schedule_refreshed(media: MediaItem, source: str, refreshed_at: datetime) -> None:
    ReleaseScheduleSync.objects.update_or_create(
        media=media,
        source=source,
        defaults={"refreshed_at": refreshed_at, "failures": 0, "retry_at": None},
    )


def mark_schedule_failed(media: MediaItem, source: str, failed_at: datetime) -> None:
    """Push a work back by a delay that doubles with each consecutive failure, up to a day."""
    state, _ = ReleaseScheduleSync.objects.get_or_create(media=media, source=source)
    state.failures += 1
    state.retry_at = failed_at + min(SCHEDULE_RETRY_DELAY * 2 ** min(state.failures - 1, 16), MAX_RETRY_DELAY)
    state.save(update_fields=["failures", "retry_at"])
