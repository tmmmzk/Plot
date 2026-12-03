import uuid

from django.db import transaction
from django.http import Http404
from django.shortcuts import get_object_or_404
from django.utils import timezone
from ninja.security import django_auth

from apps.core.api_errors import ApiError
from apps.core.csrf import require_csrf
from apps.core.home_sections import remove_list_section
from apps.core.request_text import holds_unstorable_text
from apps.media.contract import catalog_auth
from apps.media.library_service import fetch_add_detail, upsert_media_from_add_payload
from apps.media.tracking_schemas import MediaSeedIn, seed_input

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
from ..image_errors import custom_image_error
from ..image_focus import validate_focus_coordinate
from ..image_sources import ImageSourceError
from ..image_storage import prune_list_cover, store_list_cover
from ..list_service import (
    LIST_COVER_ACTIONS,
    MAX_LIST_ITEMS,
    add_media_to_list,
    fresh_list_payload,
    list_cover_content,
    list_items_of_work,
    list_media_ids,
    list_payload,
    list_summary_payloads,
    require_manual_list,
    touch_list,
    validated_list_metadata,
    validated_list_rules,
)
from ..models import MediaList, MediaListItem, TrackingEntry
from ..smart_lists import (
    owner_language,
    set_list_kind,
    smart_list_media_ids,
    smart_list_options,
    smart_list_preview,
    validate_rules,
)
from . import router


@router.get("/lists", response=list[MediaListSummaryOut], auth=django_auth)
def media_lists(request):
    return list_summary_payloads(request.user)


@router.post("/lists/preview", response=SmartListPreviewOut, auth=django_auth)
def preview_smart_list(request, payload: SmartListRulesIn):
    return smart_list_preview(request.user, validated_list_rules(payload.rules))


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
    memberships = list_items_of_work(request.user, media_id, provider_key, provider_id, media_type)
    if memberships is None:
        return []
    return list(memberships.values_list("media_list_id", flat=True))


@router.get("/lists/{list_id}", response=MediaListOut, auth=catalog_auth)
def media_list_detail(request, list_id: int):
    return list_payload(get_object_or_404(MediaList, user=request.user, id=list_id))


@router.post("/lists/{list_id}/share", response=MediaListOut, auth=catalog_auth)
@transaction.atomic
def enable_list_sharing(request, list_id: int):
    require_csrf(request)
    media_list = get_object_or_404(MediaList.objects.select_for_update(), id=list_id, user=request.user)
    if media_list.kind == MediaList.Kind.SMART:
        raise ApiError(400, "invalid_request")
    if media_list.share_token is None:
        media_list.share_token = uuid.uuid4()
        media_list.save(update_fields=["share_token"])
    return fresh_list_payload(request.user, list_id)


@router.delete("/lists/{list_id}/share", response=MediaListOut, auth=catalog_auth)
@transaction.atomic
def disable_list_sharing(request, list_id: int):
    require_csrf(request)
    media_list = get_object_or_404(MediaList.objects.select_for_update(), id=list_id, user=request.user)
    media_list.share_token = None
    media_list.save(update_fields=["share_token"])
    return fresh_list_payload(request.user, list_id)


@router.post("/lists", response=MediaListOut, auth=catalog_auth)
@transaction.atomic
def create_media_list(request, payload: MediaListWriteIn):
    title, description = validated_list_metadata(payload.title, payload.description)
    kind = payload.kind or MediaList.Kind.MANUAL
    media_list = MediaList.objects.create(
        user=request.user,
        title=title,
        description=description,
        kind=kind,
        rules=validate_rules({}) if kind == MediaList.Kind.SMART else {},
    )
    return fresh_list_payload(request.user, media_list.id)


@router.post("/lists/{list_id}/details", response=MediaListOut, auth=catalog_auth)
@transaction.atomic
def save_media_list_details(request, list_id: int):
    """Saves a list's title, description and cover together or not at all. `cover` keeps, removes, replaces (with
    `file`) or moves (`focus_x`/`focus_y`) the cover."""
    require_csrf(request)
    # Browsers send form line breaks as CRLF; the JSON create stores LF, and text counts and compares the same way.
    text = [request.POST.get(field, "").replace("\r\n", "\n") for field in ("title", "description")]
    if holds_unstorable_text(text):
        raise ApiError(422, "invalid_request")
    title, description = validated_list_metadata(*text)
    cover = request.POST.get("cover", "keep")
    file = request.FILES.get("file")
    if cover not in LIST_COVER_ACTIONS or (cover == "replace") != (file is not None):
        raise ApiError(400, "invalid_request")
    focus = None
    if cover in {"replace", "focus"}:
        focus = (
            validate_focus_coordinate(request.POST.get("focus_x"), "가로"),
            validate_focus_coordinate(request.POST.get("focus_y"), "세로"),
        )
    content = list_cover_content(file) if file is not None else None
    media_list = get_object_or_404(MediaList.objects.select_for_update(), id=list_id, user=request.user)
    fields = ["title", "description", "updated_at"]
    if cover == "focus" and not media_list.cover_revision:
        raise Http404
    if content is not None:
        try:
            media_list.cover_revision = store_list_cover(request.user.id, media_list.id, content)
        except ImageSourceError as exc:
            raise custom_image_error(exc) from exc
    elif cover == "remove":
        media_list.cover_revision = ""
        focus = (0.5, 0.5)
    if cover != "keep":
        media_list.cover_focus_x, media_list.cover_focus_y = focus
        fields += ["cover_revision", "cover_focus_x", "cover_focus_y"]
    if cover in {"replace", "remove"}:
        transaction.on_commit(lambda: prune_list_cover(request.user.id, media_list.id))
    media_list.title = title
    media_list.description = description
    media_list.updated_at = timezone.now()
    media_list.save(update_fields=fields)
    return fresh_list_payload(request.user, media_list.id)


@router.patch("/lists/{list_id}/rules", response=MediaListOut, auth=catalog_auth)
@transaction.atomic
def update_smart_list_rules(request, list_id: int, payload: SmartListRulesIn):
    """Change only the parts of the rules sent (`conditions`, `sort`, `limit`; a null limit removes it).

    Merging on the locked row keeps a sort picked in one tab from undoing conditions saved in another.
    """
    media_list = get_object_or_404(MediaList.objects.select_for_update(), id=list_id, user=request.user)
    if media_list.kind != MediaList.Kind.SMART:
        raise ApiError(400, "invalid_request")
    media_list.rules = validated_list_rules({**media_list.rules, **payload.rules})
    media_list.updated_at = timezone.now()
    media_list.save(update_fields=["rules", "updated_at"])
    return fresh_list_payload(request.user, media_list.id)


@router.post("/lists/{list_id}/kind", response=MediaListOut, auth=catalog_auth)
@transaction.atomic
def convert_media_list(request, list_id: int, payload: MediaListKindIn):
    media_list = get_object_or_404(MediaList.objects.select_for_update(), id=list_id, user=request.user)
    if payload.kind == media_list.kind:
        return fresh_list_payload(request.user, list_id)
    # A list turned manual keeps what its conditions currently show, in the same order.
    media_ids = smart_list_media_ids(request.user, media_list.rules, owner_language(request.user)) if payload.kind == MediaList.Kind.MANUAL else ()
    media_list.updated_at = timezone.now()
    set_list_kind(media_list, payload.kind, media_ids=media_ids, also_save=["updated_at"])
    return fresh_list_payload(request.user, list_id)


@router.put("/lists/{list_id}/items", response=MediaListOut, auth=catalog_auth)
@transaction.atomic
def save_media_list_items(request, list_id: int, payload: MediaListItemsIn):
    media_list = get_object_or_404(MediaList.objects.select_for_update(), id=list_id, user=request.user)
    require_manual_list(media_list)
    media_ids = payload.media_ids
    if (
        len(media_ids) > MAX_LIST_ITEMS
        or len(media_ids) != len(set(media_ids))
        or any(isinstance(media_id, bool) or media_id < 1 for media_id in media_ids)
    ):
        raise ApiError(400, "invalid_request")
    current_ids = list_media_ids(media_list)
    if payload.base_media_ids != current_ids:
        raise ApiError(409, "list_items_changed")
    if not set(media_ids).issubset(current_ids):
        raise ApiError(400, "invalid_request")
    media_list.items.all().delete()
    MediaListItem.objects.bulk_create(
        MediaListItem(media_list=media_list, media_id=media_id, position=index)
        for index, media_id in enumerate(media_ids)
    )
    touch_list(media_list)
    return fresh_list_payload(request.user, media_list.id)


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
        raise ApiError(404, "library_work_not_found")
    add_media_to_list(media_list, entry.media)
    return fresh_list_payload(request.user, media_list.id)


@router.delete("/lists/{list_id}/items", response=MediaListOut, auth=catalog_auth)
@transaction.atomic
def remove_media_from_list(
    request,
    list_id: int,
    media_id: int | None = None,
    provider_key: str = "",
    provider_id: str = "",
    media_type: str = "",
):
    """Takes one work out of a list, named as the memberships lookup names it. A work that is not in the list
    leaves it as it is."""
    require_csrf(request)
    media_list = get_object_or_404(MediaList.objects.select_for_update(), id=list_id, user=request.user)
    require_manual_list(media_list)
    items = list_items_of_work(request.user, media_id, provider_key, provider_id, media_type)
    if items is None:
        raise ApiError(400, "invalid_request")
    removed, _ = items.filter(media_list=media_list).delete()
    if removed:
        touch_list(media_list)
    return fresh_list_payload(request.user, media_list.id)


@router.post("/lists/{list_id}/items", response=MediaListOut, auth=catalog_auth)
def add_catalog_media_to_list(request, list_id: int, payload: MediaSeedIn):
    # Check ownership before making any external request, then resolve facts before taking locks.
    media_list = get_object_or_404(MediaList, id=list_id, user=request.user)
    require_manual_list(media_list)
    seed = seed_input(payload)
    trusted_detail, observed_updated_at = fetch_add_detail(seed)
    with transaction.atomic():
        media_list = get_object_or_404(MediaList.objects.select_for_update(), id=list_id, user=request.user)
        require_manual_list(media_list)
        media = upsert_media_from_add_payload(seed, trusted_detail=trusted_detail, observed_updated_at=observed_updated_at)
        add_media_to_list(media_list, media)
        return fresh_list_payload(request.user, media_list.id)


@router.delete("/lists/{list_id}", response=DeleteResponseOut, auth=django_auth)
@transaction.atomic
def delete_media_list(request, list_id: int):
    media_list = get_object_or_404(MediaList.objects.select_for_update(), id=list_id, user=request.user)
    user_id = media_list.user_id
    remove_list_section(user_id, list_id)
    media_list.delete()
    transaction.on_commit(lambda: prune_list_cover(user_id, list_id))
    return {"ok": True}
