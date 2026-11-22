from __future__ import annotations

from django.utils import timezone

from ..models import MediaItem, ReleaseEvent
from ..release_dates import exact_release_date, date_only_fields
from ..release_store import persist_release_definitions
from ..release_types import METADATA_SOURCE, ReleaseDefinition, ReleaseSyncResult, release_name_fields

SCHEDULE_MEDIA_TYPES = {
    MediaItem.MediaType.MOVIE, MediaItem.MediaType.TV, MediaItem.MediaType.ANIME,
    MediaItem.MediaType.MANGA, MediaItem.MediaType.GAME, MediaItem.MediaType.BOOK,
}

def sync_metadata_release_events(media: list[MediaItem]) -> ReleaseSyncResult:
    refreshed_at = timezone.now()
    event_count = 0
    removed_event_count = 0
    unique_media = {
        item.id: item
        for item in media
        if item.id and item.media_type in SCHEDULE_MEDIA_TYPES
    }
    for item in unique_media.values():
        source = item.primary_provider or METADATA_SOURCE
        release_date = exact_release_date(item)
        definitions: list[ReleaseDefinition] = []
        if release_date is not None:
            definitions.append({
                "source_event_id": f"release:{item.id}",
                "kind": ReleaseEvent.Kind.RELEASE,
                "season_number": None,
                "episode_number": None,
                # Named by its work's kind where it is read.
                **release_name_fields(),
                **date_only_fields(release_date),
            })
        saved, removed = persist_release_definitions(item, source, definitions, refreshed_at)
        event_count += saved
        removed_event_count += removed
    return ReleaseSyncResult(len(unique_media), event_count, removed_event_count, refreshed_at)
