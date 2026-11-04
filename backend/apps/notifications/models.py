from datetime import time

from django.conf import settings
from django.db import models
from django.utils import timezone

from apps.providers.crypto import decrypt_json, encrypt_json


# Defaults of the old per-channel rules, kept for the migrations that built them.
def default_notification_media_types() -> list[str]:
    return ["movie", "tv", "anime", "manga", "game", "book"]


def default_notification_event_kinds() -> list[str]:
    return ["episode", "release"]


def default_notification_tracking_statuses() -> list[str]:
    return ["planned", "in_progress"]


class NotificationChannel(models.Model):
    class Provider(models.TextChoices):
        DISCORD = "discord", "Discord"
        TELEGRAM = "telegram", "Telegram"
        EMAIL = "email", "Email"
        NTFY = "ntfy", "ntfy"
        SLACK = "slack", "Slack"
        GOOGLE_CHAT = "google-chat", "Google Chat"
        MATTERMOST = "mattermost", "Mattermost"
        GOTIFY = "gotify", "Gotify"
        PUSHOVER = "pushover", "Pushover"
        PUSHBULLET = "pushbullet", "Pushbullet"
        APPRISE_API = "apprise-api", "Apprise API"
        APPRISE = "apprise", "Apprise URL"
        BARK = "bark", "Bark"
        CHANIFY = "chanify", "Chanify"
        GUILDED = "guilded", "Guilded"
        HOME_ASSISTANT = "home-assistant", "Home Assistant"
        IFTTT = "ifttt", "IFTTT"
        MATRIX = "matrix", "Matrix"
        ROCKET_CHAT = "rocket-chat", "Rocket.Chat"
        SYNOLOGY_CHAT = "synology-chat", "Synology Chat"
        WEBEX = "webex", "Webex"

    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        related_name="notification_channels",
        on_delete=models.CASCADE,
    )
    name = models.CharField(max_length=80)
    provider = models.CharField(max_length=20, choices=Provider.choices)
    enabled = models.BooleanField(default=True)
    encrypted_config = models.TextField()
    destination_label = models.CharField(max_length=160)
    last_tested_at = models.DateTimeField(null=True, blank=True)
    last_test_success = models.BooleanField(null=True, blank=True)
    last_error = models.CharField(max_length=255, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["created_at", "id"]

    def set_config(self, config: dict) -> None:
        self.encrypted_config = encrypt_json(config)

    def get_config(self) -> dict:
        return decrypt_json(self.encrypted_config)

    def __str__(self) -> str:
        return f"{self.user} - {self.name}"


class NotificationSettings(models.Model):
    """What a user is notified of; every channel of theirs sends the same."""

    user = models.OneToOneField(
        settings.AUTH_USER_MODEL,
        related_name="notification_settings",
        on_delete=models.CASCADE,
    )
    release_enabled = models.BooleanField(default=True)
    lead_minutes = models.PositiveIntegerField(default=60)
    digest_enabled = models.BooleanField(default=False)
    digest_time = models.TimeField(default=time(9, 0))
    excluded_media = models.ManyToManyField(
        "media.MediaItem",
        related_name="excluded_notification_settings",
        blank=True,
    )
    # When what each kind sends last widened. Delivery holds back what was already due before it, so a change
    # sends no burst of late notifications, and a change to one kind holds nothing of the other back.
    release_changed_at = models.DateTimeField(default=timezone.now)
    digest_changed_at = models.DateTimeField(default=timezone.now)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [
            models.CheckConstraint(
                condition=models.Q(lead_minutes__lte=10_080),
                name="notification_settings_lead_lte_week",
            ),
        ]

    def __str__(self) -> str:
        return f"{self.user} notification settings"


class ReleaseNotificationDelivery(models.Model):
    class Status(models.TextChoices):
        PENDING = "pending", "Pending"
        PROCESSING = "processing", "Processing"
        SENT = "sent", "Sent"
        FAILED = "failed", "Failed"

    channel = models.ForeignKey(
        NotificationChannel,
        related_name="release_deliveries",
        on_delete=models.CASCADE,
    )
    release_event = models.ForeignKey(
        "media.ReleaseEvent",
        related_name="notification_deliveries",
        on_delete=models.CASCADE,
    )
    tracking_entry = models.ForeignKey(
        "media.TrackingEntry",
        related_name="release_notification_deliveries",
        on_delete=models.CASCADE,
    )
    scheduled_for = models.DateTimeField()
    status = models.CharField(max_length=20, choices=Status.choices, default=Status.PENDING)
    attempt_count = models.PositiveSmallIntegerField(default=0)
    last_attempted_at = models.DateTimeField(null=True, blank=True)
    sent_at = models.DateTimeField(null=True, blank=True)
    error = models.CharField(max_length=255, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["scheduled_for", "id"]
        indexes = [
            models.Index(
                fields=["status", "scheduled_for"],
                name="notification_due_idx",
            )
        ]
        constraints = [
            models.UniqueConstraint(
                fields=["channel", "release_event"],
                name="unique_channel_release_delivery",
            )
        ]

    def __str__(self) -> str:
        return f"{self.channel} - {self.release_event}"


class DigestNotificationDelivery(models.Model):
    class Status(models.TextChoices):
        PENDING = "pending", "Pending"
        PROCESSING = "processing", "Processing"
        SENT = "sent", "Sent"
        FAILED = "failed", "Failed"

    channel = models.ForeignKey(
        NotificationChannel,
        related_name="digest_deliveries",
        on_delete=models.CASCADE,
    )
    digest_date = models.DateField()
    target_date = models.DateField()
    scheduled_for = models.DateTimeField()
    status = models.CharField(max_length=20, choices=Status.choices, default=Status.PENDING)
    attempt_count = models.PositiveSmallIntegerField(default=0)
    last_attempted_at = models.DateTimeField(null=True, blank=True)
    sent_at = models.DateTimeField(null=True, blank=True)
    error = models.CharField(max_length=255, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["scheduled_for", "id"]
        indexes = [
            models.Index(
                fields=["status", "scheduled_for"],
                name="notification_digest_due_idx",
            )
        ]
        constraints = [
            models.UniqueConstraint(
                fields=["channel", "digest_date"],
                name="unique_channel_digest_delivery",
            )
        ]

    def __str__(self) -> str:
        return f"{self.channel} - {self.target_date}"
