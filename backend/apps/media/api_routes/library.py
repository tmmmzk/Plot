from typing import Any

import httpx
from django.db import transaction
from ninja.errors import HttpError

from apps.media.contract import catalog_auth
from apps.media.api_schemas import AddLibraryOut, LibraryRecordOut
from apps.media.artwork_service import ensure_entry_artwork_point_color
from apps.media.image_storage import promote_media_images
from apps.media.library_service import fetch_add_detail, upsert_media_from_add_payload, validate_add_payload
from apps.media.details import backdrop_source
from apps.media.models import MediaItem, TrackingEntry
from apps.media.release_providers.detail import store_detail_next_episode
from apps.media.serializers import item_payload, library_records_payload, tracking_change_payload
from apps.media.structures import fetch_structure, store_structure_snapshot, stored_structure_snapshot, structure_revision
from apps.media.tv_records import create_first_season, latest_series_entry
from apps.media.tracking_rows import create_tracking_entry
from apps.media.tracking_schemas import AddLibraryItemIn, create_input, seed_input
from apps.media.tracking_totals import sync_entry_total
from apps.media.tv_tracking import season_groups
from apps.providers.types import ProviderSearchError

from . import router


@router.get("/library", response=list[LibraryRecordOut], auth=catalog_auth)
def library(request, media_id: int | None = None):
    # One work's rows, for a screen that saw the work's details change.
    return library_records_payload(request.user, media_id=media_id)


def _add_to_library(request, payload: AddLibraryItemIn) -> TrackingEntry:
    # Reject a malformed record before asking the provider for the work.
    record = create_input(payload)
    seed = seed_input(payload.item)
    trusted_detail, observed_media_updated_at = fetch_add_detail(seed)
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
        except (ProviderSearchError, httpx.HTTPError, ValueError, TypeError):
            pass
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
        is_tv = media.media_type == MediaItem.MediaType.TV
        if is_tv and latest_series_entry(request.user, media) is not None:
            # A TV work keeps one series record; watching it again goes by season.
            raise HttpError(409, "이미 라이브러리에 있는 작품입니다")
        entry = create_tracking_entry(request.user, media, record)
        sync_entry_total(entry)
        if is_tv:
            create_first_season(
                entry, record, season_groups(initial_tv_structure) if initial_tv_structure is not None else [],
            )
        store_detail_next_episode(media, trusted_detail)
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
