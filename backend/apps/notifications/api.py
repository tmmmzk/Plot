from __future__ import annotations

from datetime import datetime, time
from typing import Any

from django.core.cache import cache
from django.db import transaction
from django.utils import timezone
from ninja import Router, Schema
from ninja.security import django_auth

from apps.core.api_errors import ApiError
from apps.core.csrf import require_csrf
from apps.core.messages import user_language
from apps.media.contract import catalog_auth
from apps.media.models import TrackingEntry

from .config import (
    edited_channel_config,
    public_channel_config,
    validate_channel_config,
)
from .models import NotificationChannel, NotificationSettings
from .sender import failure_text, send_test_notification

router = Router(tags=["notifications"])
MAX_NOTIFICATION_CHANNELS = 10
MAX_EXCLUDED_MEDIA = 500
TEST_NOTIFICATION_COOLDOWN_SECONDS = 10


class NotificationChannelCreateIn(Schema):
    name: str
    provider: str
    enabled: bool = True
    config: dict[str, Any]


class NotificationChannelOut(Schema):
    id: int
    name: str
    provider: str
    provider_label: str
    enabled: bool
    destination_label: str
    config: dict[str, Any]
    stored_secrets: list[str]
    last_tested_at: datetime | None
    last_test_success: bool | None
    last_error: str
    created_at: datetime
    updated_at: datetime


class NotificationChannelPatchIn(Schema):
    name: str | None = None
    enabled: bool | None = None
    config: dict[str, Any] | None = None
    # Stored secrets to remove, since a blank one in `config` keeps what is stored. Sent with `config`.
    clear_secrets: list[str] | None = None


class NotificationSettingsPatchIn(Schema):
    release_enabled: bool | None = None
    lead_minutes: int | None = None
    digest_enabled: bool | None = None
    digest_time: time | None = None


class ExcludedMediaOut(Schema):
    """A work left out of notifications, with its title kept for a work since taken out of the library."""
    id: int
    title: str


class NotificationSettingsOut(Schema):
    release_enabled: bool
    lead_minutes: int
    digest_enabled: bool
    digest_time: str


class ExcludedMediaIn(Schema):
    media_id: int


class DeleteOut(Schema):
    ok: bool


def _name(value: Any) -> str:
    if not isinstance(value, str):
        raise ApiError(400, "invalid_request")
    name = value.strip()
    if not name or len(name) > 80:
        raise ApiError(400, "notification_name_length")
    return name


def _provider(value: Any) -> str:
    allowed = {choice for choice, _ in NotificationChannel.Provider.choices}
    if value not in allowed:
        raise ApiError(400, "invalid_request")
    return value


def _lead_minutes(value: Any) -> int:
    if not isinstance(value, int) or isinstance(value, bool) or not 0 <= value <= 10_080:
        raise ApiError(400, "invalid_request")
    return value


def _check_excluded_addition(user, notification_settings: NotificationSettings, media_id: int) -> None:
    """A work added to the exclusions must be one of the library's works, and the list must have room. Taking one off
    is always allowed, so a work since removed from the library, or a list over the cap, can still shrink."""
    if notification_settings.excluded_media.count() >= MAX_EXCLUDED_MEDIA:
        raise ApiError(400, "notification_excluded_full", max_count=MAX_EXCLUDED_MEDIA)
    if not TrackingEntry.objects.filter(user=user, season_number__isnull=True, media_id=media_id).exists():
        raise ApiError(400, "notification_excluded_not_in_library")


def channel_payload(channel: NotificationChannel) -> dict[str, Any]:
    config, stored_secrets = public_channel_config(channel)
    return {
        "id": channel.id,
        "name": channel.name,
        "provider": channel.provider,
        "provider_label": channel.get_provider_display(),
        "enabled": channel.enabled,
        "destination_label": channel.destination_label,
        "config": config,
        "stored_secrets": stored_secrets,
        "last_tested_at": channel.last_tested_at,
        "last_test_success": channel.last_test_success,
        "last_error": channel.last_error,
        "created_at": channel.created_at,
        "updated_at": channel.updated_at,
    }


def settings_payload(notification_settings: NotificationSettings) -> dict[str, Any]:
    return {
        "release_enabled": notification_settings.release_enabled,
        "lead_minutes": notification_settings.lead_minutes,
        "digest_enabled": notification_settings.digest_enabled,
        "digest_time": notification_settings.digest_time.strftime("%H:%M"),
    }


def excluded_payload(notification_settings: NotificationSettings) -> list[dict[str, Any]]:
    return list(notification_settings.excluded_media.order_by("id").values("id", "title"))


def user_channel(request, channel_id: int) -> NotificationChannel:
    channel = NotificationChannel.objects.filter(pk=channel_id, user=request.user).first()
    if channel is None:
        raise ApiError(404, "notification_not_found")
    return channel


@router.get("/channels", response=list[NotificationChannelOut], auth=django_auth)
def list_notification_channels(request):
    channels = NotificationChannel.objects.filter(user=request.user)
    return [channel_payload(channel) for channel in channels]


@router.post("/channels", response=NotificationChannelOut, auth=django_auth)
def create_notification_channel(request, payload: NotificationChannelCreateIn):
    require_csrf(request)
    if NotificationChannel.objects.filter(user=request.user).count() >= MAX_NOTIFICATION_CHANNELS:
        raise ApiError(400, "notification_channels_full", max_count=MAX_NOTIFICATION_CHANNELS)
    provider = _provider(payload.provider)
    config, destination_label = validate_channel_config(provider, payload.config)
    channel = NotificationChannel(
        user=request.user,
        name=_name(payload.name),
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
        channel.name = _name(values["name"])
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


def raise_test_failure(failure: str):
    """The test's failed send as a refusal the screen words, one code for each reason the sender gives."""
    if failure == "notification.failure.connectionInvalid":
        raise ApiError(502, "notification_test_connection_invalid")
    if failure == "notification.failure.connectionUnreadable":
        raise ApiError(502, "notification_test_connection_unreadable")
    if failure == "notification.failure.discordRejected":
        raise ApiError(502, "notification_test_discord_rejected")
    if failure == "notification.failure.slackRejected":
        raise ApiError(502, "notification_test_slack_rejected")
    if failure == "notification.failure.ntfyRejected":
        raise ApiError(502, "notification_test_ntfy_rejected")
    if failure == "notification.failure.providerRejected":
        raise ApiError(502, "notification_test_provider_rejected")
    raise ApiError(502, "notification_test_failed")


def user_settings(user) -> NotificationSettings:
    notification_settings, _created = NotificationSettings.objects.get_or_create(user=user)
    return notification_settings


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
        _lead_minutes(values["lead_minutes"])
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
            _check_excluded_addition(request.user, notification_settings, payload.media_id)
            notification_settings.excluded_media.add(payload.media_id)
    return excluded_payload(notification_settings)


@router.delete("/settings/excluded/{media_id}", response=list[ExcludedMediaOut], auth=catalog_auth)
def remove_excluded_media(request, media_id: int):
    require_csrf(request)
    notification_settings = user_settings(request.user)
    notification_settings.excluded_media.remove(media_id)
    return excluded_payload(notification_settings)
