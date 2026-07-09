from django.contrib import admin

from .models import ProviderConfig


@admin.register(ProviderConfig)
class ProviderConfigAdmin(admin.ModelAdmin):
    list_display = (
        "display_name",
        "provider_key",
        "enabled",
        "priority",
        "credentials_configured",
        "last_health_status",
    )
    list_filter = ("enabled", "last_health_status")
    search_fields = ("display_name", "provider_key")
    readonly_fields = ("created_at", "updated_at", "last_health_checked_at")
    ordering = ("priority", "display_name")

