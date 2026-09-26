from __future__ import annotations

from collections import defaultdict
from datetime import UTC, datetime, timedelta
from typing import Callable

from django.conf import settings
from django.utils import timezone

from .models import MediaItem, ReleaseScheduleSync, TrackingEntry
from .release_dates import _exact_release_date
from .release_providers.anilist import fetch_anilist_airing_schedules, sync_anilist_release_events
from .release_providers.igdb import sync_igdb_release_events
from .release_providers.metadata import SCHEDULE_MEDIA_TYPES, sync_metadata_release_events
from .release_providers.tmdb import sync_tmdb_release_events
from .release_types import (
    ANILIST_SOURCE, IGDB_SOURCE, METADATA_SOURCE, TMDB_SOURCE,
    ReleaseScheduleError, ReleaseSyncResult,
)

INACTIVE_SCHEDULE_STATUSES = {TrackingEntry.Status.PAUSED, TrackingEntry.Status.DROPPED}

def schedule_source_for_media(media: MediaItem) -> str | None:
    if media.primary_provider == ANILIST_SOURCE and media.media_type == MediaItem.MediaType.ANIME:
        return ANILIST_SOURCE
    if media.primary_provider == TMDB_SOURCE and media.media_type in {
        MediaItem.MediaType.MOVIE,
        MediaItem.MediaType.TV,
    }:
        return TMDB_SOURCE
    if media.primary_provider == IGDB_SOURCE and media.media_type == MediaItem.MediaType.GAME:
        return IGDB_SOURCE
    if media.media_type in SCHEDULE_MEDIA_TYPES and _exact_release_date(media) is not None:
        return media.primary_provider or METADATA_SOURCE
    return None


def _schedule_adapter_for_media(media: MediaItem) -> str | None:
    if media.primary_provider == ANILIST_SOURCE and media.media_type == MediaItem.MediaType.ANIME:
        return ANILIST_SOURCE
    if media.primary_provider == TMDB_SOURCE and media.media_type in {
        MediaItem.MediaType.MOVIE,
        MediaItem.MediaType.TV,
    }:
        return TMDB_SOURCE
    if media.primary_provider == IGDB_SOURCE and media.media_type == MediaItem.MediaType.GAME:
        return IGDB_SOURCE
    if media.media_type in SCHEDULE_MEDIA_TYPES and _exact_release_date(media) is not None:
        return METADATA_SOURCE
    return None


def latest_schedule_entries(user=None) -> dict[int, TrackingEntry]:
    """Select schedulable works for one user, or deduplicate across active users."""
    entries = (
        TrackingEntry.objects.filter(season_number__isnull=True)
        .select_related("media")
        .defer("notes", "media__metadata")
        .order_by("user_id", "media_id", "-playthrough", "-id")
    )
    entries = entries.filter(user=user) if user is not None else entries.filter(user__is_active=True)
    latest: dict[tuple[int, int], TrackingEntry] = {}
    for entry in entries.iterator(chunk_size=500):
        latest.setdefault((entry.user_id, entry.media_id), entry)
    return {
        entry.media_id: entry
        for entry in latest.values()
        if entry.status not in INACTIVE_SCHEDULE_STATUSES
        and schedule_source_for_media(entry.media) is not None
    }


def _schedule_freshness(entries: dict[int, TrackingEntry]) -> tuple[list[MediaItem], datetime | None]:
    if not entries:
        return [], None
    refresh_seconds = max(int(getattr(settings, "PLOT_RELEASE_SCHEDULE_REFRESH_SECONDS", 86_400)), 60)
    cutoff = timezone.now() - timedelta(seconds=refresh_seconds)
    expected = {
        (media_id, schedule_source_for_media(entry.media))
        for media_id, entry in entries.items()
    }
    syncs = ReleaseScheduleSync.objects.filter(media_id__in=entries)
    refreshed_by_source = {(sync.media_id, sync.source): sync.refreshed_at for sync in syncs}
    refreshed_values = [refreshed_by_source[key] for key in expected if key in refreshed_by_source]
    stale = [
        entries[media_id].media
        for media_id, source in expected
        if source is None
        or refreshed_by_source.get((media_id, source), datetime.min.replace(tzinfo=UTC)) < cutoff
    ]
    return stale, max(refreshed_values) if refreshed_values else None


def release_schedule_freshness(entries: dict[int, TrackingEntry]) -> tuple[bool, datetime | None]:
    stale, refreshed_at = _schedule_freshness(entries)
    return bool(stale), refreshed_at


def refresh_stale_release_schedules() -> ReleaseSyncResult:
    """Refresh tracked works independently of calendar visits or notification rules."""
    stale, _refreshed_at = _schedule_freshness(latest_schedule_entries())
    return sync_release_events(stale)


def refresh_release_events_for_user(user) -> ReleaseSyncResult:
    entries = latest_schedule_entries(user)
    media = [entry.media for entry in entries.values()]
    return sync_release_events(media)


def sync_release_events(media: list[MediaItem]) -> ReleaseSyncResult:
    unique_media = {item.id: item for item in media if item.id and _schedule_adapter_for_media(item)}
    grouped: dict[str, list[MediaItem]] = defaultdict(list)
    for item in unique_media.values():
        grouped[_schedule_adapter_for_media(item) or METADATA_SOURCE].append(item)

    refreshed_at = timezone.now()
    event_count = 0
    removed_event_count = 0
    errors: list[str] = []

    adapters: list[tuple[str, Callable[[list[MediaItem]], ReleaseSyncResult]]] = [
        (ANILIST_SOURCE, sync_anilist_release_events),
        (TMDB_SOURCE, sync_tmdb_release_events),
        (IGDB_SOURCE, sync_igdb_release_events),
    ]
    for source, adapter in adapters:
        items = grouped.get(source, [])
        if not items:
            continue
        try:
            result = adapter(items)
        except ReleaseScheduleError as exc:
            errors.append(str(exc))
            continue
        refreshed_at = max(refreshed_at, result.refreshed_at)
        event_count += result.event_count
        removed_event_count += result.removed_event_count

    metadata_items = grouped.get(METADATA_SOURCE, [])
    if metadata_items:
        result = sync_metadata_release_events(metadata_items)
        refreshed_at = max(refreshed_at, result.refreshed_at)
        event_count += result.event_count
        removed_event_count += result.removed_event_count

    if errors:
        raise ReleaseScheduleError(" · ".join(dict.fromkeys(errors)))
    return ReleaseSyncResult(
        media_count=len(unique_media),
        event_count=event_count,
        removed_event_count=removed_event_count,
        refreshed_at=refreshed_at,
    )

__all__ = [
    "ReleaseScheduleError", "ReleaseSyncResult", "fetch_anilist_airing_schedules",
    "latest_schedule_entries", "refresh_release_events_for_user", "release_schedule_freshness",
    "refresh_stale_release_schedules",
    "schedule_source_for_media", "sync_anilist_release_events", "sync_igdb_release_events",
    "sync_metadata_release_events", "sync_release_events", "sync_tmdb_release_events",
]
