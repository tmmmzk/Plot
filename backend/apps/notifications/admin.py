from django.contrib import admin

from .models import (
    DigestNotificationDelivery,
    NotificationChannel,
    NotificationSettings,
    ReleaseNotificationDelivery,
)


@admin.register(NotificationChannel)
class NotificationChannelAdmin(admin.ModelAdmin):
    list_display = ("name", "user", "provider", "enabled", "last_test_success")
    list_filter = ("provider", "enabled", "last_test_success")
    search_fields = ("name", "user__username", "user__email", "destination_label")
    readonly_fields = ("encrypted_config",)


@admin.register(NotificationSettings)
class NotificationSettingsAdmin(admin.ModelAdmin):
    list_display = ("user", "release_enabled", "lead_minutes", "digest_enabled", "digest_time", "updated_at")
    list_filter = ("release_enabled", "digest_enabled")
    search_fields = ("user__username", "user__email")
    filter_horizontal = ("excluded_media",)


@admin.register(ReleaseNotificationDelivery)
class ReleaseNotificationDeliveryAdmin(admin.ModelAdmin):
    list_display = ("channel", "release_event", "status", "attempt_count", "scheduled_for", "sent_at")
    list_filter = ("status", "channel__provider")
    search_fields = ("channel__name", "channel__user__username", "release_event__media__title")


@admin.register(DigestNotificationDelivery)
class DigestNotificationDeliveryAdmin(admin.ModelAdmin):
    list_display = ("channel", "target_date", "status", "attempt_count", "scheduled_for", "sent_at")
    list_filter = ("status", "channel__provider")
    search_fields = ("channel__name", "channel__user__username")
