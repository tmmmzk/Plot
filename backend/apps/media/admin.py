from django.contrib import admin

from .models import (
    EpisodeWatch,
    MediaExternalId,
    MediaItem,
    MediaList,
    MediaListItem,
    MediaStructureSnapshot,
    ReleaseEvent,
    ReleaseScheduleSync,
    TrackingEntry,
    TrackingEvent,
    UserMediaArtwork,
)


class MediaExternalIdInline(admin.TabularInline):
    model = MediaExternalId
    extra = 0


class MediaListItemInline(admin.TabularInline):
    model = MediaListItem
    extra = 0
    ordering = ("position",)
    raw_id_fields = ("media",)


@admin.register(MediaItem)
class MediaItemAdmin(admin.ModelAdmin):
    list_display = ("title", "media_type", "release_year", "primary_provider")
    list_filter = ("media_type", "primary_provider")
    search_fields = ("title", "original_title", "primary_provider_id")
    inlines = [MediaExternalIdInline]


@admin.register(MediaStructureSnapshot)
class MediaStructureSnapshotAdmin(admin.ModelAdmin):
    list_display = ("media", "group_key", "revision", "refreshed_at")
    list_filter = ("media__media_type", "media__primary_provider")
    search_fields = ("media__title", "media__primary_provider_id", "group_key")


@admin.register(MediaList)
class MediaListAdmin(admin.ModelAdmin):
    list_display = ("title", "user", "updated_at")
    search_fields = ("title", "description", "user__username")
    inlines = [MediaListItemInline]


@admin.register(ReleaseEvent)
class ReleaseEventAdmin(admin.ModelAdmin):
    list_display = ("media", "kind", "season_number", "episode_number", "label", "scheduled_on", "airs_at", "status", "source")
    list_filter = ("kind", "precision", "status", "source", "media__media_type")
    search_fields = ("media__title", "media__primary_provider_id", "source_event_id", "label")


@admin.register(ReleaseScheduleSync)
class ReleaseScheduleSyncAdmin(admin.ModelAdmin):
    list_display = ("media", "source", "refreshed_at")
    list_filter = ("source",)
    search_fields = ("media__title", "media__primary_provider_id")


@admin.register(TrackingEntry)
class TrackingEntryAdmin(admin.ModelAdmin):
    list_display = ("user", "media", "status", "progress", "total", "score")
    list_filter = ("status", "media__media_type")
    search_fields = ("user__username", "media__title")


@admin.register(TrackingEvent)
class TrackingEventAdmin(admin.ModelAdmin):
    list_display = ("entry", "kind", "occurred_at")
    list_filter = ("kind",)


@admin.register(UserMediaArtwork)
class UserMediaArtworkAdmin(admin.ModelAdmin):
    list_display = (
        "user",
        "media",
        "poster_revision",
        "backdrop_revision",
        "backdrop_focus_x",
        "backdrop_focus_y",
        "updated_at",
    )
    search_fields = ("user__username", "media__title")


@admin.register(EpisodeWatch)
class EpisodeWatchAdmin(admin.ModelAdmin):
    list_display = ("entry", "episode_number", "watched_at")
    list_filter = ("entry__media__media_type",)
    search_fields = ("entry__user__username", "entry__media__title", "provider_episode_id")
