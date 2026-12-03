from django.db import transaction

from apps.core.api_errors import ApiError
from apps.core.csrf import require_csrf
from apps.media.contract import catalog_auth

from ..api_common import check_excluded_addition, check_lead_minutes, excluded_payload, settings_payload, user_settings
from ..api_schemas import ExcludedMediaIn, ExcludedMediaOut, NotificationSettingsOut, NotificationSettingsPatchIn
from ..models import NotificationSettings
from . import router


# The settings carry the catalog contract check, so a tab from before their answer changed is told to refresh.
@router.get("/settings", response=NotificationSettingsOut, auth=catalog_auth)
def get_notification_settings(request):
    return settings_payload(user_settings(request.user))


@router.patch("/settings", response=NotificationSettingsOut, auth=catalog_auth)
def update_notification_settings(request, payload: NotificationSettingsPatchIn):
    require_csrf(request)
    values = payload.dict(exclude_unset=True)
    if any(value is None for value in values.values()):
        raise ApiError(400, "invalid_request")
    if "lead_minutes" in values:
        check_lead_minutes(values["lead_minutes"])
    notification_settings = user_settings(request.user)
    for name, value in values.items():
        setattr(notification_settings, name, value)
    # Only the fields sent, so two saves at once each keep what the other changed.
    notification_settings.save(update_fields=[*values, "updated_at"])
    return settings_payload(notification_settings)


# The excluded works are a list of their own beside the settings, changed one work at a time, so a screen holding an
# older list never takes back another change.
@router.get("/settings/excluded", response=list[ExcludedMediaOut], auth=catalog_auth)
def list_excluded_media(request):
    return excluded_payload(user_settings(request.user))


@router.post("/settings/excluded", response=list[ExcludedMediaOut], auth=catalog_auth)
def add_excluded_media(request, payload: ExcludedMediaIn):
    require_csrf(request)
    with transaction.atomic():
        # The settings row is locked, so two additions at once cannot both find room under the cap.
        notification_settings = NotificationSettings.objects.select_for_update().get(pk=user_settings(request.user).pk)
        if not notification_settings.excluded_media.filter(id=payload.media_id).exists():
            check_excluded_addition(request.user, notification_settings, payload.media_id)
            notification_settings.excluded_media.add(payload.media_id)
    return excluded_payload(notification_settings)


@router.delete("/settings/excluded/{media_id}", response=list[ExcludedMediaOut], auth=catalog_auth)
def remove_excluded_media(request, media_id: int):
    require_csrf(request)
    notification_settings = user_settings(request.user)
    notification_settings.excluded_media.remove(media_id)
    return excluded_payload(notification_settings)
