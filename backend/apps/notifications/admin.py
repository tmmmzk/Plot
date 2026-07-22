from django.contrib import admin

from .models import (
    DigestNotificationDelivery,
    NotificationChannel,
    NotificationRule,
    ReleaseNotificationDelivery,
)


@admin.register(NotificationChannel)
class NotificationChannelAdmin(admin.ModelAdmin):
    list_display = ("name", "user", "provider", "enabled", "last_test_success")
    list_filter = ("provider", "enabled", "last_test_success")
    search_fields = ("name", "user__username", "user__email", "destination_label")
    readonly_fields = ("encrypted_config",)


@admin.register(NotificationRule)
class NotificationRuleAdmin(admin.ModelAdmin):
    list_display = ("name", "channel", "delivery_mode", "enabled", "updated_at")
    list_filter = ("delivery_mode", "enabled", "include_date_only")
    search_fields = ("name", "channel__name", "channel__user__username")
    filter_horizontal = ("excluded_media",)


@admin.register(ReleaseNotificationDelivery)
class ReleaseNotificationDeliveryAdmin(admin.ModelAdmin):
    list_display = ("rule", "release_event", "status", "attempt_count", "scheduled_for", "sent_at")
    list_filter = ("status", "channel__provider")
    search_fields = ("channel__name", "channel__user__username", "release_event__media__title")


@admin.register(DigestNotificationDelivery)
class DigestNotificationDeliveryAdmin(admin.ModelAdmin):
    list_display = ("rule", "target_date", "status", "attempt_count", "scheduled_for", "sent_at")
    list_filter = ("status", "rule__channel__provider")
    search_fields = ("rule__name", "rule__channel__name", "rule__channel__user__username")
