"""Provider-derived totals: a work record's, and a TV series record's whole episode count. A season record keeps the
count its season had when added. A TV series' progress stays its seasons' (or, without seasons, the user's) when
its total changes, finished or not."""

from django.db import transaction

from apps.providers.normalization import canonical_total

from .locking import lock_tracking_entry
from .media_summary import normalized_metadata
from .models import MediaItem, TrackingEntry, TrackingEvent
from .tracking_events import record_change_events, tracking_snapshot
from .tracking_state import normalize_progress


def provider_total(media: MediaItem) -> int | None:
    return canonical_total(
        media.media_type, normalized_metadata(media.primary_provider, media.media_type, media.metadata),
    )


def _provider_total_entries(media: MediaItem):
    return TrackingEntry.objects.filter(media=media, season_number__isnull=True)


def _set_total(entry: TrackingEntry, total: int, *, source: str) -> None:
    before = tracking_snapshot(entry)
    entry.total = total
    entry.progress = (
        total if entry.status == TrackingEntry.Status.COMPLETED and entry.counts_its_own_total
        else normalize_progress(entry.progress, total)
    )
    entry.save(update_fields=["total", "progress", "updated_at"])
    record_change_events(entry, before, source=source, origin=TrackingEvent.Origin.PROVIDER)


def reconcile_entry_totals(media: MediaItem, previous_total: int | None) -> None:
    """Called while the detail update holds the media lock, in the same transaction.

    Shared metadata changes apply to all users. Preserve totals that differ from
    the old provider total, since those may have been set by the user.
    """
    total = provider_total(media)
    if total is None:
        return
    entries = _provider_total_entries(media).select_for_update(of=("self",)).order_by("pk")
    for entry in entries:
        if entry.total == total or (entry.total is not None and entry.total != previous_total):
            continue
        _set_total(entry, total, source="metadata_refresh")


def sync_entry_total(entry: TrackingEntry) -> None:
    """Fill a missing total using fresh, locked data; also update the caller's instance."""
    if entry.total is not None or entry.season_number is not None:
        return
    # Most works without a provider total stay that way; skip the locks on every detail view.
    if provider_total(entry.media) is None:
        return
    with transaction.atomic():
        current = lock_tracking_entry(entry.user_id, entry.pk)
        if current.total is None and _provider_total_entries(current.media).filter(pk=current.pk).exists():
            total = provider_total(current.media)
            if total is not None:
                _set_total(current, total, source="metadata_sync")
        for field in ("total", "progress", "updated_at"):
            setattr(entry, field, getattr(current, field))
        entry.media = current.media


def sync_item_totals(user, media_id: int) -> None:
    """Fill the missing totals of a user's records of one work."""
    for entry in TrackingEntry.objects.filter(
        user=user, media_id=media_id, season_number__isnull=True, total__isnull=True,
    ).select_related("media"):
        sync_entry_total(entry)
