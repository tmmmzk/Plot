"""Tracking writes lock the media first, then entries, then episode watches.

Call these helpers inside the mutation's transaction. Locking joined rows in one
SELECT does not guarantee this order, so acquire the media lock separately.
"""

from django.shortcuts import get_object_or_404

from .models import EpisodeWatch, MediaItem, TrackingEntry


def lock_tracking_entry(user, entry_id: int, **filters) -> TrackingEntry:
    entries = TrackingEntry.objects.filter(user=user, pk=entry_id, **filters)
    media = get_object_or_404(
        MediaItem.objects.select_for_update(), pk__in=entries.values("media_id"),
    )
    entry = get_object_or_404(entries.select_for_update(of=("self",)))
    entry.media = media
    return entry


def lock_episode_watch(user, watch_id: int) -> EpisodeWatch:
    watches = EpisodeWatch.objects.filter(pk=watch_id, entry__user=user)
    entry_id = get_object_or_404(watches.only("entry_id")).entry_id
    entry = lock_tracking_entry(user, entry_id)
    watch = get_object_or_404(watches.select_for_update(of=("self",)))
    watch.entry = entry
    return watch
