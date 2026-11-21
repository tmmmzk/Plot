from django.db import transaction
from ninja import File, UploadedFile
from ninja.security import django_auth

from ..api_errors import ApiError
from apps.media.image_sources import ImageCacheError, ImageSourceError
from apps.media.image_storage import prune_home_background, store_home_background
from ..api_common import preferences_payload
from ..csrf import require_csrf
from ..api_schemas import PreferencesOut
from ..models import UserPreferences, get_user_preferences
from ..profile_images import AVATAR_INPUT_MAX_BYTES, normalize_avatar_image
from .router import router

HOME_BACKGROUND_INPUT_MAX_BYTES = 15 * 1024 * 1024


def _background_error(error: ImageSourceError) -> ApiError:
    reason = str(error)
    if reason == "Image is empty":
        return ApiError(400, "image_empty")
    if reason == "Image must be 15 MB or smaller":
        return ApiError(400, "background_too_large", max_mb=15)
    if reason == "Image must be a PNG, JPEG, or WebP file":
        return ApiError(400, "image_type_unsupported")
    if reason == "Image dimensions are too large":
        return ApiError(400, "image_dimensions_too_large")
    return ApiError(400, "background_unprocessable")


@router.post("/auth/avatar", response=PreferencesOut, auth=django_auth, operation_id="apps_core_api_upload_avatar")
def upload_avatar(request, file: File[UploadedFile]):
    require_csrf(request)
    if file.size and file.size > AVATAR_INPUT_MAX_BYTES:
        raise ApiError(400, "avatar_too_large", max_mb=10)
    try:
        content = file.read(AVATAR_INPUT_MAX_BYTES + 1)
    except OSError as exc:
        raise ApiError(400, "avatar_unreadable") from exc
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
        raise ApiError(400, "background_too_large", max_mb=15)
    try:
        content = file.read(HOME_BACKGROUND_INPUT_MAX_BYTES + 1)
    except OSError as exc:
        raise ApiError(400, "background_unreadable") from exc
    if len(content) > HOME_BACKGROUND_INPUT_MAX_BYTES:
        raise ApiError(400, "background_too_large", max_mb=15)
    # Serialize the file write with preference changes and post-commit cleanup.
    preferences, _ = UserPreferences.objects.select_for_update().get_or_create(user=request.user)
    try:
        revision = store_home_background(request.user.id, content)
    except ImageSourceError as exc:
        raise _background_error(exc) from exc
    except (ImageCacheError, OSError) as exc:
        raise ApiError(503, "background_save_failed") from exc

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
