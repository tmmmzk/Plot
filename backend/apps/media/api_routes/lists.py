import uuid

from django.db import transaction
from django.db.models import Count, OuterRef, Subquery
from django.db.models.fields.json import KeyTextTransform
from django.shortcuts import get_object_or_404
from django.utils import timezone
from ninja import File, UploadedFile
from ninja.errors import HttpError
from ninja.security import django_auth

from apps.media.contract import catalog_auth
from apps.media.artwork_service import _resolved_artwork, user_artwork_map
from apps.media.library_service import fetch_add_detail, upsert_media_from_add_payload
from apps.media.media_summary import media_summary, normalized_metadata
from apps.media.serializers import catalog_backdrop_url, catalog_facts
from apps.media.tracking_schemas import MediaSeedIn, seed_input
from apps.media.tracking_contract import classification_payload
from apps.providers.types import item_summary
from apps.providers.normalization import PROGRESS_UNITS, canonical_total, clean_localized_title

from ..api_schemas import (
    DeleteResponseOut,
    MediaListItemsIn,
    MediaListKindIn,
    MediaListOut,
    MediaListSummaryOut,
    MediaListWriteIn,
    SmartListOptionsOut,
    SmartListPreviewOut,
    SmartListRulesIn,
)
from ..image_sources import (
    ImageSourceError,
    list_cover_image_url,
    media_image_url,
)
from ..image_storage import prune_list_cover, store_list_cover
from ..models import MediaItem, MediaList, MediaListItem, TrackingEntry
from ..smart_lists import (
    SmartListRuleError,
    set_list_kind,
    smart_list_media_ids,
    smart_list_options,
    smart_list_preview,
    validate_rules,
)
from . import router
from .artwork import ArtworkFocusIn, require_csrf, validate_focus_coordinate

MAX_LIST_ITEMS = 500
MAX_COVER_BYTES = 15_728_640


def _list_media_ids(media_list: MediaList) -> list[int]:
    if media_list.kind == MediaList.Kind.SMART:
        return smart_list_media_ids(media_list.user_id, media_list.rules)
    return list(media_list.items.order_by("position", "id").values_list("media_id", flat=True))


def _list_item_payloads(user_id: int, media_ids: list[int]) -> list[dict]:
    entry_by_media: dict[int, TrackingEntry] = {}
    for entry in (
        TrackingEntry.objects.filter(
            user_id=user_id,
            media_id__in=media_ids,
            season_number__isnull=True,
        )
        .select_related("media")
        .defer("notes", "media__metadata")
        # The provider page is the one value the metadata JSON is needed for here.
        .annotate(media_external_url=KeyTextTransform("external_url", "media__metadata"))
        .order_by("media_id", "-playthrough", "-id")
    ):
        entry_by_media.setdefault(entry.media_id, entry)
    # Library media come with their entries and skip the metadata JSON. Catalog-only items reopen the
    # catalog screen, which needs the provider payload.
    media_by_id = {media_id: entry.media for media_id, entry in entry_by_media.items()}
    media_by_id.update(MediaItem.objects.in_bulk(set(media_ids) - set(entry_by_media)))
    media_items = [media_by_id[media_id] for media_id in media_ids if media_id in media_by_id]

    artworks = user_artwork_map(user_id, entry_by_media)
    payloads = []
    for media in media_items:
        entry = entry_by_media.get(media.id)
        if entry is not None:
            poster_url = _resolved_artwork(entry, media_summary(media), artworks.get(media.id))[0]
            external_url = entry.media_external_url or ""
        else:
            stored = media.metadata if isinstance(media.metadata, dict) else {}
            metadata = normalized_metadata(media.primary_provider, media.media_type, stored)
            poster_url = media_image_url(media.id, "poster", media.poster_url)
            external_url = str(stored.get("external_url") or "")
        summary = item_summary(
            provider=media.primary_provider,
            provider_id=media.primary_provider_id,
            url=external_url,
            title=(
                clean_localized_title(media.title, media.original_title)
                if entry is not None and media.primary_provider == "tmdb"
                else media.title
            ),
            original_title=media.original_title or None,
            media_type=media.media_type,
            release_year=media.release_year,
            poster_url=poster_url,
        )
        payload = {
            **summary,
            "id": media.id,
            "slug": media.slug,
            "entry_id": entry.id if entry is not None else None,
            "classification": classification_payload(media, entry.library_category if entry else ""),
            "images": {**summary["images"], "backdrop": {"url": ""}},
            "total": entry.total if entry is not None else None,
            "catalog": None,
            "progress_unit": PROGRESS_UNITS.get(media.media_type, "item"),
        }
        if entry is None:
            payload.update(
                images={**summary["images"], "backdrop": {"url": catalog_backdrop_url(metadata["catalog"])}},
                total=canonical_total(media.media_type, metadata),
                **catalog_facts(media.primary_provider, metadata["catalog"], media.media_type),
            )
        payloads.append(payload)
    return payloads


def _list_payload(media_list: MediaList) -> dict:
    items = _list_item_payloads(media_list.user_id, _list_media_ids(media_list))
    custom_cover_url = list_cover_image_url(media_list.id, media_list.cover_revision)
    return {
        "id": media_list.id,
        "title": media_list.title,
        "description": media_list.description,
        "cover_url": custom_cover_url or (items[0]["images"]["poster"]["url"] if items else ""),
        "cover_focus_x": media_list.cover_focus_x,
        "cover_focus_y": media_list.cover_focus_y,
        "has_custom_cover": bool(custom_cover_url),
        "kind": media_list.kind,
        "rules": media_list.rules if media_list.kind == MediaList.Kind.SMART else None,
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
    for media_list in media_lists:
        if media_list.kind == MediaList.Kind.SMART:
            # One query gives both the capped count and the first item for the automatic cover.
            media_ids = smart_list_media_ids(user, media_list.rules)
            media_list.annotated_item_count = len(media_ids)
            media_list.cover_media_id = media_ids[0] if media_ids else None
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
                _resolved_artwork(entry, media_summary(media), artworks.get(media.id))[0]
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
                "kind": media_list.kind,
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


def _validated_rules(rules: dict) -> dict:
    try:
        return validate_rules(rules)
    except SmartListRuleError as exc:
        raise HttpError(400, str(exc)) from exc


def _require_manual(media_list: MediaList) -> None:
    if media_list.kind == MediaList.Kind.SMART:
        raise HttpError(400, "스마트 리스트의 작품은 조건으로만 정해집니다")


def _touch(media_list: MediaList) -> None:
    media_list.updated_at = timezone.now()
    media_list.save(update_fields=["updated_at"])


def _add_media(media_list: MediaList, media: MediaItem) -> None:
    _require_manual(media_list)
    if media_list.items.filter(media=media).exists():
        return
    item_count = media_list.items.count()
    if item_count >= MAX_LIST_ITEMS:
        raise HttpError(400, f"리스트에는 작품을 최대 {MAX_LIST_ITEMS}개까지 넣을 수 있습니다")
    MediaListItem.objects.create(media_list=media_list, media=media, position=item_count)
    _touch(media_list)


def _fresh_payload(user, list_id: int) -> dict:
    return _list_payload(get_object_or_404(MediaList, user=user, id=list_id))


@router.get("/lists", response=list[MediaListSummaryOut], auth=django_auth)
def media_lists(request):
    return _list_summary_payloads(request.user)


@router.post("/lists/preview", response=SmartListPreviewOut, auth=django_auth)
def preview_smart_list(request, payload: SmartListRulesIn):
    return smart_list_preview(request.user, _validated_rules(payload.rules))


@router.get("/lists/smart-options", response=SmartListOptionsOut, auth=django_auth)
def smart_list_filter_options(request):
    return smart_list_options(request.user)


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


@router.get("/lists/{list_id}", response=MediaListOut, auth=catalog_auth)
def media_list_detail(request, list_id: int):
    return _list_payload(get_object_or_404(MediaList, user=request.user, id=list_id))


@router.post("/lists/{list_id}/share", response=MediaListOut, auth=catalog_auth)
@transaction.atomic
def enable_list_sharing(request, list_id: int):
    require_csrf(request)
    media_list = get_object_or_404(MediaList.objects.select_for_update(), id=list_id, user=request.user)
    if media_list.kind == MediaList.Kind.SMART:
        raise HttpError(400, "스마트 리스트는 아직 공유할 수 없습니다")
    if media_list.share_token is None:
        media_list.share_token = uuid.uuid4()
        media_list.save(update_fields=["share_token"])
    return _fresh_payload(request.user, list_id)


@router.delete("/lists/{list_id}/share", response=MediaListOut, auth=catalog_auth)
@transaction.atomic
def disable_list_sharing(request, list_id: int):
    require_csrf(request)
    media_list = get_object_or_404(MediaList.objects.select_for_update(), id=list_id, user=request.user)
    media_list.share_token = None
    media_list.save(update_fields=["share_token"])
    return _fresh_payload(request.user, list_id)


@router.post("/lists", response=MediaListOut, auth=catalog_auth)
@transaction.atomic
def create_media_list(request, payload: MediaListWriteIn):
    title, description = _validated_metadata(payload)
    kind = payload.kind or MediaList.Kind.MANUAL
    media_list = MediaList.objects.create(
        user=request.user,
        title=title,
        description=description,
        kind=kind,
        rules=validate_rules({}) if kind == MediaList.Kind.SMART else {},
    )
    return _fresh_payload(request.user, media_list.id)


@router.put("/lists/{list_id}", response=MediaListOut, auth=catalog_auth)
@transaction.atomic
def update_media_list(request, list_id: int, payload: MediaListWriteIn):
    media_list = get_object_or_404(MediaList.objects.select_for_update(), id=list_id, user=request.user)
    title, description = _validated_metadata(payload)
    if payload.kind is not None and payload.kind != media_list.kind:
        raise HttpError(400, "리스트 종류는 바꿀 수 없습니다")
    media_list.title = title
    media_list.description = description
    media_list.updated_at = timezone.now()
    media_list.save(update_fields=["title", "description", "updated_at"])
    return _fresh_payload(request.user, media_list.id)


@router.patch("/lists/{list_id}/rules", response=MediaListOut, auth=catalog_auth)
@transaction.atomic
def update_smart_list_rules(request, list_id: int, payload: SmartListRulesIn):
    """Change only the parts of the rules sent (`conditions`, `sort`, `limit`; a null limit removes it).

    Merging on the locked row keeps a sort picked in one tab from undoing conditions saved in another.
    """
    media_list = get_object_or_404(MediaList.objects.select_for_update(), id=list_id, user=request.user)
    if media_list.kind != MediaList.Kind.SMART:
        raise HttpError(400, "일반 리스트에는 조건을 저장할 수 없습니다")
    media_list.rules = _validated_rules({**media_list.rules, **payload.rules})
    media_list.updated_at = timezone.now()
    media_list.save(update_fields=["rules", "updated_at"])
    return _fresh_payload(request.user, media_list.id)


@router.post("/lists/{list_id}/kind", response=MediaListOut, auth=catalog_auth)
@transaction.atomic
def convert_media_list(request, list_id: int, payload: MediaListKindIn):
    media_list = get_object_or_404(MediaList.objects.select_for_update(), id=list_id, user=request.user)
    if payload.kind == media_list.kind:
        return _fresh_payload(request.user, list_id)
    # A list turned manual keeps what its conditions currently show, in the same order.
    media_ids = smart_list_media_ids(request.user, media_list.rules) if payload.kind == MediaList.Kind.MANUAL else ()
    media_list.updated_at = timezone.now()
    set_list_kind(media_list, payload.kind, media_ids=media_ids, also_save=["updated_at"])
    return _fresh_payload(request.user, list_id)


@router.put("/lists/{list_id}/items", response=MediaListOut, auth=catalog_auth)
@transaction.atomic
def save_media_list_items(request, list_id: int, payload: MediaListItemsIn):
    media_list = get_object_or_404(MediaList.objects.select_for_update(), id=list_id, user=request.user)
    _require_manual(media_list)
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


@router.post("/lists/{list_id}/items/{media_id}", response=MediaListOut, auth=catalog_auth)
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


@router.post("/lists/{list_id}/items", response=MediaListOut, auth=catalog_auth)
def add_catalog_media_to_list(request, list_id: int, payload: MediaSeedIn):
    # Check ownership before making any external request, then resolve facts before taking locks.
    media_list = get_object_or_404(MediaList, id=list_id, user=request.user)
    _require_manual(media_list)
    seed = seed_input(payload)
    trusted_detail, observed_updated_at = fetch_add_detail(seed)
    with transaction.atomic():
        media_list = get_object_or_404(MediaList.objects.select_for_update(), id=list_id, user=request.user)
        _require_manual(media_list)
        media = upsert_media_from_add_payload(seed, trusted_detail=trusted_detail, observed_updated_at=observed_updated_at)
        _add_media(media_list, media)
        return _fresh_payload(request.user, media_list.id)


@router.post("/lists/{list_id}/cover", response=MediaListOut, auth=catalog_auth)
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


@router.patch("/lists/{list_id}/cover/focus", response=MediaListOut, auth=catalog_auth)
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


@router.delete("/lists/{list_id}/cover", response=MediaListOut, auth=catalog_auth)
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
