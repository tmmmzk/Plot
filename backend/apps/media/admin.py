from django.contrib import admin

from .models import MediaExternalId, MediaItem, TrackingEntry, TrackingEvent


class MediaExternalIdInline(admin.TabularInline):
    model = MediaExternalId
    extra = 0


@admin.register(MediaItem)
class MediaItemAdmin(admin.ModelAdmin):
    list_display = ("title", "media_type", "release_year", "primary_provider")
    list_filter = ("media_type", "primary_provider")
    search_fields = ("title", "original_title", "primary_provider_id")
    inlines = [MediaExternalIdInline]


@admin.register(TrackingEntry)
class TrackingEntryAdmin(admin.ModelAdmin):
    list_display = ("user", "media", "status", "progress", "total", "score")
    list_filter = ("status", "media__media_type")
    search_fields = ("user__username", "media__title")


@admin.register(TrackingEvent)
class TrackingEventAdmin(admin.ModelAdmin):
    list_display = ("entry", "kind", "occurred_at")
    list_filter = ("kind",)

