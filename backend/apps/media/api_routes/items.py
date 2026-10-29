"""A work in the user's library: its facts and what the user set for it. Records are in tracking.py."""

import httpx
from django.db import transaction
from django.http import Http404
from django.utils import timezone
from ninja.errors import HttpError
from pydantic import ValidationError

import apps.providers.search as providers_search
from apps.media import metadata
from apps.media.api_schemas import ItemChangeOut, MediaItemOut, MediaStructureOut
from apps.media.artwork_service import ensure_entry_artwork_point_color
from apps.media.contract import catalog_auth
from apps.media.credit_pages import CreditCollection, CreditPageError, credit_page, credit_preview
from apps.media.credits import stored_credits
from apps.media.locking import lock_tracking_entry
from apps.media.metadata import update_media_from_detail
from apps.media.models import MediaItem, TrackingEntry
from apps.media.serializers import anchor_entry, item_change_payload, item_payload, structure_payload
from apps.media.structures import fetch_structure, store_structure_snapshot, structure_revision
from apps.media.tracking_schemas import ItemPatchIn
from apps.providers.credit_types import CatalogCreditsOut, CharacterCreditPageOut, PerformerCreditPageOut
from apps.providers.credits import CreditsParseError
from apps.providers.identity import supports_details
from apps.providers.models import ProviderConfig
from apps.providers.structure import fetch_group_credits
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



def item_group_credits(media: MediaItem, group: str) -> dict | None:
    """A season's own cast, read again once the work is refreshed, as its seasons are."""
    return fetch_group_credits(
        media.primary_provider, media.primary_provider_id, media.media_type, group[:40],
        cache_revision=structure_revision(media),
    )


@router.get("/items/{media_id}/credits/group", response=CatalogCreditsOut, auth=catalog_auth)
def media_item_group_credits(request, media_id: int, group: str):
    """A group's own cast preview: a TMDB season's. A group without one of its own has none."""
    media = item_entry(request.user, media_id).media
    try:
        stored = item_group_credits(media, group)
    except (ProviderSearchError, httpx.HTTPError, CreditsParseError, ValidationError, ValueError, TypeError) as exc:
        raise HttpError(502, "출연진을 불러오지 못했습니다") from exc
    return credit_preview(media.primary_provider, media.media_type, stored)


def item_credit_page(user, media_id: int, collection: CreditCollection, cursor: str, query: str, group: str = "") -> dict:
    media = item_entry(user, media_id).media
    group = group[:40]
    try:
        # A season's own cast, the one its preview showed; otherwise the work's stored one.
        stored = item_group_credits(media, group) if group else stored_credits(media.metadata or {})
    except (ProviderSearchError, httpx.HTTPError, CreditsParseError, ValidationError, ValueError, TypeError) as exc:
        raise HttpError(502, "출연 목록을 불러오지 못했습니다") from exc
    try:
        return credit_page(
            media.primary_provider, media.primary_provider_id, media.media_type,
            stored, collection, cursor=cursor, query=query, group=group,
        )
    except CreditPageError as exc:
        raise HttpError(400, "출연 목록을 이어서 불러올 수 없습니다") from exc


@router.get("/items/{media_id}/credits/characters", response=CharacterCreditPageOut, auth=catalog_auth)
def media_item_characters(request, media_id: int, cursor: str = "", query: str = "", group: str = ""):
    return item_credit_page(request.user, media_id, "characters", cursor, query, group)


@router.get("/items/{media_id}/credits/performers", response=PerformerCreditPageOut, auth=catalog_auth)
def media_item_performers(request, media_id: int, cursor: str = "", query: str = "", group: str = ""):
    return item_credit_page(request.user, media_id, "performers", cursor, query, group)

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
