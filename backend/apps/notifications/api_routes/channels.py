from django.core.cache import cache
from django.db import transaction
from django.utils import timezone
from ninja.security import django_auth

from apps.core.api_errors import ApiError
from apps.core.csrf import require_csrf
from apps.core.messages import user_language

from ..api_common import (
    MAX_NOTIFICATION_CHANNELS,
    TEST_NOTIFICATION_COOLDOWN_SECONDS,
    channel_name,
    channel_payload,
    channel_provider,
    raise_test_failure,
    user_channel,
    user_settings,
)
from ..api_schemas import DeleteOut, NotificationChannelCreateIn, NotificationChannelOut, NotificationChannelPatchIn
from ..config import edited_channel_config, validate_channel_config
from ..models import NotificationChannel
from ..sender import failure_text, send_test_notification
from . import router


@router.get("/channels", response=list[NotificationChannelOut], auth=django_auth)
def list_notification_channels(request):
    channels = NotificationChannel.objects.filter(user=request.user)
    return [channel_payload(channel) for channel in channels]


@router.post("/channels", response=NotificationChannelOut, auth=django_auth)
def create_notification_channel(request, payload: NotificationChannelCreateIn):
    require_csrf(request)
    if NotificationChannel.objects.filter(user=request.user).count() >= MAX_NOTIFICATION_CHANNELS:
        raise ApiError(400, "notification_channels_full", max_count=MAX_NOTIFICATION_CHANNELS)
    provider = channel_provider(payload.provider)
    config, destination_label = validate_channel_config(provider, payload.config)
    channel = NotificationChannel(
        user=request.user,
        name=channel_name(payload.name),
        provider=provider,
        enabled=payload.enabled,
        destination_label=destination_label,
    )
    with transaction.atomic():
        channel.set_config(config)
        channel.save()
        # Delivery goes by the user's settings, so a first channel brings them into being.
        user_settings(request.user)
    return channel_payload(channel)


@router.patch("/channels/{channel_id}", response=NotificationChannelOut, auth=django_auth)
def update_notification_channel(request, channel_id: int, payload: NotificationChannelPatchIn):
    require_csrf(request)
    values = payload.dict(exclude_unset=True)
    if any(value is None for value in values.values()):
        raise ApiError(400, "invalid_request")
    channel = user_channel(request, channel_id)
    fields = ["updated_at"]
    if "name" in values:
        channel.name = channel_name(values["name"])
        fields.append("name")
    if "enabled" in values:
        channel.enabled = values["enabled"]
        fields.append("enabled")
    if "clear_secrets" in values and "config" not in values:
        raise ApiError(400, "invalid_request")
    if "config" in values:
        config, channel.destination_label = edited_channel_config(
            channel, values["config"], clear=values.get("clear_secrets", []),
        )
        if config != channel.get_config():
            # A test of the old connection says nothing about the new one.
            channel.last_tested_at = channel.last_test_success = None
            channel.last_error = ""
            fields += ["last_tested_at", "last_test_success", "last_error"]
        channel.set_config(config)
        fields += ["encrypted_config", "destination_label"]
    # Only the fields sent, so switching a channel while its edit is saved keeps both.
    channel.save(update_fields=fields)
    return channel_payload(channel)


@router.delete("/channels/{channel_id}", response=DeleteOut, auth=django_auth)
def delete_notification_channel(request, channel_id: int):
    require_csrf(request)
    user_channel(request, channel_id).delete()
    return {"ok": True}


@router.post("/channels/{channel_id}/test", response=NotificationChannelOut, auth=django_auth)
def test_notification_channel(request, channel_id: int):
    require_csrf(request)
    channel = user_channel(request, channel_id)
    rate_key = f"notification-test:{request.user.id}:{channel.id}"
    try:
        allowed = cache.add(rate_key, 1, timeout=TEST_NOTIFICATION_COOLDOWN_SECONDS)
    except Exception:
        allowed = True
    if not allowed:
        raise ApiError(429, "notification_test_cooldown")

    language = user_language(request.user)
    success, failure = send_test_notification(channel, language=language)
    channel.last_tested_at = timezone.now()
    channel.last_test_success = success
    channel.last_error = "" if success else failure_text(language, failure)
    channel.save(update_fields=["last_tested_at", "last_test_success", "last_error"])
    if not success:
        raise_test_failure(failure)
    return channel_payload(channel)
