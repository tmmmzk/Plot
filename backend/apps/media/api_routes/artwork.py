import math

from django.db import transaction
from django.shortcuts import get_object_or_404
from ninja import File, Schema, UploadedFile
from ninja.errors import HttpError
from ninja.security import django_auth
from ninja.utils import check_csrf

from apps.media.api_schemas import LibraryItemOut
from apps.media.artwork_service import ensure_entry_artwork_point_color
from apps.media.image_sources import CUSTOM_ARTWORK_KINDS, ImageSourceError
from apps.media.image_storage import prune_custom_artwork, store_custom_artwork
from apps.media.models import TrackingEntry, UserMediaArtwork
from apps.media.serializers import entry_payload

from . import router


class ArtworkFocusIn(Schema):
    x: float
    y: float


def require_csrf(request) -> None:
    response = check_csrf(request)
    if response is not None:
        raise HttpError(403, "보안 인증에 실패했습니다. 페이지를 새로고침한 뒤 다시 시도해 주세요")


def validate_artwork_kind(kind: str) -> str:
    if kind not in CUSTOM_ARTWORK_KINDS:
        raise HttpError(400, "포스터 또는 배경 이미지만 변경할 수 있습니다")
    return kind


def validate_focus_coordinate(value, label: str) -> float:
    try:
        coordinate = float(value)
    except (TypeError, ValueError) as exc:
        raise HttpError(400, f"{label} 초점 위치가 올바르지 않습니다") from exc
    if not math.isfinite(coordinate) or not 0 <= coordinate <= 1:
        raise HttpError(400, f"{label} 초점 위치는 0에서 1 사이여야 합니다")
    return coordinate


@router.post("/library/{entry_id}/artwork/{kind}", response=LibraryItemOut, auth=django_auth)
@transaction.atomic
def upload_library_artwork(request, entry_id: int, kind: str, file: File[UploadedFile]):
    require_csrf(request)
    kind = validate_artwork_kind(kind)
    focus_x = (
        validate_focus_coordinate(request.POST.get("focus_x", 0.5), "가로")
        if kind == "backdrop"
        else 0.5
    )
    focus_y = (
        validate_focus_coordinate(request.POST.get("focus_y", 0.5), "세로")
        if kind == "backdrop"
        else 0.5
    )
    entry = get_object_or_404(
        TrackingEntry.objects.select_for_update().select_related("media"),
        id=entry_id,
        user=request.user,
    )
    maximum_bytes = 15_728_640
    if file.size and file.size > maximum_bytes:
        raise HttpError(400, "이미지는 15MB 이하여야 합니다")
    try:
        content = file.read(maximum_bytes + 1)
    except OSError as exc:
        raise HttpError(400, "이미지를 읽지 못했습니다") from exc
    if len(content) > maximum_bytes:
        raise HttpError(400, "이미지는 15MB 이하여야 합니다")
    try:
        revision, point_color = store_custom_artwork(request.user.id, entry.media_id, kind, content)
    except ImageSourceError as exc:
        messages = {
            "Image is empty": "빈 이미지 파일은 사용할 수 없습니다",
            "Image must be 15 MB or smaller": "이미지는 15MB 이하여야 합니다",
            "Image must be a PNG, JPEG, or WebP file": "PNG, JPEG, WebP 이미지만 사용할 수 있습니다",
            "Image dimensions are too large": "이미지 크기가 너무 큽니다",
            "Image could not be decoded": "이미지를 처리하지 못했습니다",
        }
        raise HttpError(400, messages.get(str(exc), "이미지를 처리하지 못했습니다")) from exc

    artwork, _ = UserMediaArtwork.objects.select_for_update().get_or_create(
        user=request.user,
        media=entry.media,
    )
    revision_field = f"{kind}_revision"
    color_field = f"{kind}_point_color"
    setattr(artwork, revision_field, revision)
    setattr(artwork, color_field, point_color)
    update_fields = [revision_field, color_field, "updated_at"]
    if kind == "backdrop":
        artwork.backdrop_focus_x = focus_x
        artwork.backdrop_focus_y = focus_y
        update_fields.extend(["backdrop_focus_x", "backdrop_focus_y"])
    artwork.save(update_fields=update_fields)
    transaction.on_commit(
        lambda: prune_custom_artwork(request.user.id, entry.media_id, kind, keep_revision=revision)
    )
    artwork = ensure_entry_artwork_point_color(entry, artwork)
    return entry_payload(entry, artwork)


@router.patch("/library/{entry_id}/artwork/backdrop/focus", response=LibraryItemOut, auth=django_auth)
@transaction.atomic
def update_library_backdrop_focus(request, entry_id: int, payload: ArtworkFocusIn):
    require_csrf(request)
    entry = get_object_or_404(
        TrackingEntry.objects.select_for_update().select_related("media"),
        id=entry_id,
        user=request.user,
    )
    artwork = get_object_or_404(
        UserMediaArtwork.objects.select_for_update(),
        user=request.user,
        media=entry.media,
        backdrop_revision__gt="",
    )
    artwork.backdrop_focus_x = validate_focus_coordinate(payload.x, "가로")
    artwork.backdrop_focus_y = validate_focus_coordinate(payload.y, "세로")
    artwork.save(update_fields=["backdrop_focus_x", "backdrop_focus_y", "updated_at"])
    return entry_payload(entry, artwork)


@router.delete("/library/{entry_id}/artwork/{kind}", response=LibraryItemOut, auth=django_auth)
@transaction.atomic
def delete_library_artwork(request, entry_id: int, kind: str):
    require_csrf(request)
    kind = validate_artwork_kind(kind)
    entry = get_object_or_404(
        TrackingEntry.objects.select_for_update().select_related("media"),
        id=entry_id,
        user=request.user,
    )
    artwork = (
        UserMediaArtwork.objects.select_for_update()
        .filter(user=request.user, media=entry.media)
        .first()
    )
    if artwork is not None:
        revision_field = f"{kind}_revision"
        color_field = f"{kind}_point_color"
        setattr(artwork, revision_field, "")
        setattr(artwork, color_field, "")
        other_field = "backdrop_revision" if kind == "poster" else "poster_revision"
        if getattr(artwork, other_field):
            update_fields = [revision_field, color_field, "updated_at"]
            if kind == "backdrop":
                artwork.backdrop_focus_x = 0.5
                artwork.backdrop_focus_y = 0.5
                update_fields.extend(["backdrop_focus_x", "backdrop_focus_y"])
            artwork.save(update_fields=update_fields)
        else:
            artwork.delete()
            artwork = None
    transaction.on_commit(lambda: prune_custom_artwork(request.user.id, entry.media_id, kind))
    artwork = ensure_entry_artwork_point_color(entry, artwork)
    return entry_payload(entry, artwork)
