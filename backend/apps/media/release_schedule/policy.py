from __future__ import annotations

from apps.media.models import MediaItem, TrackingEntry
from apps.media.release_dates import _exact_release_date
from apps.media.release_providers.metadata import CALENDAR_MEDIA_TYPES
from apps.media.release_types import ANILIST_SOURCE, IGDB_SOURCE, METADATA_SOURCE, TMDB_SOURCE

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
    if media.media_type in CALENDAR_MEDIA_TYPES and _exact_release_date(media) is not None:
        return media.primary_provider or METADATA_SOURCE
    return None


def schedule_adapter_for_media(media: MediaItem) -> str | None:
    source = schedule_source_for_media(media)
    if source in {ANILIST_SOURCE, TMDB_SOURCE, IGDB_SOURCE}:
        return source
    return METADATA_SOURCE if source is not None else None


def latest_schedule_entries(user) -> dict[int, TrackingEntry]:
    """Return the latest top-level tracking eligible to consume a schedule."""
    entries = (
        TrackingEntry.objects.filter(user=user, season_number__isnull=True)
        .select_related("media")
        .order_by("media_id", "-playthrough", "-id")
    )
    latest: dict[int, TrackingEntry] = {}
    for entry in entries:
        latest.setdefault(entry.media_id, entry)
    return {
        media_id: entry
        for media_id, entry in latest.items()
        if entry.status not in INACTIVE_SCHEDULE_STATUSES
        and schedule_source_for_media(entry.media) is not None
    }
