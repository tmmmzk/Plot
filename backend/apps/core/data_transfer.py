from __future__ import annotations

from typing import Any

from django.db.models import Prefetch
from django.utils import timezone

from apps.media.contributors import migrate_contributors
from apps.media.details import migrate_details
from apps.media.credits import migrate_credits
from apps.media.titles import migrate_titles
from apps.media.publication import migrate_publication
from apps.media.models import (
    EpisodeWatch, MediaExternalId, MediaItem, MediaList, MediaListItem,
    TrackingEntry, TrackingEvent,
)

from .data_transfer_validation import DATA_EXPORT_FORMAT, DATA_EXPORT_VERSION
from .home_sections import exported_home_sections
from .models import get_user_preferences

PREFERENCE_FIELDS = (
    "theme", "search_sources", "date_format", "time_format", "week_starts_on",
    "locale", "language", "set_finished_on_complete", "set_started_on_progress",
    "complete_all_tv_seasons", "library_grouping", "duplicate_display",
    "library_sort", "related_link_behavior", "show_voice_actor_info",
    "avatar_data_url",
)

def _date_value(value) -> str | None:
    return value.isoformat() if value else None

def _datetime_value(value) -> str | None:
    return value.isoformat() if value else None

def export_user_data(user) -> dict[str, Any]:
    preferences = get_user_preferences(user)
    entries = list(
        TrackingEntry.objects.filter(user=user)
        .select_related("media", "parent_entry")
        .prefetch_related(
            Prefetch("episode_watches", queryset=EpisodeWatch.objects.order_by("id"), to_attr="export_episode_watches"),
            Prefetch("events", queryset=TrackingEvent.objects.order_by("occurred_at", "id"), to_attr="export_events"),
        )
        .order_by("media_id", "season_number", "playthrough", "id")
    )
    media_lists = list(
        MediaList.objects.filter(user=user)
        .prefetch_related(
            Prefetch(
                "items",
                queryset=MediaListItem.objects.order_by("position", "id"),
                to_attr="export_items",
            )
        )
        .order_by("id")
    )
    media_ids = {entry.media_id for entry in entries}
    media_ids.update(item.media_id for media_list in media_lists for item in media_list.export_items)
    media_items = {
        media.id: media
        for media in MediaItem.objects.filter(id__in=media_ids).prefetch_related(
            Prefetch(
                "external_ids",
                queryset=MediaExternalId.objects.order_by("provider", "provider_id"),
                to_attr="export_external_ids",
            )
        )
    }
    media_refs = {media_id: f"media-{index}" for index, media_id in enumerate(sorted(media_items), start=1)}

    media_payload = []
    for media_id in sorted(media_items):
        media = media_items[media_id]
        metadata = migrate_credits(media.primary_provider, media.media_type, media.metadata or {})
        metadata = migrate_contributors(media.primary_provider, media.media_type, metadata)
        metadata = migrate_details(media.primary_provider, media.media_type, metadata)
        original_title, metadata = migrate_titles(media.primary_provider, media.media_type, media.original_title, metadata)
        release_year, metadata = migrate_publication(media.primary_provider, media.media_type, media.primary_provider_id, media.release_year, metadata)
        media_payload.append(
            {
                "ref": media_refs[media_id],
                "media_type": media.media_type,
                "title": media.title,
                "slug": media.slug,
                "previous_slugs": media.previous_slugs,
                "original_title": original_title,
                "release_year": release_year,
                "poster_url": media.poster_url,
                "primary_provider": media.primary_provider,
                "primary_provider_id": media.primary_provider_id,
                "metadata": metadata,
                "external_ids": [
                    {
                        "provider": external.provider,
                        "provider_id": external.provider_id,
                        "media_type": external.media_type,
                    }
                    for external in media.export_external_ids
                ],
                "created_at": _datetime_value(media.created_at),
                "updated_at": _datetime_value(media.updated_at),
            }
        )

    tracking_payload = []
    for entry in entries:
        tracking_payload.append(
            {
                "media_ref": media_refs[entry.media_id],
                "library_category": entry.library_category,
                "season_number": entry.season_number,
                "season_title": entry.season_title,
                "season_poster_url": entry.season_poster_url,
                "parent_playthrough": entry.parent_entry.playthrough if entry.parent_entry_id else None,
                "series_progress": entry.series_progress,
                "status": entry.status,
                "progress": float(entry.progress),
                "total": entry.total,
                "score": float(entry.score) if entry.score is not None else None,
                "repeats": entry.repeats,
                "playthrough": entry.playthrough,
                "started_on": _date_value(entry.started_on),
                "finished_on": _date_value(entry.finished_on),
                "started_on_unknown": entry.started_on_unknown,
                "finished_on_unknown": entry.finished_on_unknown,
                "notes": entry.notes,
                "created_at": _datetime_value(entry.created_at),
                "updated_at": _datetime_value(entry.updated_at),
                "episode_watches": [
                    {
                        "episode_number": watch.episode_number,
                        "provider_episode_id": watch.provider_episode_id,
                        "watched_at": _datetime_value(watch.watched_at),
                        "watched_at_unknown": watch.watched_at_unknown,
                        "created_at": _datetime_value(watch.created_at),
                        "updated_at": _datetime_value(watch.updated_at),
                    }
                    for watch in entry.export_episode_watches
                ],
                "events": [
                    {
                        "kind": event.kind,
                        "payload": event.payload,
                        "origin": event.origin,
                        "occurred_at": _datetime_value(event.occurred_at),
                    }
                    for event in entry.export_events
                ],
            }
        )

    list_payload = []
    for media_list in media_lists:
        list_payload.append(
            {
                "title": media_list.title,
                "description": media_list.description,
                "backup_id": str(media_list.backup_id),
                "kind": media_list.kind,
                **({"rules": media_list.rules} if media_list.kind == MediaList.Kind.SMART else {}),
                "items": [
                    {"media_ref": media_refs[item.media_id]}
                    for item in media_list.export_items
                ],
                "created_at": _datetime_value(media_list.created_at),
                "updated_at": _datetime_value(media_list.updated_at),
            }
        )

    return {
        "format": DATA_EXPORT_FORMAT,
        "version": DATA_EXPORT_VERSION,
        "exported_at": timezone.now().isoformat(),
        "preferences": {
            **{field: getattr(preferences, field) for field in PREFERENCE_FIELDS},
            # Lists get new IDs when restored, so list sections name them by backup ID.
            "home_sections": exported_home_sections(
                preferences.home_sections,
                {media_list.id: str(media_list.backup_id) for media_list in media_lists},
            ),
        },
        "media": media_payload,
        "trackings": tracking_payload,
        "lists": list_payload,
    }


from .data_transfer_apply import import_user_data

__all__ = ["export_user_data", "import_user_data"]
