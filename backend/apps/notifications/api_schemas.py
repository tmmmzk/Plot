"""Request and response shapes of the notification API."""

from datetime import datetime, time
from typing import Any, Literal

from ninja import Schema

from .models import NotificationChannel

# The services a channel can send through.
ChannelProvider = Literal[*NotificationChannel.Provider.values]


class NotificationChannelCreateIn(Schema):
    name: str
    provider: ChannelProvider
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
