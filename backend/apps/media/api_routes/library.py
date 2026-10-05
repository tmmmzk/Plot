from typing import Any

import httpx
from django.db import transaction
from ninja.errors import HttpError

from apps.media.contract import catalog_auth
from apps.media.api_schemas import AddLibraryOut, LibraryStructuresOut, LibrarySummaryOut
from apps.media.artwork_service import ensure_entry_artwork_point_color
from apps.media.image_sources import public_image_payload
from apps.media.image_storage import promote_media_images
from apps.media.library_service import fetch_add_detail, upsert_media_from_add_payload, validate_add_payload
from apps.media.details import backdrop_source
from apps.media.models import MediaItem, MediaStructureSnapshot, TrackingEntry
from apps.media.serializers import item_payload, library_summary_payloads, tracking_change_payload
from apps.media.structures import fetch_structure, store_structure_snapshot, stored_structure_snapshot, structure_revision
from apps.media.tracking import create_initial_tv_season, create_tracking_entry
from apps.media.tracking_schemas import AddLibraryItemIn, create_input, seed_input
from apps.media.tracking_totals import sync_entry_total
from apps.providers.structure import empty_structure
from apps.providers.types import ProviderSearchError

from . import router


@router.get("/library", response=list[LibrarySummaryOut], auth=catalog_auth)
def library(request, media_id: int | None = None):
    # One work's rows, for a screen that saw the work's details change.
    return library_summary_payloads(request.user, media_id=media_id)


@router.get("/library/structures", response=LibraryStructuresOut, auth=catalog_auth)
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


def _add_to_library(request, payload: AddLibraryItemIn) -> TrackingEntry:
    # Reject a malformed record before asking the provider for the work.
    record = create_input(payload)
    seed = seed_input(payload.item)
    trusted_detail, observed_media_updated_at = fetch_add_detail(seed)
    initial_tv_groups: list[dict[str, Any]] | None = None
    initial_tv_structure: dict[str, Any] | None = None
    if seed.media_type == MediaItem.MediaType.TV:
        _, values = validate_add_payload(seed)
        identity = dict(
            primary_provider=seed.provider_key,
            primary_provider_id=values["provider_id"],
            media_type=seed.media_type,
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
        media = upsert_media_from_add_payload(seed, trusted_detail=trusted_detail, observed_updated_at=observed_media_updated_at)
        if initial_tv_structure is not None:
            media = MediaItem.objects.select_for_update().get(pk=media.pk)
            if structure_revision(media) != observed_revision:
                raise HttpError(409, "작품 정보가 변경되었습니다. 다시 추가해 주세요")
            store_structure_snapshot(media, initial_tv_structure)
        entry = create_tracking_entry(request.user, media, record)
        sync_entry_total(entry)
        create_initial_tv_season(entry, record, initial_tv_groups)
        poster_source = media.poster_url
        backdrop = backdrop_source(media.primary_provider, media.media_type, media.metadata or {})
        transaction.on_commit(
            lambda media_id=media.id, poster=poster_source, backdrop=backdrop: promote_media_images(
                media_id,
                poster,
                backdrop,
            )
        )
    return entry


@router.post("/library", response=AddLibraryOut, auth=catalog_auth)
def add_to_library(request, payload: AddLibraryItemIn):
    entry = _add_to_library(request, payload)
    artwork = ensure_entry_artwork_point_color(entry)
    return {**tracking_change_payload(request.user, entry.media_id, entry_id=entry.id), "item": item_payload(entry, artwork)}
