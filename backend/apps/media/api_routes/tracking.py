from django.db import transaction
from django.db.models import F
from django.shortcuts import get_object_or_404
from ninja.errors import HttpError
from ninja.security import django_auth

from apps.media.contract import catalog_auth
from apps.media import tracking
from apps.media.api_schemas import (
    DeleteResponseOut,
    EpisodeWatchChangeOut,
    EpisodeWatchCreateIn,
    EpisodeWatchOut,
    EpisodeWatchPatchIn,
    TrackingChangeOut,
    TrackingEventOut,
    TrackingRecordOut,
)
from apps.media.locking import lock_episode_watch, lock_tracking_entry
from apps.media.models import EpisodeWatch, MediaItem, TrackingEntry, TrackingEvent
from apps.media.serializers import (
    episode_watch_payload,
    tracking_change_payload,
    tracking_event_payload,
    tracking_records_payload,
    work_entries,
)
from apps.media.tracking import (
    ensure_episode_season_entry,
    load_tv_season_groups,
    normalize_watched_at,
    sync_entry_from_episode_watches,
)
from apps.media.tracking_schemas import (
    ProgressAdjustmentIn,
    TrackingCreateIn,
    TrackingPatchIn,
    create_input,
    patch_input,
)
from apps.media.tracking_totals import sync_entry_total, sync_item_totals

from . import router


@router.post("/trackings/{entry_id}/playthroughs", response=TrackingChangeOut, auth=catalog_auth)
def create_playthrough(request, entry_id: int, payload: TrackingCreateIn):
    """Another playthrough after this record; a TV season record starts a new series playthrough."""
    entry = tracking.create_library_tracking(request.user, entry_id, create_input(payload))
    sync_entry_total(entry)
    return tracking_change_payload(request.user, entry.media_id, entry_id=entry.id)


@router.post("/trackings/{entry_id}/seasons/{season_number}", response=TrackingChangeOut, auth=catalog_auth)
def create_season_tracking(request, entry_id: int, season_number: int, payload: TrackingCreateIn):
    """A season record under this TV series record."""
    entry = tracking.create_tv_season_tracking(request.user, entry_id, season_number, create_input(payload))
    return tracking_change_payload(request.user, entry.media_id, entry_id=entry.id)


def season_watches(user, media_id: int, season_number: int) -> list[dict]:
    """Every playthrough's watches of one season, latest first; they belong to the work, not to one series record."""
    watches = (
        EpisodeWatch.objects.filter(entry__user=user, entry__media_id=media_id, entry__season_number=season_number)
        .select_related("entry")
        .order_by(F("watched_at").desc(nulls_last=True), "-id")
    )
    return [episode_watch_payload(watch) for watch in watches]


@router.get(
    "/items/{media_id}/seasons/{season_number}/episode-watches",
    response=list[EpisodeWatchOut],
    auth=catalog_auth,
)
def episode_watches(request, media_id: int, season_number: int):
    get_object_or_404(MediaItem, id=media_id, media_type=MediaItem.MediaType.TV)
    if season_number < 1:
        raise HttpError(400, "Invalid season number")
    return season_watches(request.user, media_id, season_number)


@router.post(
    "/trackings/{entry_id}/seasons/{season_number}/episode-watches",
    response=EpisodeWatchChangeOut,
    auth=catalog_auth,
)
def create_episode_watch(request, entry_id: int, season_number: int, payload: EpisodeWatchCreateIn):
    parent = get_object_or_404(
        TrackingEntry.objects.select_related("media"),
        id=entry_id,
        user=request.user,
        season_number__isnull=True,
        media__media_type=MediaItem.MediaType.TV,
    )
    if season_number < 1 or payload.episode_number < 1:
        raise HttpError(400, "Invalid episode number")
    provider_episode_id = payload.provider_episode_id.strip()
    if len(provider_episode_id) > 120:
        raise HttpError(400, "Episode provider ID is too long")
    groups = load_tv_season_groups(parent.media)
    return _create_episode_watch(request.user, entry_id, season_number, payload, provider_episode_id, groups)


@transaction.atomic
def _create_episode_watch(user, entry_id, season_number, payload, provider_episode_id, groups):
    parent = lock_tracking_entry(
        user, entry_id, season_number__isnull=True, media__media_type=MediaItem.MediaType.TV,
    )
    entry = ensure_episode_season_entry(parent, season_number, groups)
    watch = (
        EpisodeWatch.objects.select_for_update()
        .filter(entry=entry, episode_number=payload.episode_number, watched_at_unknown=True)
        .order_by("id")
        .first()
    )
    if watch is None:
        watch = EpisodeWatch.objects.create(
            entry=entry,
            episode_number=payload.episode_number,
            provider_episode_id=provider_episode_id,
            watched_at=normalize_watched_at(payload.watched_at),
            watched_at_unknown=False,
        )
    else:
        watch.provider_episode_id = provider_episode_id or watch.provider_episode_id
        watch.watched_at = normalize_watched_at(payload.watched_at)
        watch.watched_at_unknown = False
        watch.save(update_fields=["provider_episode_id", "watched_at", "watched_at_unknown", "updated_at"])
    sync_entry_from_episode_watches(entry, source="episode_watch", resume=True)
    return _watch_change(user, entry)


def _watch_change(user, entry: TrackingEntry) -> dict:
    """The work's records, library rows and the season's watches after a watch changed its season record."""
    return {
        **tracking_change_payload(user, entry.media_id, entry_id=entry.id),
        "season_number": entry.season_number,
        "watches": season_watches(user, entry.media_id, entry.season_number),
    }


@router.patch("/episode-watches/{watch_id}", response=EpisodeWatchChangeOut, auth=catalog_auth)
@transaction.atomic
def update_episode_watch(request, watch_id: int, payload: EpisodeWatchPatchIn):
    watch = lock_episode_watch(request.user, watch_id)
    entry = watch.entry
    watch.watched_at_unknown = payload.watched_at_unknown or payload.watched_at is None
    watch.watched_at = None if watch.watched_at_unknown else normalize_watched_at(payload.watched_at)
    watch.save(update_fields=["watched_at", "watched_at_unknown", "updated_at"])
    sync_entry_from_episode_watches(entry, source="episode_watch_update", resume=False)
    return _watch_change(request.user, entry)


@router.delete("/episode-watches/{watch_id}", response=EpisodeWatchChangeOut, auth=catalog_auth)
@transaction.atomic
def delete_episode_watch(request, watch_id: int):
    watch = lock_episode_watch(request.user, watch_id)
    entry = watch.entry
    watch.delete()
    sync_entry_from_episode_watches(entry, source="episode_watch_delete", resume=False)
    return _watch_change(request.user, entry)


@router.get("/items/{media_id}/trackings", response=list[TrackingRecordOut], auth=catalog_auth)
def media_trackings(request, media_id: int):
    get_object_or_404(MediaItem, id=media_id)
    # A total the provider has since reported fills in when the records are read.
    sync_item_totals(request.user, media_id)
    return tracking_records_payload(work_entries(request.user, media_id))


@router.get("/items/{media_id}/events", response=list[TrackingEventOut], auth=django_auth)
def media_events(request, media_id: int, limit: int = 100):
    get_object_or_404(MediaItem, id=media_id)
    if limit < 1 or limit > 200:
        raise HttpError(400, "Limit must be between 1 and 200")
    events = TrackingEvent.objects.filter(entry__user=request.user, entry__media_id=media_id).select_related("entry")[
        :limit
    ]
    return [tracking_event_payload(event) for event in events]


@router.delete("/events/{event_id}", response=DeleteResponseOut, auth=django_auth)
@transaction.atomic
def delete_tracking_event(request, event_id: int):
    event = get_object_or_404(
        TrackingEvent.objects.select_for_update(of=("self",)),
        id=event_id,
        entry__user=request.user,
    )
    event.delete()
    return {"ok": True}


@router.post("/trackings/{entry_id}/progress", response=TrackingChangeOut, auth=catalog_auth)
def adjust_tracking_progress(request, entry_id: int, payload: ProgressAdjustmentIn):
    entry = tracking.adjust_library_progress(request.user, entry_id, payload)
    return tracking_change_payload(request.user, entry.media_id, entry_id=entry.id)


@router.patch("/trackings/{entry_id}", response=TrackingChangeOut, auth=catalog_auth)
def update_tracking(request, entry_id: int, payload: TrackingPatchIn):
    entry, synced_count = tracking.update_library_item(request.user, entry_id, patch_input(payload))
    return tracking_change_payload(request.user, entry.media_id, entry_id=entry.id, synced_season_count=synced_count)


@router.delete("/trackings/{entry_id}", response=TrackingChangeOut, auth=catalog_auth)
def delete_tracking(request, entry_id: int):
    media_id = get_object_or_404(TrackingEntry, id=entry_id, user=request.user).media_id
    tracking.delete_library_item(request.user, entry_id)
    return tracking_change_payload(request.user, media_id)
