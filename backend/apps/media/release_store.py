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
    write_release_definitions(media, source, definitions)
    removed = _remove_stale_events(
        media,
        source,
        [definition["source_event_id"] for definition in definitions],
        reconcile_since if reconcile_since is not None else refreshed_at,
    )
    mark_schedule_refreshed(media, source, refreshed_at)
    return len(definitions), removed


def write_release_definitions(media: MediaItem, source: str, definitions: list[ReleaseDefinition]) -> None:
    """Write a work's schedule rows from one source, inside the caller's transaction. Every writer goes here.

    An episode keeps one row (unique_release_episode) even when the provider gives it a new id, so the row keeps
    its notification deliveries and the episode is not announced again. Every definition's row is chosen
    before any is written, so ids that moved between episodes in one refresh resolve together.
    """
    # Writers of one work take turns, so two that both find an episode missing cannot each insert a row for it.
    list(MediaItem.objects.select_for_update().filter(pk=media.pk).values_list("pk", flat=True))
    # A provider listing one episode twice names it by the last entry.
    definitions = list({
        _episode_key(definition) or ("id", definition["source_event_id"]): definition for definition in definitions
    }.values())
    by_id = {
        event.source_event_id: event
        for event in ReleaseEvent.objects.select_for_update().filter(
            source=source, source_event_id__in=[definition["source_event_id"] for definition in definitions],
        )
    }
    episode_rows = {
        (event.season_number, event.episode_number): event
        for event in ReleaseEvent.objects.select_for_update().filter(
            media=media, source=source, kind=ReleaseEvent.Kind.EPISODE,
        )
    }
    keyed = [_episode_key(definition) for definition in definitions]
    claimed = {episode_rows[key].pk for key in keyed if key in episode_rows}
    targets: list[tuple[ReleaseDefinition, ReleaseEvent | None]] = []
    for definition, key in zip(definitions, keyed):
        event = episode_rows.get(key) if key is not None else None
        if event is None:
            event = by_id.get(definition["source_event_id"])
            if event is not None and key is not None:
                if event.pk in claimed:
                    event = None
                else:
                    claimed.add(event.pk)
        targets.append((definition, event))

    # A row whose id another row takes, and which no definition keeps, names an episode the provider no
    # longer lists under it.
    kept = {event.pk for _definition, event in targets if event is not None}
    ReleaseEvent.objects.filter(pk__in=[event.pk for event in by_id.values() if event.pk not in kept]).delete()
    # Rows trading ids let go of theirs first, so no two rows hold one id at a time.
    moving = [
        event.pk for definition, event in targets
        if event is not None and event.source_event_id != definition["source_event_id"]
    ]
    for pk in moving:
        ReleaseEvent.objects.filter(pk=pk).update(source_event_id=f"~{pk}")

    for definition, event in targets:
        source_event_id = definition["source_event_id"]
        values = {key: value for key, value in definition.items() if key != "source_event_id"}
        if event is None:
            event, _ = ReleaseEvent.objects.select_for_update().get_or_create(
                source=source,
                source_event_id=source_event_id,
                defaults={"media": media, **values},
            )
        if (
            event.pk in moving
            or event.media_id != media.id
            or any(getattr(event, key) != value for key, value in values.items())
        ):
            for key, value in values.items():
                setattr(event, key, value)
            event.source_event_id = source_event_id
            event.media = media
            event.save(update_fields=[*values, "source_event_id", "media", "updated_at"])


def _episode_key(definition: ReleaseDefinition) -> tuple[int | None, int | None] | None:
    if definition.get("kind", ReleaseEvent.Kind.EPISODE) != ReleaseEvent.Kind.EPISODE:
        return None
    return definition.get("season_number"), definition.get("episode_number")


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
