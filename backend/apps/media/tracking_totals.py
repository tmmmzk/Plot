"""Provider-derived totals: a work record's, and a TV series record's whole episode count. A season record keeps the
count its season had when added. A series that counts its seasons has the provider's total whatever else was stored,
and the progress of its regular seasons is counted again under it, finished or not; before any is recorded, as when
its seasons could not be read at adding, it keeps the progress the user gave. A series that keeps its own progress
has the user's total, as a work's is once it differs from the provider's."""

from decimal import Decimal

from django.db import transaction
from django.db.models import Max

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


def counted_series_progress(series: TrackingEntry) -> Decimal:
    """Each regular season's furthest playthrough, added up, finished or not; none counts nothing."""
    furthest = (
        TrackingEntry.objects.filter(parent_entry=series, season_number__gte=1)
        .values("season_number")
        .annotate(value=Max("progress"))
    )
    return normalize_progress(sum(row["value"] for row in furthest), series.total)


def _set_total(entry: TrackingEntry, total: int, *, source: str) -> None:
    before = tracking_snapshot(entry)
    entry.total = total
    if entry.season_entries.filter(season_number__gte=1).exists():
        entry.progress = counted_series_progress(entry)
    elif entry.status == TrackingEntry.Status.COMPLETED and entry.counts_its_own_total:
        entry.progress = total
    else:
        entry.progress = normalize_progress(entry.progress, total)
    entry.save(update_fields=["total", "progress", "updated_at"])
    record_change_events(entry, before, source=source, origin=TrackingEvent.Origin.PROVIDER)


def reconcile_entry_totals(media: MediaItem, previous_total: int | None) -> None:
    """Called while the detail update holds the media lock, in the same transaction.

    Shared metadata changes apply to all users. Preserve totals that differ from
    the old provider total, since those may have been set by the user; a series
    that counts its seasons has none of the user's.
    """
    total = provider_total(media)
    if total is None:
        return
    entries = _provider_total_entries(media).select_for_update(of=("self",)).order_by("pk")
    for entry in entries:
        if entry.total == total or (
            entry.total is not None and entry.total != previous_total and not entry.counts_seasons
        ):
            continue
        _set_total(entry, total, source="metadata_refresh")


def follow_provider_total(series: TrackingEntry) -> None:
    """A series starting to count its seasons leaves the total the user kept for the provider's."""
    total = provider_total(series.media)
    if total is not None and total != series.total:
        _set_total(series, total, source="metadata_sync")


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
