"""A work in the user's library: its facts and what the user set for it. Records are in tracking.py."""

import httpx
from django.db import transaction
from django.http import Http404
from django.utils import timezone
from ninja.errors import HttpError

import apps.providers.search as providers_search
from apps.media import metadata
from apps.media.api_schemas import ItemChangeOut, MediaItemOut, MediaStructureOut
from apps.media.artwork_service import ensure_entry_artwork_point_color
from apps.media.contract import catalog_auth
from apps.media.locking import lock_tracking_entry
from apps.media.metadata import update_media_from_detail
from apps.media.models import TrackingEntry
from apps.media.serializers import anchor_entry, item_change_payload, item_payload, structure_payload
from apps.media.structures import fetch_structure, store_structure_snapshot
from apps.media.tracking_schemas import ItemPatchIn
from apps.media.tracking_totals import sync_item_totals
from apps.providers.identity import supports_details
from apps.providers.models import ProviderConfig
from apps.providers.types import ProviderSearchError

from . import router


def item_entry(user, media_id: int) -> TrackingEntry:
    """The record a work is read through; a work the user does not track is not found."""
    entry = anchor_entry(user, media_id)
    if entry is None:
        raise Http404("Library item not found")
    return entry


def lock_item_entry(user, media_id: int) -> TrackingEntry:
    return lock_tracking_entry(user, item_entry(user, media_id).id)


@router.get("/items/{media_id}", response=MediaItemOut, auth=catalog_auth)
def media_item(request, media_id: int):
    entry = item_entry(request.user, media_id)
    refreshed = metadata.enrich_media_for_detail(entry.media)
    refreshed = sync_item_totals(request.user, media_id) or refreshed
    if refreshed:
        entry = item_entry(request.user, media_id)
    artwork = ensure_entry_artwork_point_color(entry)
    return item_payload(entry, artwork, refreshed=refreshed)


@router.patch("/items/{media_id}", response=ItemChangeOut, auth=catalog_auth)
@transaction.atomic
def update_media_item(request, media_id: int, payload: ItemPatchIn):
    entry = lock_item_entry(request.user, media_id)
    category = payload.library_category_override or ""
    # The category belongs to this user's title, including every season and playthrough.
    TrackingEntry.objects.filter(user=request.user, media=entry.media).update(library_category=category)
    entry.library_category = category
    return item_change_payload(entry)


@router.get("/items/{media_id}/structure", response=MediaStructureOut, auth=catalog_auth)
def media_item_structure(request, media_id: int, group: str = ""):
    entry = item_entry(request.user, media_id)
    try:
        return structure_payload(entry.media, group)
    except (ProviderSearchError, httpx.HTTPError, ValueError, TypeError) as exc:
        raise HttpError(502, "작품의 시리즈 정보를 불러오지 못했습니다") from exc


def refresh_item(user, media_id: int) -> TrackingEntry:
    """Fetch the work's details and structure again now, whether or not they are due."""
    media = item_entry(user, media_id).media
    if not supports_details(media.primary_provider, media.primary_provider_id):
        raise HttpError(400, "이 작품은 제공처에서 정보를 새로 받아올 수 없습니다")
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
        # A switched-off provider also answers with nothing.
        if not ProviderConfig.objects.filter(provider_key=media.primary_provider, enabled=True).exists():
            raise HttpError(400, "제공처가 꺼져 있어 작품 정보를 새로 받아올 수 없습니다")
        raise HttpError(400, "제공처에서 작품 정보를 찾지 못했습니다")
    try:
        structure = fetch_structure(
            media,
            cache_revision=f"refresh:{timezone.now().isoformat()}",
        )
    except (ProviderSearchError, httpx.HTTPError, ValueError, TypeError) as exc:
        raise HttpError(502, "작품 구조 정보를 새로 받아오지 못했습니다") from exc

    with transaction.atomic():
        entry = lock_item_entry(user, media_id)
        if entry.media.updated_at != observed_media_updated_at:
            raise HttpError(409, "작품 정보가 이미 변경되었습니다. 다시 새로고침해 주세요")
        update_media_from_detail(entry.media, detail)
        store_structure_snapshot(entry.media, structure, clear_group_snapshots=True)
    return item_entry(user, media_id)


@router.post("/items/{media_id}/refresh", response=ItemChangeOut, auth=catalog_auth)
def refresh_media_item(request, media_id: int):
    entry = refresh_item(request.user, media_id)
    artwork = ensure_entry_artwork_point_color(entry)
    return item_change_payload(entry, artwork)
