from __future__ import annotations

from datetime import datetime, time
from typing import Any

from django.core.cache import cache
from django.db import transaction
from django.utils import timezone
from ninja import Router, Schema
from ninja.errors import HttpError
from ninja.security import django_auth

from apps.core.csrf import require_csrf
from apps.media.models import TrackingEntry

from .config import NotificationConfigurationError, validate_channel_config
from .models import NotificationChannel, NotificationSettings
from .sender import send_test_notification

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
    last_tested_at: datetime | None
    last_test_success: bool | None
    last_error: str
    created_at: datetime
    updated_at: datetime


class NotificationChannelPatchIn(Schema):
    enabled: bool


class NotificationSettingsPatchIn(Schema):
    release_enabled: bool | None = None
    lead_minutes: int | None = None
    digest_enabled: bool | None = None
    digest_time: time | None = None
    excluded_media_ids: list[int] | None = None


class NotificationSettingsOut(Schema):
    release_enabled: bool
    lead_minutes: int
    digest_enabled: bool
    digest_time: str
    excluded_media_ids: list[int]


class DeleteOut(Schema):
    ok: bool


def _name(value: Any, *, label: str) -> str:
    if not isinstance(value, str):
        raise HttpError(400, f"{label}이 올바르지 않습니다")
    name = value.strip()
    if not name or len(name) > 80:
        raise HttpError(400, f"{label}은 1~80자로 입력해 주세요")
    return name


def _provider(value: Any) -> str:
    allowed = {choice for choice, _ in NotificationChannel.Provider.choices}
    if value not in allowed:
        raise HttpError(400, "지원하지 않는 알림 제공자입니다")
    return value


def _lead_minutes(value: Any) -> int:
    if not isinstance(value, int) or isinstance(value, bool) or not 0 <= value <= 10_080:
        raise HttpError(400, "사전 알림은 일정 1주 전까지 설정할 수 있습니다")
    return value


def _excluded_media_ids(user, value: Any) -> list[int]:
    if not isinstance(value, list) or len(value) > MAX_EXCLUDED_MEDIA:
        raise HttpError(400, f"제외 작품은 최대 {MAX_EXCLUDED_MEDIA}개까지 설정할 수 있습니다")
    if any(not isinstance(media_id, int) or isinstance(media_id, bool) or media_id < 1 for media_id in value):
        raise HttpError(400, "제외 작품이 올바르지 않습니다")
    media_ids = list(dict.fromkeys(value))
    if not media_ids:
        return []
    owned_ids = set(
        TrackingEntry.objects.filter(
            user=user,
            season_number__isnull=True,
            media_id__in=media_ids,
        ).values_list("media_id", flat=True)
    )
    if owned_ids != set(media_ids):
        raise HttpError(400, "라이브러리에 있는 지원 작품만 제외할 수 있습니다")
    return media_ids


def channel_payload(channel: NotificationChannel) -> dict[str, Any]:
    return {
        "id": channel.id,
        "name": channel.name,
        "provider": channel.provider,
        "provider_label": channel.get_provider_display(),
        "enabled": channel.enabled,
        "destination_label": channel.destination_label,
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
        "excluded_media_ids": sorted(media.id for media in notification_settings.excluded_media.all()),
    }


def user_channel(request, channel_id: int) -> NotificationChannel:
    channel = NotificationChannel.objects.filter(pk=channel_id, user=request.user).first()
    if channel is None:
        raise HttpError(404, "알림 채널을 찾을 수 없습니다")
    return channel


@router.get("/channels", response=list[NotificationChannelOut], auth=django_auth)
def list_notification_channels(request):
    channels = NotificationChannel.objects.filter(user=request.user)
    return [channel_payload(channel) for channel in channels]


@router.post("/channels", response=NotificationChannelOut, auth=django_auth)
def create_notification_channel(request, payload: NotificationChannelCreateIn):
    require_csrf(request)
    if NotificationChannel.objects.filter(user=request.user).count() >= MAX_NOTIFICATION_CHANNELS:
        raise HttpError(400, f"알림 채널은 최대 {MAX_NOTIFICATION_CHANNELS}개까지 만들 수 있습니다")
    provider = _provider(payload.provider)
    try:
        config, destination_label = validate_channel_config(provider, payload.config)
    except NotificationConfigurationError as exc:
        raise HttpError(400, str(exc)) from exc
    channel = NotificationChannel(
        user=request.user,
        name=_name(payload.name, label="알림 채널 이름"),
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
    channel = user_channel(request, channel_id)
    # Saving moves `updated_at`, which holds back notifications already due, so only a real switch does.
    if channel.enabled != payload.enabled:
        channel.enabled = payload.enabled
        channel.save(update_fields=["enabled", "updated_at"])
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
        raise HttpError(429, "테스트 알림은 잠시 후 다시 보내 주세요")

    success, error = send_test_notification(channel)
    channel.last_tested_at = timezone.now()
    channel.last_test_success = success
    channel.last_error = "" if success else (error or "알림을 전송하지 못했습니다")[:255]
    # A test is not a settings change, so it must not hold back notifications that are already due.
    channel.save(update_fields=["last_tested_at", "last_test_success", "last_error"])
    if not success:
        raise HttpError(502, channel.last_error)
    return channel_payload(channel)


def user_settings(user) -> NotificationSettings:
    notification_settings, _created = NotificationSettings.objects.get_or_create(user=user)
    return notification_settings


@router.get("/settings", response=NotificationSettingsOut, auth=django_auth)
def get_notification_settings(request):
    return settings_payload(user_settings(request.user))


@router.patch("/settings", response=NotificationSettingsOut, auth=django_auth)
def update_notification_settings(request, payload: NotificationSettingsPatchIn):
    """Store only what actually changed, moving the change time of each kind it widens.

    Delivery holds back what was already due before a kind's change time, so saving the same settings again
    holds nothing back, and a change to one kind holds nothing of the other back.
    """
    require_csrf(request)
    values = payload.dict(exclude_unset=True)
    if any(value is None for value in values.values()):
        raise HttpError(400, "알림 설정 값이 올바르지 않습니다")
    if "lead_minutes" in values:
        _lead_minutes(values["lead_minutes"])
    excluded_ids = values.pop("excluded_media_ids", None)
    if excluded_ids is not None:
        excluded_ids = _excluded_media_ids(request.user, excluded_ids)
    with transaction.atomic():
        user_settings(request.user)
        notification_settings = NotificationSettings.objects.select_for_update().get(user=request.user)
        changed = [name for name, value in values.items() if getattr(notification_settings, name) != value]
        for name in changed:
            setattr(notification_settings, name, values[name])
        current_excluded = set(notification_settings.excluded_media.values_list("id", flat=True))
        if excluded_ids is not None and set(excluded_ids) == current_excluded:
            excluded_ids = None
        # Excluding more only narrows what is sent; letting a work back in widens both kinds.
        unexcluded = excluded_ids is not None and bool(current_excluded - set(excluded_ids))
        now = timezone.now()
        if unexcluded or {"release_enabled", "lead_minutes"} & set(changed):
            notification_settings.release_changed_at = now
            changed.append("release_changed_at")
        if unexcluded or {"digest_enabled", "digest_time"} & set(changed):
            notification_settings.digest_changed_at = now
            changed.append("digest_changed_at")
        if changed:
            notification_settings.save(update_fields=[*changed, "updated_at"])
        if excluded_ids is not None:
            notification_settings.excluded_media.set(excluded_ids)
    return settings_payload(notification_settings)
