"""Tracking mutations: adding, editing, the quick progress control, other playthroughs and deleting.

A record is made in tracking_rows and a TV season's watches are kept in episode_watches. TV records follow the
rules in tv_records, which the entry points here hand them to.
Mutation entry points own their transaction; helpers run inside that transaction.
Acquire the media lock before entries or watches (see locking.py).
HTTP routes serialize the returned records and do not orchestrate synchronization.
"""
from django.db import transaction
from django.shortcuts import get_object_or_404

from apps.core.api_errors import ApiError
from apps.core.models import get_user_preferences

from . import tv_records
from .episode_watches import (
    fill_completed_episode_watches,
    reconcile_episode_watches_with_progress,
    sync_entry_from_episode_watches,
)
from .locking import lock_tracking_entry
from .models import TrackingEntry
from .tracking_events import record_change_events, tracking_snapshot
from .tracking_rows import create_tracking_entry, set_work_category
from .tracking_schemas import (
    ProgressAdjustmentIn,
    TrackingEntryCreateIn,
    TrackingEntryPatchIn,
)
from .tracking_state import (
    apply_status_invariants,
    normalize_notes,
    normalize_progress,
    normalize_score,
    normalize_total,
    validate_status,
)


@transaction.atomic
def create_library_tracking(user, entry_id: int, payload: TrackingEntryCreateIn):
    """Another playthrough after this record; for TV, the season's next one."""
    source_entry = lock_tracking_entry(user, entry_id)
    if tv_records.is_tv_series(source_entry):
        raise ApiError(400, "tv_season_required")
    if source_entry.kind == TrackingEntry.Kind.TV_SEASON:
        return tv_records.create_season_playthrough(source_entry, payload)
    return create_tracking_entry(user, source_entry.media, payload)


def adjust_library_progress(user, entry_id: int, payload: ProgressAdjustmentIn):
    if payload.delta not in {-1, 1}:
        raise ApiError(400, "invalid_request")
    current = get_object_or_404(
        TrackingEntry.objects.select_related("media"),
        id=entry_id,
        user=user,
    )
    if current.kind != TrackingEntry.Kind.WORK:
        tv_records.refresh_season_groups(current.media)
    with transaction.atomic():
        return _adjust_library_progress(user, entry_id, payload)


def _adjust_library_progress(user, entry_id: int, payload: ProgressAdjustmentIn):
    entry = lock_tracking_entry(user, entry_id)
    target = entry
    if entry.counts_seasons:
        # A series' progress is its seasons'; the control moves the season being watched.
        target = tv_records.progress_target(entry, payload.delta)
        if target is None:
            return entry

    before = tracking_snapshot(target)
    next_progress = normalize_progress(target.progress + payload.delta, target.total)
    if target.status == TrackingEntry.Status.COMPLETED and target.total is not None and target.counts_its_own_total:
        next_progress = target.total
    if next_progress != target.progress:
        target.progress = next_progress
        target.save(update_fields=["progress", "updated_at"])
        reconcile_episode_watches_with_progress(target, before["progress"], next_progress)
        record_change_events(
            target,
            before,
            source="progress_adjustment",
            extra_by_field={
                "progress": {
                    "requested_delta": payload.delta,
                    "applied_delta": float(next_progress) - float(before["progress"]),
                }
            },
        )
        if target.kind == TrackingEntry.Kind.TV_SEASON:
            sync_entry_from_episode_watches(target, source="progress_adjustment", resume=True)
            tv_records.after_entry_change(target, before, source="progress_adjustment")
    if target is not entry:
        entry.refresh_from_db()
    return entry


def update_library_item(user, entry_id: int, payload: TrackingEntryPatchIn):
    current = get_object_or_404(
        TrackingEntry.objects.select_related("media"),
        id=entry_id,
        user=user,
    )
    # The seasons the series follows, read before the transaction: a status or progress change can complete it.
    if current.kind != TrackingEntry.Kind.WORK and (
        payload.status is not None and payload.status != current.status
        or payload.progress is not None and payload.progress != float(current.progress)
    ):
        tv_records.refresh_season_groups(current.media)
    with transaction.atomic():
        return _update_library_item(user, entry_id, payload)


def _update_library_item(user, entry_id: int, payload: TrackingEntryPatchIn):
    entry = lock_tracking_entry(user, entry_id)
    before = tracking_snapshot(entry)
    payload_data = payload.dict(exclude_unset=True)
    category_sent = "library_category_override" in payload_data
    category = payload_data.pop("library_category_override", None)
    if category_sent and not payload_data:
        # The category alone is the work's: the record, and when it was last updated, stay as they were.
        set_work_category(user, entry.media, category)
        entry.refresh_from_db()
        return entry, 0
    for field in ("progress", "started_on_unknown", "finished_on_unknown", "notes"):
        if field in payload_data and payload_data[field] is None:
            raise ApiError(400, "invalid_request")
    if entry.counts_seasons:
        # Counted from the seasons and the provider.
        payload_data.pop("progress", None)
        payload_data.pop("total", None)
    previous_status = entry.status
    if "status" in payload_data:
        entry.status = validate_status(payload_data["status"])
    # The total first: progress sent with it is held to the new total, not the one it replaces.
    if "total" in payload_data:
        entry.total = normalize_total(payload_data["total"])
    if "progress" in payload_data:
        entry.progress = normalize_progress(payload_data["progress"], entry.total)
    if "score" in payload_data:
        entry.score = normalize_score(payload_data["score"])
    if "started_on" in payload_data:
        entry.started_on = payload_data["started_on"]
        if entry.started_on is not None:
            entry.started_on_unknown = False
    if "finished_on" in payload_data:
        entry.finished_on = payload_data["finished_on"]
        if entry.finished_on is not None:
            entry.finished_on_unknown = False
    if "started_on_unknown" in payload_data:
        entry.started_on_unknown = payload_data["started_on_unknown"]
        if entry.started_on_unknown:
            entry.started_on = None
    if "finished_on_unknown" in payload_data:
        entry.finished_on_unknown = payload_data["finished_on_unknown"]
        if entry.finished_on_unknown:
            entry.finished_on = None
    if "notes" in payload_data:
        entry.notes = normalize_notes(payload_data["notes"])
    apply_status_invariants(entry, previous_status, get_user_preferences(user))
    entry.save()
    record_change_events(entry, before, source="patch")
    if "progress" in payload_data and payload_data.get("status") != TrackingEntry.Status.COMPLETED:
        requested_progress = normalize_progress(payload_data["progress"], entry.total)
        reconcile_episode_watches_with_progress(entry, before["progress"], requested_progress)
        if entry.kind == TrackingEntry.Kind.TV_SEASON:
            sync_entry_from_episode_watches(entry, source="progress_patch", resume=False)
    fill_completed_episode_watches(entry)
    synced_season_count = tv_records.after_entry_change(entry, before, source="patch")
    # Last, so no record saved above writes back the category it was read with.
    if category_sent:
        set_work_category(user, entry.media, category)
    entry.refresh_from_db()
    return entry, synced_season_count


@transaction.atomic
def delete_library_item(user, entry_id: int):
    entry = lock_tracking_entry(user, entry_id)
    if entry.kind == TrackingEntry.Kind.TV_SEASON:
        return tv_records.delete_season(entry)
    deleted_ids = [entry.id, *entry.season_entries.values_list("id", flat=True)]
    entry.delete()
    return deleted_ids
