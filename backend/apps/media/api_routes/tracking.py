from django.db import transaction
from django.db.models import F
from django.shortcuts import get_object_or_404
from ninja.errors import HttpError
from ninja.security import django_auth

from apps.media import tracking
from apps.media.api_schemas import (
    DeleteResponseOut,
    EpisodeWatchCreateIn,
    EpisodeWatchOut,
    EpisodeWatchPatchIn,
    LibraryDeleteOut,
    LibraryItemOut,
    TrackingEventOut,
)
from apps.media.artwork_service import user_artwork_map
from apps.media.library_service import sync_entry_total
from apps.media.models import EpisodeWatch, MediaItem, TrackingEntry, TrackingEvent
from apps.media.serializers import (
    entry_payload,
    episode_watch_payload,
    tracking_event_payload,
)
from apps.media.tracking import (
    create_tracking_entry,
    ensure_episode_season_entry,
    load_tv_season_groups,
    normalize_watched_at,
    sync_entry_from_episode_watches,
)
from apps.media.tracking_schemas import (
    ProgressAdjustmentIn,
    TrackingEntryCreateIn,
    TrackingEntryPatchIn,
)

from . import router


@router.post("/library/{entry_id}/trackings", response=LibraryItemOut, auth=django_auth)
def create_library_tracking(request, entry_id: int, payload: TrackingEntryCreateIn):
    entry = tracking.create_library_tracking(request.user, entry_id, payload)
    sync_entry_total(entry)
    return entry_payload(entry)


@router.post("/library/{entry_id}/seasons/{season_number}/trackings", response=LibraryItemOut, auth=django_auth)
def create_tv_season_tracking(request, entry_id: int, season_number: int, payload: TrackingEntryCreateIn):
    entry = tracking.create_tv_season_tracking(request.user, entry_id, season_number, payload)
    return entry_payload(entry)


@router.get(
    "/library/{entry_id}/seasons/{season_number}/episode-watches",
    response=list[EpisodeWatchOut],
    auth=django_auth,
)
def episode_watches(request, entry_id: int, season_number: int):
    parent = get_object_or_404(
        TrackingEntry,
        id=entry_id,
        user=request.user,
        season_number__isnull=True,
        media__media_type=MediaItem.MediaType.TV,
    )
    if season_number < 1:
        raise HttpError(400, "Invalid season number")
    watches = (
        EpisodeWatch.objects.filter(
            entry__user=request.user,
            entry__media=parent.media,
            entry__season_number=season_number,
        )
        .select_related("entry")
        .order_by(F("watched_at").desc(nulls_last=True), "-id")
    )
    return [episode_watch_payload(watch) for watch in watches]


@router.post(
    "/library/{entry_id}/seasons/{season_number}/episode-watches",
    response=EpisodeWatchOut,
    auth=django_auth,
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
    parent = get_object_or_404(
        TrackingEntry.objects.select_for_update().select_related("media"),
        id=entry_id,
        user=user,
        season_number__isnull=True,
        media__media_type=MediaItem.MediaType.TV,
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
    return episode_watch_payload(watch)


@router.patch("/episode-watches/{watch_id}", response=EpisodeWatchOut, auth=django_auth)
@transaction.atomic
def update_episode_watch(request, watch_id: int, payload: EpisodeWatchPatchIn):
    watch = get_object_or_404(
        EpisodeWatch.objects.select_for_update().select_related("entry__media"),
        id=watch_id,
        entry__user=request.user,
    )
    entry = TrackingEntry.objects.select_for_update().select_related("media").get(id=watch.entry_id)
    watch.watched_at_unknown = payload.watched_at_unknown or payload.watched_at is None
    watch.watched_at = None if watch.watched_at_unknown else normalize_watched_at(payload.watched_at)
    watch.save(update_fields=["watched_at", "watched_at_unknown", "updated_at"])
    sync_entry_from_episode_watches(entry, source="episode_watch_update", resume=False)
    return episode_watch_payload(watch)


@router.delete("/episode-watches/{watch_id}", response=DeleteResponseOut, auth=django_auth)
@transaction.atomic
def delete_episode_watch(request, watch_id: int):
    watch = get_object_or_404(
        EpisodeWatch.objects.select_for_update().select_related("entry"),
        id=watch_id,
        entry__user=request.user,
    )
    entry = TrackingEntry.objects.select_for_update().get(id=watch.entry_id)
    watch.delete()
    sync_entry_from_episode_watches(entry, source="episode_watch_delete", resume=False)
    return {"ok": True}


@router.post("/items/{media_id}/trackings", response=LibraryItemOut, auth=django_auth)
@transaction.atomic
def create_media_tracking(request, media_id: int, payload: TrackingEntryCreateIn):
    media = get_object_or_404(MediaItem.objects.select_for_update(), id=media_id)
    if media.media_type == MediaItem.MediaType.TV:
        raise HttpError(400, "TV 시청 기록은 시즌을 선택해서 추가해 주세요")
    entry = create_tracking_entry(request.user, media, payload)
    sync_entry_total(entry)
    return entry_payload(entry)


@router.get("/items/{media_id}/trackings", response=list[LibraryItemOut], auth=django_auth)
def media_trackings(request, media_id: int):
    get_object_or_404(MediaItem, id=media_id)
    entries = list(
        TrackingEntry.objects.filter(user=request.user, media_id=media_id)
        .select_related("media")
        .order_by("playthrough", "id")
    )
    artwork = user_artwork_map(request.user.id, [media_id]).get(media_id)
    return [entry_payload(entry, artwork) for entry in entries]


@router.get("/library/{entry_id}/events", response=list[TrackingEventOut], auth=django_auth)
def library_events(request, entry_id: int, limit: int = 100):
    entry = get_object_or_404(TrackingEntry, id=entry_id, user=request.user)
    if limit < 1 or limit > 200:
        raise HttpError(400, "Limit must be between 1 and 200")
    events = TrackingEvent.objects.filter(entry=entry).select_related("entry")[:limit]
    return [tracking_event_payload(event) for event in events]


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
        TrackingEvent.objects.select_for_update(),
        id=event_id,
        entry__user=request.user,
    )
    event.delete()
    return {"ok": True}


@router.post("/library/{entry_id}/progress", response=LibraryItemOut, auth=django_auth)
def adjust_library_progress(request, entry_id: int, payload: ProgressAdjustmentIn):
    entry = tracking.adjust_library_progress(request.user, entry_id, payload)
    return entry_payload(entry)


@router.patch("/library/{entry_id}", response=LibraryItemOut, auth=django_auth)
def update_library_item(request, entry_id: int, payload: TrackingEntryPatchIn):
    entry, synced_count = tracking.update_library_item(request.user, entry_id, payload)
    return {**entry_payload(entry), "synced_season_count": synced_count}


@router.delete("/library/{entry_id}", response=LibraryDeleteOut, auth=django_auth)
def delete_library_item(request, entry_id: int):
    return {"ok": True, "deleted_entry_ids": tracking.delete_library_item(request.user, entry_id)}
