from __future__ import annotations

from datetime import datetime
from typing import Any

from django.utils import timezone

from apps.media.models import MediaItem, ReleaseScheduleSync
from apps.media.release_store import persist_release_snapshot
from apps.media.release_types import (
    ANILIST_SOURCE,
    IGDB_SOURCE,
    METADATA_SOURCE,
    TMDB_SOURCE,
    ReleaseScheduleSnapshot,
    ReleaseSyncResult,
)
from apps.providers.models import ProviderConfig

from .normalizers import (
    anilist_snapshot,
    igdb_snapshot,
    metadata_snapshot,
    tmdb_movie_snapshot,
    tmdb_tv_snapshot,
)
from .policy import schedule_adapter_for_media, schedule_source_for_media


def _tmdb_region() -> str:
    provider = ProviderConfig.objects.filter(provider_key=TMDB_SOURCE).only("settings").first()
    locale = str((provider.settings if provider else {}).get("locale", "ko-KR"))
    parts = locale.replace("_", "-").split("-")
    return parts[-1].upper() if len(parts) > 1 and len(parts[-1]) == 2 else "US"


def initial_release_snapshot(
    media: MediaItem,
    raw: dict[str, Any] | None,
    structure: dict[str, Any] | None = None,
    *,
    fetched_at: datetime | None = None,
) -> ReleaseScheduleSnapshot | None:
    fetched_at = fetched_at or timezone.now()
    raw = raw if isinstance(raw, dict) else {}
    adapter = schedule_adapter_for_media(media)
    if adapter == ANILIST_SOURCE:
        return anilist_snapshot(media, raw, fetched_at)
    if adapter == TMDB_SOURCE and media.media_type == MediaItem.MediaType.MOVIE:
        return tmdb_movie_snapshot(media, raw, fetched_at, region=_tmdb_region())
    if adapter == TMDB_SOURCE and media.media_type == MediaItem.MediaType.TV:
        return tmdb_tv_snapshot(media, raw, structure, fetched_at)
    if adapter == IGDB_SOURCE:
        return igdb_snapshot(media, raw, fetched_at)
    if adapter == METADATA_SOURCE:
        return metadata_snapshot(media, schedule_source_for_media(media) or METADATA_SOURCE, fetched_at)
    return None


def hydrate_initial_release_schedule(
    media: MediaItem,
    raw: dict[str, Any] | None,
    structure: dict[str, Any] | None = None,
) -> ReleaseSyncResult:
    snapshot = initial_release_snapshot(media, raw, structure)
    now = timezone.now()
    if snapshot is None:
        return ReleaseSyncResult(0, 0, 0, now)
    event_count, removed = persist_release_snapshot(media, snapshot)
    if snapshot.scope != "full_future":
        ReleaseScheduleSync.objects.filter(media=media, source=snapshot.source).update(next_refresh_at=now)
    return ReleaseSyncResult(1, event_count, removed, snapshot.fetched_at)
