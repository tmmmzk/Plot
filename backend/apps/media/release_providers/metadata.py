from __future__ import annotations

from django.utils import timezone

from ..models import MediaItem, ReleaseEvent
from ..release_dates import _date_only_datetime, _exact_release_date
from ..release_store import persist_release_definitions
from ..release_types import METADATA_SOURCE, ReleaseDefinition, ReleaseSyncResult

CALENDAR_MEDIA_TYPES = {
    MediaItem.MediaType.MOVIE, MediaItem.MediaType.TV, MediaItem.MediaType.ANIME,
    MediaItem.MediaType.MANGA, MediaItem.MediaType.GAME, MediaItem.MediaType.BOOK,
}

def sync_metadata_release_events(media: list[MediaItem]) -> ReleaseSyncResult:
    refreshed_at = timezone.now()
    event_count = 0
    removed_event_count = 0
    label_by_type = {
        MediaItem.MediaType.MOVIE: "개봉",
        MediaItem.MediaType.TV: "공개",
        MediaItem.MediaType.ANIME: "방영 시작",
        MediaItem.MediaType.MANGA: "출간",
        MediaItem.MediaType.GAME: "출시",
        MediaItem.MediaType.BOOK: "출간",
    }
    unique_media = {
        item.id: item
        for item in media
        if item.id and item.media_type in CALENDAR_MEDIA_TYPES
    }
    for item in unique_media.values():
        source = item.primary_provider or METADATA_SOURCE
        release_date = _exact_release_date(item)
        definitions: list[ReleaseDefinition] = []
        if release_date is not None:
            definitions.append({
                "source_event_id": f"release:{item.id}",
                "event_key": "release:primary",
                "kind": ReleaseEvent.Kind.RELEASE,
                "season_number": None,
                "episode_number": None,
                "label": label_by_type.get(item.media_type, "공개"),
                "precision": ReleaseEvent.Precision.DATE,
                "scheduled_on": release_date,
                "airs_at": _date_only_datetime(release_date),
            })
        saved, removed = persist_release_definitions(item, source, definitions, refreshed_at)
        event_count += saved
        removed_event_count += removed
    return ReleaseSyncResult(len(unique_media), event_count, removed_event_count, refreshed_at)
