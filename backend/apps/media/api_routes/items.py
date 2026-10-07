"""A work in the user's library: its facts and what the user set for it. Records are in tracking.py."""

import httpx
from django.db import transaction
from django.http import Http404
from django.utils import timezone
from ninja.errors import HttpError
from pydantic import ValidationError

import apps.providers.search as providers_search
from apps.media import metadata
from apps.media.api_schemas import ItemChangeOut, ItemStructuresOut, MediaItemOut, MediaStructureOut
from apps.media.artwork_service import ensure_entry_artwork_point_color
from apps.media.contract import catalog_auth
from apps.media.credit_pages import CreditCollection, CreditPageError, credit_page
from apps.media.credits import stored_credits
from apps.media.locking import lock_tracking_entry
from apps.media.metadata import update_media_from_detail
from apps.media.image_sources import public_image_payload
from apps.media.models import MediaItem, MediaStructureSnapshot, TrackingEntry
from apps.media.rate_limits import enforce_search_rate_limit
from apps.media.serializers import anchor_entry, item_change_payload, item_payload, structure_payload
from apps.media.structures import STRUCTURE_SHAPE, fetch_structure, store_structure_snapshot
from apps.media.tracking_schemas import ItemPatchIn
from apps.providers.credit_types import CharacterCreditPageOut, PerformerCreditPageOut
from apps.providers.credits import CreditsParseError
from apps.providers.identity import supports_details
from apps.providers.models import ProviderConfig
from apps.providers.structure import empty_structure
from apps.providers.types import ProviderSearchError, ProviderUnavailableError

from . import router


def item_entry(user, media_id: int) -> TrackingEntry:
    """The record a work is read through; a work the user does not track is not found."""
    entry = anchor_entry(user, media_id)
    if entry is None:
        raise Http404("Library item not found")
    return entry


def lock_item_entry(user, media_id: int) -> TrackingEntry:
    return lock_tracking_entry(user, item_entry(user, media_id).id)


@router.get("/items/structures", response=ItemStructuresOut, auth=catalog_auth)
def item_structures(request, ids: str):
    """The stored season list of several library works, for screens that show many at once."""
    try:
        requested_ids = list(dict.fromkeys(int(value) for value in ids.split(",") if value.strip()))
    except ValueError as exc:
        raise HttpError(400, "Invalid work IDs") from exc
    if not requested_ids or len(requested_ids) > 100 or any(media_id < 1 for media_id in requested_ids):
        raise HttpError(400, "Between 1 and 100 work IDs are required")

    tracked = set(TrackingEntry.objects.filter(user=request.user, media_id__in=requested_ids).values_list("media_id", flat=True))
    media_by_id = MediaItem.objects.only("id", "primary_provider").in_bulk(tracked)
    # Only a snapshot in this release's shape is served; another is fetched again when its work is opened.
    snapshots = {
        snapshot.media_id: snapshot.payload
        for snapshot in MediaStructureSnapshot.objects.filter(media_id__in=tracked, group_key="").only("media_id", "payload", "revision")
        if snapshot.revision.endswith(STRUCTURE_SHAPE)
    }
    results = []
    for media_id in requested_ids:
        media = media_by_id.get(media_id)
        if media is None:
            results.append({"media_id": media_id, "error": "작품을 찾지 못했습니다"})
            continue
        structure = snapshots.get(media_id)
        if not isinstance(structure, dict):
            structure = empty_structure(media.primary_provider)
        results.append({"media_id": media_id, "structure": public_image_payload({**structure, "items": [], "related": []})})
    return {"results": results}


@router.get("/items/{media_id}", response=MediaItemOut, auth=catalog_auth)
def media_item(request, media_id: int):
    entry = item_entry(request.user, media_id)
    # Totals are the records', so the records request fills a missing one.
    refreshed = metadata.enrich_media_for_detail(entry.media)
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


def item_credit_page(user, media_id: int, collection: CreditCollection, cursor: str, query: str) -> dict:
    media = item_entry(user, media_id).media
    try:
        return credit_page(
            media.primary_provider, media.primary_provider_id, media.media_type,
            stored_credits(media.metadata or {}), collection, cursor=cursor, query=query,
            # Asking the provider for more counts toward the same limit as search.
            before_fetch=lambda: enforce_search_rate_limit(user.id),
        )
    except ProviderUnavailableError as exc:
        raise HttpError(503, "출연 목록을 지금 불러올 수 없습니다. 잠시 후 다시 시도해 주세요.") from exc
    except CreditPageError as exc:
        raise HttpError(400, "출연 목록을 이어서 불러올 수 없습니다") from exc
    except (ProviderSearchError, httpx.HTTPError, CreditsParseError, ValidationError) as exc:
        raise HttpError(502, "출연 목록을 더 불러오지 못했습니다") from exc


@router.get("/items/{media_id}/credits/characters", response=CharacterCreditPageOut, auth=catalog_auth)
def media_item_characters(request, media_id: int, cursor: str = "", query: str = ""):
    return item_credit_page(request.user, media_id, "characters", cursor, query)


@router.get("/items/{media_id}/credits/performers", response=PerformerCreditPageOut, auth=catalog_auth)
def media_item_performers(request, media_id: int, cursor: str = "", query: str = ""):
    return item_credit_page(request.user, media_id, "performers", cursor, query)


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
