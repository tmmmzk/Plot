from __future__ import annotations

import logging
import time
from collections import defaultdict, deque
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Callable

from django.conf import settings
from django.utils import timezone

from apps.providers.models import ProviderConfig
from .models import MediaItem, ReleaseScheduleSync, TrackingEntry
from .release_dates import _exact_release_date
from .release_providers.anilist import fetch_anilist_airing_schedules, sync_anilist_release_events
from .release_providers.igdb import sync_igdb_release_events
from .release_providers.metadata import SCHEDULE_MEDIA_TYPES, sync_metadata_release_events
from .release_providers.tmdb import sync_tmdb_release_events
from .release_store import mark_schedule_failed
from .release_types import (
    ANILIST_SOURCE, IGDB_SOURCE, METADATA_SOURCE, TMDB_SOURCE,
    ReleaseScheduleError, ReleaseSyncResult,
)

logger = logging.getLogger(__name__)

# Paused works stay on the calendar so their releases are there when the user comes back; dropped ones leave it.
INACTIVE_SCHEDULE_STATUSES = {TrackingEntry.Status.DROPPED}
# Works sent to the providers together; the worker's time budget is checked between these groups.
SCHEDULE_REFRESH_GROUP = 5
NEVER_REFRESHED = datetime.min.replace(tzinfo=UTC)


@dataclass(frozen=True)
class ScheduleRefreshResult:
    refreshed: int = 0
    # Works that failed on their own and now wait for a retry.
    failed: int = 0
    # Works skipped because their provider turned out to lack or reject its credentials during the pass.
    # Works of a switched-off provider are not candidates at all, so a deliberate setting is not reported.
    blocked: int = 0
    # Due works left for a later pass by the work or time limit.
    deferred: int = 0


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
    syncs = ReleaseScheduleSync.objects.filter(media_id__in=entries, refreshed_at__isnull=False)
    refreshed_by_source = {(sync.media_id, sync.source): sync.refreshed_at for sync in syncs}
    refreshed_values = [refreshed_by_source[key] for key in expected if key in refreshed_by_source]
    stale = [
        entries[media_id].media
        for media_id, source in expected
        if source is None or refreshed_by_source.get((media_id, source), NEVER_REFRESHED) < cutoff
    ]
    return stale, max(refreshed_values) if refreshed_values else None


def release_schedule_freshness(entries: dict[int, TrackingEntry]) -> tuple[bool, datetime | None]:
    stale, refreshed_at = _schedule_freshness(entries)
    return bool(stale), refreshed_at


def refresh_stale_release_schedules(
    limit: int, time_budget: float, clock: Callable[[], float] = time.monotonic,
) -> ScheduleRefreshResult:
    """Refresh up to `limit` tracked works with the oldest schedules, independently of calendar visits.

    Works go to the providers a few at a time, and no new group starts once `time_budget` seconds have
    passed. A group already running is not interrupted, so a pass can overrun the budget by one group.
    A work that fails waits for its retry time so it cannot hold the front of the queue. Works of a
    switched-off provider are left out before any are chosen. A provider found to lack or reject its
    credentials is skipped for the rest of the pass without counting against its works, and the next
    works take their places.
    """
    started = clock()
    pending = deque(_due_schedule_media())
    blocked_sources: set[str] = set()
    refreshed = failed = blocked = 0
    failed_ids: set[int] = set()
    while pending and refreshed + failed < limit and clock() - started < time_budget:
        group: list[MediaItem] = []
        while pending and len(group) < min(SCHEDULE_REFRESH_GROUP, limit - refreshed - failed):
            media = pending.popleft()
            if _schedule_adapter_for_media(media) in blocked_sources:
                blocked += 1
            else:
                group.append(media)
        if not group:
            break
        group_started = timezone.now()
        try:
            sync_release_events(group)
        except ReleaseScheduleError as exc:
            blocked_sources |= exc.blocked_sources
            failed_ids |= exc.failed_media_ids
            logger.warning("Release schedule refresh failed: %s", exc)
        # Count what was stored rather than what was sent, so a skipped or aborted work is not a success.
        succeeded = set(
            ReleaseScheduleSync.objects.filter(media__in=group, refreshed_at__gte=group_started)
            .values_list("media_id", flat=True)
        )
        for media in group:
            if media.id in succeeded:
                refreshed += 1
            elif media.id not in failed_ids and _schedule_adapter_for_media(media) in blocked_sources:
                blocked += 1
            else:
                mark_schedule_failed(media, schedule_source_for_media(media), timezone.now())
                failed += 1
    left_blocked = sum(_schedule_adapter_for_media(media) in blocked_sources for media in pending)
    return ScheduleRefreshResult(refreshed, failed, blocked + left_blocked, len(pending) - left_blocked)


def _due_schedule_media() -> list[MediaItem]:
    """Stale works that may be tried now, never-refreshed first and then oldest, in a stable order."""
    stale, _refreshed_at = _schedule_freshness(latest_schedule_entries())
    now = timezone.now()
    states = {
        (state.media_id, state.source): state
        for state in ReleaseScheduleSync.objects.filter(media__in=stale)
    }
    enabled = set(ProviderConfig.objects.filter(enabled=True).values_list("provider_key", flat=True))
    due = []
    for media in stale:
        state = states.get((media.id, schedule_source_for_media(media)))
        if state is not None and state.retry_at is not None and state.retry_at > now:
            continue
        adapter = _schedule_adapter_for_media(media)
        if adapter != METADATA_SOURCE and adapter not in enabled:
            continue
        refreshed_at = state.refreshed_at if state is not None else None
        due.append((refreshed_at or NEVER_REFRESHED, media.id, media))
    return [media for _refreshed_at, _media_id, media in sorted(due, key=lambda item: item[:2])]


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
    blocked_sources: set[str] = set()
    failed_media_ids: set[int] = set()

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
            blocked_sources |= exc.blocked_sources
            failed_media_ids |= exc.failed_media_ids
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
        raise ReleaseScheduleError(
            " · ".join(dict.fromkeys(errors)), blocked_sources=blocked_sources, failed_media_ids=failed_media_ids,
        )
    return ReleaseSyncResult(
        media_count=len(unique_media),
        event_count=event_count,
        removed_event_count=removed_event_count,
        refreshed_at=refreshed_at,
    )

__all__ = [
    "ReleaseScheduleError", "ReleaseSyncResult", "ScheduleRefreshResult", "fetch_anilist_airing_schedules",
    "latest_schedule_entries", "refresh_release_events_for_user", "release_schedule_freshness",
    "refresh_stale_release_schedules",
    "schedule_source_for_media", "sync_anilist_release_events", "sync_igdb_release_events",
    "sync_metadata_release_events", "sync_release_events", "sync_tmdb_release_events",
]
