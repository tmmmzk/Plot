from ninja import File, UploadedFile
from ninja.utils import check_csrf

from ..api import (
    HttpError,
    ImageSourceError,
    LibraryItemOut,
    TrackingEntry,
    UserMediaArtwork,
    django_auth,
    entry_payload,
    get_object_or_404,
    transaction,
)
from ..images import CUSTOM_ARTWORK_KINDS, prune_custom_artwork, store_custom_artwork
from . import router


def require_csrf(request) -> None:
    response = check_csrf(request)
    if response is not None:
        raise HttpError(403, "보안 인증에 실패했습니다. 페이지를 새로고침한 뒤 다시 시도해 주세요")


def validate_artwork_kind(kind: str) -> str:
    if kind not in CUSTOM_ARTWORK_KINDS:
        raise HttpError(400, "포스터 또는 배경 이미지만 변경할 수 있습니다")
    return kind


@router.post("/library/{entry_id}/artwork/{kind}", response=LibraryItemOut, auth=django_auth)
@transaction.atomic
def upload_library_artwork(request, entry_id: int, kind: str, file: File[UploadedFile]):
    require_csrf(request)
    kind = validate_artwork_kind(kind)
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
        revision = store_custom_artwork(request.user.id, entry.media_id, kind, content)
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
    setattr(artwork, revision_field, revision)
    artwork.save(update_fields=[revision_field, "updated_at"])
    transaction.on_commit(
        lambda: prune_custom_artwork(request.user.id, entry.media_id, kind, keep_revision=revision)
    )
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
        setattr(artwork, revision_field, "")
        other_field = "backdrop_revision" if kind == "poster" else "poster_revision"
        if getattr(artwork, other_field):
            artwork.save(update_fields=[revision_field, "updated_at"])
        else:
            artwork.delete()
            artwork = None
    transaction.on_commit(lambda: prune_custom_artwork(request.user.id, entry.media_id, kind))
    return entry_payload(entry, artwork)
