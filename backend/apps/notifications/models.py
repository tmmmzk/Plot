from datetime import time

from django.conf import settings
from django.db import models

from apps.providers.crypto import decrypt_json, encrypt_json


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


class NotificationRule(models.Model):
    class DeliveryMode(models.TextChoices):
        BEFORE = "before", "Before schedule"
        DAILY_DIGEST = "daily_digest", "Daily digest"

    channel = models.ForeignKey(
        NotificationChannel,
        related_name="rules",
        on_delete=models.CASCADE,
    )
    name = models.CharField(max_length=80)
    enabled = models.BooleanField(default=True)
    delivery_mode = models.CharField(
        max_length=20,
        choices=DeliveryMode.choices,
        default=DeliveryMode.BEFORE,
    )
    lead_minutes = models.PositiveIntegerField(default=60)
    include_date_only = models.BooleanField(default=True)
    date_only_time = models.TimeField(default=time(9, 0))
    digest_time = models.TimeField(default=time(9, 0))
    digest_days_ahead = models.PositiveSmallIntegerField(default=0)
    media_types = models.JSONField(default=default_notification_media_types)
    event_kinds = models.JSONField(default=default_notification_event_kinds)
    tracking_statuses = models.JSONField(default=default_notification_tracking_statuses)
    excluded_media = models.ManyToManyField(
        "media.MediaItem",
        related_name="excluded_notification_rules",
        blank=True,
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["created_at", "id"]
        constraints = [
            models.CheckConstraint(
                condition=models.Q(lead_minutes__lte=10_080),
                name="notification_rule_lead_lte_week",
            ),
            models.CheckConstraint(
                condition=models.Q(digest_days_ahead__lte=7),
                name="notification_digest_days_lte_week",
            ),
        ]

    def __str__(self) -> str:
        return f"{self.channel} - {self.name}"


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
    rule = models.ForeignKey(
        NotificationRule,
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
                fields=["rule", "release_event"],
                name="unique_rule_release_delivery",
            )
        ]

    def __str__(self) -> str:
        return f"{self.rule} - {self.release_event}"


class DigestNotificationDelivery(models.Model):
    class Status(models.TextChoices):
        PENDING = "pending", "Pending"
        PROCESSING = "processing", "Processing"
        SENT = "sent", "Sent"
        FAILED = "failed", "Failed"

    rule = models.ForeignKey(
        NotificationRule,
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
                fields=["rule", "digest_date"],
                name="unique_rule_digest_delivery",
            )
        ]

    def __str__(self) -> str:
        return f"{self.rule} - {self.target_date}"
