from typing import Any

import httpx
from django.db import transaction
from django.http import Http404
from django.shortcuts import get_object_or_404
from django.utils import timezone
from ninja.errors import HttpError
from ninja.security import django_auth

import apps.providers.search as providers_search
from apps.media import metadata
from apps.media.api_schemas import (
    LibraryItemOut,
    LibraryStructuresOut,
    LibrarySummaryOut,
    MediaStructureOut,
)
from apps.media.artwork_service import (
    ensure_entry_artwork_point_color,
    user_artwork_map,
)
from apps.media.image_sources import public_image_payload
from apps.media.image_storage import promote_media_images
from apps.media.library_service import sync_entry_total, upsert_media_from_add_payload, validate_add_payload
from apps.media.metadata import (
    metadata_from_media,
    summary_metadata_from_media,
    update_media_from_detail,
)
from apps.media.models import MediaItem, MediaStructureSnapshot, TrackingEntry
from apps.media.release_schedule import hydrate_initial_release_schedule
from apps.media.serializers import (
    entry_payload,
    library_summary_payload,
    next_release_payload_map,
    structure_payload,
)
from apps.media.structures import fetch_structure, store_structure_snapshot, stored_structure_snapshot, structure_revision
from apps.media.tracking import (
    create_initial_tv_season,
    create_tracking_entry,
    normalize_progress,
    record_change_events,
    tracking_snapshot,
)
from apps.media.tracking_schemas import AddLibraryItemIn
from apps.providers.normalization import canonical_total
from apps.providers.structure import empty_structure
from apps.providers.types import ProviderSearchError

from . import router


@router.get("/library", response=list[LibrarySummaryOut], auth=django_auth)
def library(request):
    entries = list(
        TrackingEntry.objects.filter(user=request.user)
        .select_related("media")
        .order_by("media__title", "playthrough", "id")
    )
    artworks = user_artwork_map(request.user.id, (entry.media_id for entry in entries))
    metadata_by_media: dict[int, dict[str, Any]] = {}
    for entry in entries:
        if entry.media_id not in metadata_by_media:
            metadata_by_media[entry.media_id] = summary_metadata_from_media(entry.media)
    next_releases = next_release_payload_map(entries, metadata_by_media)
    payloads = []
    for entry in entries:
        source_metadata = metadata_by_media[entry.media_id]
        payloads.append(library_summary_payload(
            entry,
            source_metadata,
            artworks.get(entry.media_id),
            next_release=next_releases.get(entry.id),
        ))
    return payloads


@router.get("/library/structures", response=LibraryStructuresOut, auth=django_auth)
def library_structures(request, entry_ids: str):
    try:
        requested_ids = list(dict.fromkeys(int(value) for value in entry_ids.split(",") if value.strip()))
    except ValueError as exc:
        raise HttpError(400, "Invalid library entry IDs") from exc
    if not requested_ids or len(requested_ids) > 100 or any(entry_id < 1 for entry_id in requested_ids):
        raise HttpError(400, "Between 1 and 100 library entry IDs are required")

    entries = {
        entry.id: entry
        for entry in TrackingEntry.objects.filter(id__in=requested_ids, user=request.user).select_related("media")
    }
    snapshots_by_media_id = {
        snapshot.media_id: snapshot.payload
        for snapshot in MediaStructureSnapshot.objects.filter(
            media_id__in={entry.media_id for entry in entries.values()},
            group_key="",
        )
    }
    results = []
    for entry_id in requested_ids:
        entry = entries.get(entry_id)
        if entry is None:
            results.append({"entry_id": entry_id, "error": "작품을 찾지 못했습니다"})
            continue
        structure = snapshots_by_media_id.get(entry.media_id)
        if not isinstance(structure, dict):
            structure = empty_structure(entry.media.primary_provider)
        summary = {**structure, "items": [], "related": []}
        results.append({"entry_id": entry_id, "structure": public_image_payload(summary)})
    return {"results": results}


@router.get("/library/by-slug/{media_type}/{slug}", response=LibraryItemOut, auth=django_auth)
def library_detail_by_slug(request, media_type: str, slug: str):
    if media_type not in MediaItem.MediaType.values:
        raise HttpError(404, "Library item not found")
    entry = (
        TrackingEntry.objects.select_related("media")
        .filter(
            media__media_type=media_type,
            media__slug=slug[:280],
            user=request.user,
            season_number__isnull=True,
        )
        .order_by("-playthrough", "-id")
        .first()
    )
    if entry is None:
        raise Http404("Library item not found")
    metadata.enrich_media_for_detail(entry.media)
    sync_entry_total(entry)
    artwork = ensure_entry_artwork_point_color(entry)
    return entry_payload(entry, artwork)


@router.get("/library/{entry_id}", response=LibraryItemOut, auth=django_auth)
def library_detail(request, entry_id: int):
    entry = get_object_or_404(
        TrackingEntry.objects.select_related("media"),
        id=entry_id,
        user=request.user,
    )
    metadata.enrich_media_for_detail(entry.media)
    sync_entry_total(entry)
    artwork = ensure_entry_artwork_point_color(entry)
    return entry_payload(entry, artwork)


@router.get("/library/{entry_id}/structure", response=MediaStructureOut, auth=django_auth)
def library_structure(request, entry_id: int, group: str = ""):
    entry = get_object_or_404(
        TrackingEntry.objects.select_related("media"),
        id=entry_id,
        user=request.user,
    )
    try:
        return structure_payload(entry, group)
    except (ProviderSearchError, httpx.HTTPError, ValueError, TypeError) as exc:
        raise HttpError(502, "작품의 시리즈 정보를 불러오지 못했습니다") from exc


def _refresh_library_item(request, entry_id: int) -> TrackingEntry:
    entry = get_object_or_404(
        TrackingEntry.objects.select_related("media"),
        id=entry_id,
        user=request.user,
    )
    media = entry.media
    observed_media_updated_at = media.updated_at
    try:
        detail = providers_search.fetch_provider_detail(
            media.primary_provider,
            media.primary_provider_id,
            media.media_type,
            force=True,
        )
    except (ProviderSearchError, httpx.HTTPError, ValueError, TypeError) as exc:
        raise HttpError(502, "작품 정보를 새로 받아오지 못했습니다") from exc
    if not detail:
        raise HttpError(400, "이 제공자는 작품 정보 새로 고침을 지원하지 않습니다")
    try:
        structure = fetch_structure(
            media,
            cache_revision=f"refresh:{timezone.now().isoformat()}",
        )
    except (ProviderSearchError, httpx.HTTPError, ValueError, TypeError) as exc:
        raise HttpError(502, "작품 구조 정보를 새로 받아오지 못했습니다") from exc

    with transaction.atomic():
        entry = get_object_or_404(
            TrackingEntry.objects.select_for_update().select_related("media"),
            id=entry_id,
            user=request.user,
        )
        media = MediaItem.objects.select_for_update().get(id=entry.media_id)
        entry.media = media
        if media.updated_at != observed_media_updated_at:
            raise HttpError(409, "작품 정보가 이미 변경되었습니다. 다시 새로고침해 주세요")
        previous_total = canonical_total(media.media_type, metadata_from_media(media))
        update_media_from_detail(media, detail)
        store_structure_snapshot(media, structure, clear_group_snapshots=True)
        hydrate_initial_release_schedule(media, detail, structure)
        next_total = canonical_total(media.media_type, metadata_from_media(media))
        if next_total is not None:
            user_entries = TrackingEntry.objects.select_for_update().filter(
                user=request.user,
                media=media,
                season_number__isnull=True,
            )
            for user_entry in user_entries:
                if user_entry.total is not None and user_entry.total != previous_total:
                    continue
                before = tracking_snapshot(user_entry)
                user_entry.total = next_total
                user_entry.progress = (
                    next_total
                    if user_entry.status == TrackingEntry.Status.COMPLETED
                    else normalize_progress(user_entry.progress, next_total)
                )
                user_entry.save(update_fields=["total", "progress", "updated_at"])
                record_change_events(user_entry, before, source="metadata_refresh")
            entry.refresh_from_db()
        sync_entry_total(entry)
    return entry


@router.post("/library/{entry_id}/refresh", response=LibraryItemOut, auth=django_auth)
def refresh_library_item(request, entry_id: int):
    entry = _refresh_library_item(request, entry_id)
    artwork = ensure_entry_artwork_point_color(entry)
    return entry_payload(entry, artwork)


def _add_to_library(request, payload: AddLibraryItemIn) -> TrackingEntry:
    initial_tv_groups: list[dict[str, Any]] | None = None
    initial_tv_structure: dict[str, Any] | None = None
    if payload.media_type == MediaItem.MediaType.TV:
        _, values = validate_add_payload(payload)
        identity = dict(
            primary_provider=payload.provider_key,
            primary_provider_id=values["provider_id"],
            media_type=payload.media_type,
        )
        media_probe = MediaItem.objects.filter(**identity).first() or MediaItem(**identity)
        observed_revision = structure_revision(media_probe)
        snapshot = stored_structure_snapshot(media_probe) if media_probe.pk else None
        try:
            initial_tv_structure = (
                snapshot.payload
                if snapshot is not None and snapshot.revision == observed_revision and isinstance(snapshot.payload, dict)
                else fetch_structure(media_probe)
            )
            initial_tv_groups = [
                item for item in initial_tv_structure.get("groups", []) if isinstance(item, dict)
            ]
        except (ProviderSearchError, httpx.HTTPError, ValueError, TypeError):
            initial_tv_groups = []
    with transaction.atomic():
        if initial_tv_structure is not None:
            current_media = MediaItem.objects.select_for_update().filter(**identity).first()
            if current_media is not None and structure_revision(current_media) != observed_revision:
                raise HttpError(409, "작품 정보가 변경되었습니다. 다시 추가해 주세요")
        media = upsert_media_from_add_payload(payload)
        if initial_tv_structure is not None:
            media = MediaItem.objects.select_for_update().get(pk=media.pk)
            if structure_revision(media) != observed_revision:
                raise HttpError(409, "작품 정보가 변경되었습니다. 다시 추가해 주세요")
            store_structure_snapshot(media, initial_tv_structure)
        hydrate_initial_release_schedule(media, payload.raw, initial_tv_structure)
        entry = create_tracking_entry(request.user, media, payload)
        sync_entry_total(entry)
        create_initial_tv_season(entry, payload, initial_tv_groups)
        poster_source = media.poster_url
        backdrop_source = str(metadata_from_media(media).get("backdrop_url") or "")
        transaction.on_commit(
            lambda media_id=media.id, poster=poster_source, backdrop=backdrop_source: promote_media_images(
                media_id,
                poster,
                backdrop,
            )
        )
    return entry


@router.post("/library", response=LibraryItemOut, auth=django_auth)
def add_to_library(request, payload: AddLibraryItemIn):
    entry = _add_to_library(request, payload)
    artwork = ensure_entry_artwork_point_color(entry)
    return entry_payload(entry, artwork)
