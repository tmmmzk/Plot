import uuid

from django.db import transaction
from django.db.models import Count, OuterRef, Prefetch, Subquery
from django.shortcuts import get_object_or_404
from django.utils import timezone
from ninja import File, UploadedFile
from ninja.errors import HttpError
from ninja.security import django_auth

from apps.media.artwork_service import user_artwork_map
from apps.media.image_sources import public_image_payload
from apps.media.library_service import upsert_media_from_add_payload
from apps.media.metadata import metadata_from_media
from apps.media.serializers import library_summary_payload
from apps.media.tracking_schemas import AddLibraryItemIn
from apps.providers.models import ProviderConfig
from apps.providers.normalization import canonical_total

from ..api_schemas import (
    DeleteResponseOut,
    MediaListItemsIn,
    MediaListOut,
    MediaListSummaryOut,
    MediaListWriteIn,
)
from ..image_sources import (
    ImageSourceError,
    list_cover_image_url,
    media_image_url,
)
from ..image_storage import prune_list_cover, store_list_cover
from ..models import MediaItem, MediaList, MediaListItem, TrackingEntry
from . import router
from .artwork import ArtworkFocusIn, require_csrf, validate_focus_coordinate

MAX_LIST_ITEMS = 500
MAX_COVER_BYTES = 15_728_640


def _list_queryset(user):
    return MediaList.objects.filter(user=user).prefetch_related(
        Prefetch(
            "items",
            queryset=MediaListItem.objects.select_related("media").order_by("position", "id"),
            to_attr="ordered_items",
        )
    )


def _ordered_memberships(media_list: MediaList) -> list[MediaListItem]:
    return list(
        getattr(
            media_list,
            "ordered_items",
            media_list.items.select_related("media").order_by("position", "id"),
        )
    )


def _list_item_payloads(media_list: MediaList, memberships: list[MediaListItem]) -> list[dict]:
    media_ids = [membership.media_id for membership in memberships]
    entry_by_media: dict[int, TrackingEntry] = {}
    for entry in (
        TrackingEntry.objects.filter(
            user_id=media_list.user_id,
            media_id__in=media_ids,
            season_number__isnull=True,
        )
        .select_related("media")
        .order_by("media_id", "-playthrough", "-id")
    ):
        entry_by_media.setdefault(entry.media_id, entry)

    artworks = user_artwork_map(media_list.user_id, entry_by_media)
    provider_names = dict(
        ProviderConfig.objects.filter(
            provider_key__in={membership.media.primary_provider for membership in memberships}
        ).values_list("provider_key", "display_name")
    )
    payloads = []
    for membership in memberships:
        media = membership.media
        metadata = metadata_from_media(media)
        entry = entry_by_media.get(media.id)
        if entry is not None:
            summary = library_summary_payload(entry, metadata, artworks.get(media.id))
            poster_url = summary["poster_url"]
            library_category = summary["library_category"]
            title = summary["title"]
        else:
            poster_url = media_image_url(media.id, "poster", media.poster_url)
            library_category = str(metadata.get("library_category") or "")
            title = media.title
        stored = media.metadata or {}
        raw = stored.get("raw") if isinstance(stored.get("raw"), dict) else {}
        payloads.append(
            {
                "media_id": media.id,
                "entry_id": entry.id if entry is not None else None,
                "slug": media.slug,
                "title": title,
                "subtitle": media.original_title,
                "media_type": media.media_type,
                "library_category": library_category,
                "provider_key": media.primary_provider,
                "provider_name": provider_names.get(media.primary_provider, media.primary_provider),
                "provider_id": media.primary_provider_id,
                "year": media.release_year,
                "poster_url": poster_url,
                "external_url": str(stored.get("external_url") or ""),
                "total": canonical_total(media.media_type, metadata),
                "raw": raw,
                "metadata": public_image_payload(metadata),
            }
        )
    return payloads


def _list_payload(media_list: MediaList) -> dict:
    memberships = _ordered_memberships(media_list)
    items = _list_item_payloads(media_list, memberships)
    custom_cover_url = list_cover_image_url(media_list.id, media_list.cover_revision)
    return {
        "id": media_list.id,
        "title": media_list.title,
        "description": media_list.description,
        "cover_url": custom_cover_url or (items[0]["poster_url"] if items else ""),
        "cover_focus_x": media_list.cover_focus_x,
        "cover_focus_y": media_list.cover_focus_y,
        "has_custom_cover": bool(custom_cover_url),
        "share_path": f"/shared/lists/{media_list.share_token}" if media_list.share_token else "",
        "item_count": len(items),
        "items": items,
        "created_at": media_list.created_at,
        "updated_at": media_list.updated_at,
    }


def _list_summary_payloads(user) -> list[dict]:
    first_media = (
        MediaListItem.objects.filter(media_list_id=OuterRef("pk"))
        .order_by("position", "id")
        .values("media_id")[:1]
    )
    media_lists = list(
        MediaList.objects.filter(user=user).annotate(
            annotated_item_count=Count("items"),
            cover_media_id=Subquery(first_media),
        )
    )
    cover_media_ids = {media_list.cover_media_id for media_list in media_lists if media_list.cover_media_id}
    cover_media = {
        media.id: media
        for media in MediaItem.objects.filter(id__in=cover_media_ids).defer("metadata")
    }
    entry_by_media: dict[int, TrackingEntry] = {}
    for entry in (
        TrackingEntry.objects.filter(
            user=user,
            media_id__in=cover_media_ids,
            season_number__isnull=True,
        )
        .select_related("media")
        .defer("notes", "media__metadata")
        .order_by("media_id", "-playthrough", "-id")
    ):
        entry_by_media.setdefault(entry.media_id, entry)
    artworks = user_artwork_map(user.id, entry_by_media)

    payloads = []
    for media_list in media_lists:
        custom_cover_url = list_cover_image_url(media_list.id, media_list.cover_revision)
        automatic_cover_url = ""
        media = cover_media.get(media_list.cover_media_id)
        if media is not None:
            entry = entry_by_media.get(media.id)
            automatic_cover_url = (
                library_summary_payload(entry, artwork=artworks.get(media.id))["poster_url"]
                if entry is not None
                else media_image_url(media.id, "poster", media.poster_url)
            )
        payloads.append(
            {
                "id": media_list.id,
                "title": media_list.title,
                "description": media_list.description,
                "cover_url": custom_cover_url or automatic_cover_url,
                "cover_focus_x": media_list.cover_focus_x,
                "cover_focus_y": media_list.cover_focus_y,
                "has_custom_cover": bool(custom_cover_url),
                "item_count": media_list.annotated_item_count,
            }
        )
    return payloads


def _validated_metadata(payload: MediaListWriteIn) -> tuple[str, str]:
    title = payload.title.strip()
    description = payload.description.strip()
    if not title:
        raise HttpError(400, "리스트 제목을 입력해 주세요")
    if len(title) > 160:
        raise HttpError(400, "리스트 제목은 160자까지 입력할 수 있습니다")
    if len(description) > 10_000:
        raise HttpError(400, "리스트 설명은 10,000자까지 입력할 수 있습니다")
    return title, description


def _touch(media_list: MediaList) -> None:
    media_list.updated_at = timezone.now()
    media_list.save(update_fields=["updated_at"])


def _add_media(media_list: MediaList, media: MediaItem) -> None:
    if media_list.items.filter(media=media).exists():
        return
    item_count = media_list.items.count()
    if item_count >= MAX_LIST_ITEMS:
        raise HttpError(400, f"리스트에는 작품을 최대 {MAX_LIST_ITEMS}개까지 넣을 수 있습니다")
    MediaListItem.objects.create(media_list=media_list, media=media, position=item_count)
    _touch(media_list)


def _fresh_payload(user, list_id: int) -> dict:
    return _list_payload(get_object_or_404(_list_queryset(user), id=list_id))


@router.get("/lists", response=list[MediaListSummaryOut], auth=django_auth)
def media_lists(request):
    return _list_summary_payloads(request.user)


@router.get("/lists/memberships", response=list[int], auth=django_auth)
def media_list_memberships(
    request,
    media_id: int | None = None,
    provider_key: str = "",
    provider_id: str = "",
    media_type: str = "",
):
    memberships = MediaListItem.objects.filter(media_list__user=request.user)
    if media_id is not None and media_id > 0:
        memberships = memberships.filter(media_id=media_id)
    elif provider_key and provider_id and media_type:
        memberships = memberships.filter(
            media__primary_provider=provider_key,
            media__primary_provider_id=provider_id,
            media__media_type=media_type,
        )
    else:
        return []
    return list(memberships.values_list("media_list_id", flat=True))


@router.get("/lists/{list_id}", response=MediaListOut, auth=django_auth)
def media_list_detail(request, list_id: int):
    return _list_payload(get_object_or_404(_list_queryset(request.user), id=list_id))


@router.post("/lists/{list_id}/share", response=MediaListOut, auth=django_auth)
@transaction.atomic
def enable_list_sharing(request, list_id: int):
    require_csrf(request)
    media_list = get_object_or_404(MediaList.objects.select_for_update(), id=list_id, user=request.user)
    if media_list.share_token is None:
        media_list.share_token = uuid.uuid4()
        media_list.save(update_fields=["share_token"])
    return _fresh_payload(request.user, list_id)


@router.delete("/lists/{list_id}/share", response=MediaListOut, auth=django_auth)
@transaction.atomic
def disable_list_sharing(request, list_id: int):
    require_csrf(request)
    media_list = get_object_or_404(MediaList.objects.select_for_update(), id=list_id, user=request.user)
    media_list.share_token = None
    media_list.save(update_fields=["share_token"])
    return _fresh_payload(request.user, list_id)


@router.post("/lists", response=MediaListOut, auth=django_auth)
@transaction.atomic
def create_media_list(request, payload: MediaListWriteIn):
    title, description = _validated_metadata(payload)
    media_list = MediaList.objects.create(user=request.user, title=title, description=description)
    return _fresh_payload(request.user, media_list.id)


@router.put("/lists/{list_id}", response=MediaListOut, auth=django_auth)
@transaction.atomic
def update_media_list(request, list_id: int, payload: MediaListWriteIn):
    media_list = get_object_or_404(MediaList.objects.select_for_update(), id=list_id, user=request.user)
    title, description = _validated_metadata(payload)
    media_list.title = title
    media_list.description = description
    media_list.updated_at = timezone.now()
    media_list.save(update_fields=["title", "description", "updated_at"])
    return _fresh_payload(request.user, media_list.id)


@router.put("/lists/{list_id}/items", response=MediaListOut, auth=django_auth)
@transaction.atomic
def save_media_list_items(request, list_id: int, payload: MediaListItemsIn):
    media_list = get_object_or_404(MediaList.objects.select_for_update(), id=list_id, user=request.user)
    media_ids = payload.media_ids
    if (
        len(media_ids) > MAX_LIST_ITEMS
        or len(media_ids) != len(set(media_ids))
        or any(isinstance(media_id, bool) or media_id < 1 for media_id in media_ids)
    ):
        raise HttpError(400, "작품 순서가 올바르지 않습니다")
    current_ids = set(media_list.items.values_list("media_id", flat=True))
    if not set(media_ids).issubset(current_ids):
        raise HttpError(400, "리스트에 없는 작품이 포함되어 있습니다")
    media_list.items.all().delete()
    MediaListItem.objects.bulk_create(
        MediaListItem(media_list=media_list, media_id=media_id, position=index)
        for index, media_id in enumerate(media_ids)
    )
    _touch(media_list)
    return _fresh_payload(request.user, media_list.id)


@router.post("/lists/{list_id}/items/{media_id}", response=MediaListOut, auth=django_auth)
@transaction.atomic
def add_library_media_to_list(request, list_id: int, media_id: int):
    media_list = get_object_or_404(MediaList.objects.select_for_update(), id=list_id, user=request.user)
    entry = (
        TrackingEntry.objects.filter(
            user=request.user,
            media_id=media_id,
            season_number__isnull=True,
        )
        .select_related("media")
        .order_by("-playthrough", "-id")
        .first()
    )
    if entry is None:
        raise HttpError(404, "라이브러리에서 작품을 찾지 못했습니다")
    _add_media(media_list, entry.media)
    return _fresh_payload(request.user, media_list.id)


@router.post("/lists/{list_id}/items", response=MediaListOut, auth=django_auth)
@transaction.atomic
def add_catalog_media_to_list(request, list_id: int, payload: AddLibraryItemIn):
    media_list = get_object_or_404(MediaList.objects.select_for_update(), id=list_id, user=request.user)
    media = upsert_media_from_add_payload(payload)
    _add_media(media_list, media)
    return _fresh_payload(request.user, media_list.id)


@router.post("/lists/{list_id}/cover", response=MediaListOut, auth=django_auth)
@transaction.atomic
def upload_media_list_cover(request, list_id: int, file: File[UploadedFile]):
    require_csrf(request)
    media_list = get_object_or_404(MediaList.objects.select_for_update(), id=list_id, user=request.user)
    focus_x = validate_focus_coordinate(request.POST.get("focus_x", 0.5), "가로")
    focus_y = validate_focus_coordinate(request.POST.get("focus_y", 0.5), "세로")
    if file.size and file.size > MAX_COVER_BYTES:
        raise HttpError(400, "이미지는 15MB 이하여야 합니다")
    try:
        content = file.read(MAX_COVER_BYTES + 1)
    except OSError as exc:
        raise HttpError(400, "이미지를 읽지 못했습니다") from exc
    if len(content) > MAX_COVER_BYTES:
        raise HttpError(400, "이미지는 15MB 이하여야 합니다")
    try:
        media_list.cover_revision = store_list_cover(request.user.id, media_list.id, content)
    except ImageSourceError as exc:
        messages = {
            "Image is empty": "빈 이미지 파일은 사용할 수 없습니다",
            "Image must be 15 MB or smaller": "이미지는 15MB 이하여야 합니다",
            "Image must be a PNG, JPEG, or WebP file": "PNG, JPEG, WebP 이미지만 사용할 수 있습니다",
            "Image dimensions are too large": "이미지 크기가 너무 큽니다",
            "Image could not be decoded": "이미지를 처리하지 못했습니다",
        }
        raise HttpError(400, messages.get(str(exc), "이미지를 처리하지 못했습니다")) from exc
    media_list.updated_at = timezone.now()
    media_list.cover_focus_x = focus_x
    media_list.cover_focus_y = focus_y
    media_list.save(update_fields=["cover_revision", "cover_focus_x", "cover_focus_y", "updated_at"])
    transaction.on_commit(lambda: prune_list_cover(request.user.id, media_list.id))
    return _fresh_payload(request.user, media_list.id)


@router.patch("/lists/{list_id}/cover/focus", response=MediaListOut, auth=django_auth)
@transaction.atomic
def update_media_list_cover_focus(request, list_id: int, payload: ArtworkFocusIn):
    require_csrf(request)
    media_list = get_object_or_404(
        MediaList.objects.select_for_update(),
        id=list_id,
        user=request.user,
        cover_revision__gt="",
    )
    media_list.cover_focus_x = validate_focus_coordinate(payload.x, "가로")
    media_list.cover_focus_y = validate_focus_coordinate(payload.y, "세로")
    media_list.updated_at = timezone.now()
    media_list.save(update_fields=["cover_focus_x", "cover_focus_y", "updated_at"])
    return _fresh_payload(request.user, media_list.id)


@router.delete("/lists/{list_id}/cover", response=MediaListOut, auth=django_auth)
@transaction.atomic
def delete_media_list_cover(request, list_id: int):
    require_csrf(request)
    media_list = get_object_or_404(MediaList.objects.select_for_update(), id=list_id, user=request.user)
    media_list.cover_revision = ""
    media_list.cover_focus_x = 0.5
    media_list.cover_focus_y = 0.5
    media_list.updated_at = timezone.now()
    media_list.save(update_fields=["cover_revision", "cover_focus_x", "cover_focus_y", "updated_at"])
    transaction.on_commit(lambda: prune_list_cover(request.user.id, media_list.id))
    return _fresh_payload(request.user, media_list.id)


@router.delete("/lists/{list_id}", response=DeleteResponseOut, auth=django_auth)
@transaction.atomic
def delete_media_list(request, list_id: int):
    media_list = get_object_or_404(MediaList.objects.select_for_update(), id=list_id, user=request.user)
    user_id = media_list.user_id
    media_list.delete()
    transaction.on_commit(lambda: prune_list_cover(user_id, list_id))
    return {"ok": True}
