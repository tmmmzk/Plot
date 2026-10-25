from django.db import transaction
from ninja import File, UploadedFile
from ninja.errors import HttpError
from ninja.security import django_auth

from apps.media.image_sources import ImageCacheError, ImageSourceError
from apps.media.image_storage import prune_home_background, store_home_background
from ..api_common import preferences_payload
from ..csrf import require_csrf
from ..api_schemas import PreferencesOut
from ..models import UserPreferences, get_user_preferences
from ..profile_images import AVATAR_INPUT_MAX_BYTES, normalize_avatar_image
from .router import router

HOME_BACKGROUND_INPUT_MAX_BYTES = 15 * 1024 * 1024


@router.post("/auth/avatar", response=PreferencesOut, auth=django_auth, operation_id="apps_core_api_upload_avatar")
def upload_avatar(request, file: File[UploadedFile]):
    require_csrf(request)
    if file.size and file.size > AVATAR_INPUT_MAX_BYTES:
        raise HttpError(400, "Avatar image must be 10 MB or smaller")
    try:
        content = file.read(AVATAR_INPUT_MAX_BYTES + 1)
    except OSError as exc:
        raise HttpError(400, "Avatar image could not be read") from exc
    preferences = get_user_preferences(request.user)
    preferences.avatar_data_url = normalize_avatar_image(content)
    preferences.save(update_fields=["avatar_data_url", "updated_at"])
    return preferences_payload(preferences)


@router.delete("/auth/avatar", response=PreferencesOut, auth=django_auth, operation_id="apps_core_api_delete_avatar")
def delete_avatar(request):
    require_csrf(request)
    preferences = get_user_preferences(request.user)
    preferences.avatar_data_url = ""
    preferences.save(update_fields=["avatar_data_url", "updated_at"])
    return preferences_payload(preferences)


@router.post("/auth/home-background", response=PreferencesOut, auth=django_auth, operation_id="apps_core_api_upload_home_background")
@transaction.atomic
def upload_home_background(request, file: File[UploadedFile]):
    require_csrf(request)
    if file.size and file.size > HOME_BACKGROUND_INPUT_MAX_BYTES:
        raise HttpError(400, "배경 이미지는 15MB 이하여야 합니다")
    try:
        content = file.read(HOME_BACKGROUND_INPUT_MAX_BYTES + 1)
    except OSError as exc:
        raise HttpError(400, "배경 이미지를 읽지 못했습니다") from exc
    if len(content) > HOME_BACKGROUND_INPUT_MAX_BYTES:
        raise HttpError(400, "배경 이미지는 15MB 이하여야 합니다")
    # Serialize the file write with preference changes and post-commit cleanup.
    preferences, _ = UserPreferences.objects.select_for_update().get_or_create(user=request.user)
    try:
        revision = store_home_background(request.user.id, content)
    except ImageSourceError as exc:
        messages = {
            "Image is empty": "빈 이미지 파일은 사용할 수 없습니다",
            "Image must be 15 MB or smaller": "배경 이미지는 15MB 이하여야 합니다",
            "Image must be a PNG, JPEG, or WebP file": "PNG, JPEG, WebP 이미지만 사용할 수 있습니다",
            "Image dimensions are too large": "이미지 크기가 너무 큽니다",
            "Image could not be decoded": "배경 이미지를 처리하지 못했습니다",
        }
        raise HttpError(400, messages.get(str(exc), "배경 이미지를 처리하지 못했습니다")) from exc
    except (ImageCacheError, OSError) as exc:
        raise HttpError(503, "배경 이미지를 저장하지 못했습니다. 잠시 후 다시 시도해 주세요") from exc

    preferences.home_background_revision = revision
    preferences.save(update_fields=["home_background_revision", "updated_at"])
    transaction.on_commit(lambda: prune_home_background(request.user.id))
    return preferences_payload(preferences)


@router.delete("/auth/home-background", response=PreferencesOut, auth=django_auth, operation_id="apps_core_api_delete_home_background")
@transaction.atomic
def delete_home_background(request):
    require_csrf(request)
    preferences, _ = UserPreferences.objects.select_for_update().get_or_create(user=request.user)
    preferences.home_background_revision = ""
    preferences.save(update_fields=["home_background_revision", "updated_at"])
    transaction.on_commit(lambda: prune_home_background(request.user.id))
    return preferences_payload(preferences)
