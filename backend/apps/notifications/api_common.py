"""What the notification routes share: the answers they build, the rows they look up and the checks on what is sent."""

from typing import Any

from apps.core.api_errors import ApiError
from apps.media.models import TrackingEntry

from .config import public_channel_config
from .models import NotificationChannel, NotificationSettings

MAX_NOTIFICATION_CHANNELS = 10
MAX_EXCLUDED_MEDIA = 500
TEST_NOTIFICATION_COOLDOWN_SECONDS = 10


def channel_name(value: Any) -> str:
    if not isinstance(value, str):
        raise ApiError(400, "invalid_request")
    name = value.strip()
    if not name or len(name) > 80:
        raise ApiError(400, "notification_name_length")
    return name


def channel_provider(value: Any) -> str:
    allowed = {choice for choice, _ in NotificationChannel.Provider.choices}
    if value not in allowed:
        raise ApiError(400, "invalid_request")
    return value


def check_lead_minutes(value: Any) -> int:
    if not isinstance(value, int) or isinstance(value, bool) or not 0 <= value <= 10_080:
        raise ApiError(400, "invalid_request")
    return value


def check_excluded_addition(user, notification_settings: NotificationSettings, media_id: int) -> None:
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


def user_settings(user) -> NotificationSettings:
    notification_settings, _created = NotificationSettings.objects.get_or_create(user=user)
    return notification_settings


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
