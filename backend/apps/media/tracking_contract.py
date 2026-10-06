"""Work summary, classification, record scope and activity change projections from the existing stored values."""

from django.db.models import F

from apps.providers.normalization import clean_localized_title
from apps.providers.types import item_summary

from .image_sources import season_image_url
from .models import MediaItem, TrackingEntry


def display_title(media: MediaItem) -> str:
    """A work's title as responses give it: a TMDB title without the original title it repeats."""
    return clean_localized_title(media.title, media.original_title) if media.primary_provider == "tmdb" else media.title


def stored_item_summary(media: MediaItem, poster_url: str) -> dict:
    """A stored work's summary, with the poster the response shows for it."""
    return item_summary(
        provider=media.primary_provider,
        provider_id=media.primary_provider_id,
        url=media.external_url,
        title=display_title(media),
        original_title=media.original_title or None,
        media_type=media.media_type,
        release_year=media.release_year,
        poster_url=poster_url,
    )


def classification_payload(media: MediaItem, override: str = "") -> dict:
    automatic = media.library_category or media.media_type
    return {"automatic": automatic, "override": override or None, "effective": override or automatic}


def activity_change(kind: str, payload) -> dict | None:
    """A recorded change as responses give it. The stored payload keeps the note itself and how the change
    came about for history and backups; responses give a note only as whether there was one."""
    if kind == "created":
        return None
    payload = payload if isinstance(payload, dict) else {}
    if kind == "notes_changed":
        return {"before": bool(payload.get("from")), "after": bool(payload.get("to"))}
    return {"before": payload.get("from"), "after": payload.get("to")}


def activity_record(entry: TrackingEntry) -> dict:
    """The record an activity belongs to, as the timeline and a work's history name it."""
    return {
        "id": entry.id,
        "playthrough": entry.playthrough,
        "season_number": entry.season_number,
        "season": (
            {"title": entry.season_title, "poster_url": season_image_url(entry.media_id, entry.season_number, entry.season_poster_url)}
            if entry.season_number is not None
            else None
        ),
    }


def representative_seasons(entries: list[TrackingEntry]) -> dict[int, dict]:
    """Load linked seasons in one query when the caller only has parent records."""
    parents = {
        entry.id for entry in entries
        if entry.media.media_type == MediaItem.MediaType.TV and entry.season_number is None
    }
    if not parents:
        return {}
    return {
        season["parent_entry_id"]: season
        for season in TrackingEntry.objects.filter(
            parent_entry_id__in=parents,
            season_number__isnull=False,
            user_id=F("parent_entry__user_id"),
            media_id=F("parent_entry__media_id"),
        ).values("id", "parent_entry_id", "season_number", "playthrough")
    }


def season_scope_map(entries: list[TrackingEntry]) -> dict[int, dict]:
    """Use an already complete collection of a user's records without querying again."""
    parents = {entry.id: (entry.user_id, entry.media_id) for entry in entries if entry.season_number is None}
    return {
        entry.parent_entry_id: {"id": entry.id, "season_number": entry.season_number, "playthrough": entry.playthrough}
        for entry in entries if entry.season_number is not None
        and parents.get(entry.parent_entry_id) == (entry.user_id, entry.media_id)
    }


def tracking_scope_payload(entry: TrackingEntry, seasons: dict[int, dict] | None = None) -> dict:
    if entry.season_number is not None:
        return {"kind": "season", "entry_id": entry.id, "season_number": entry.season_number, "playthrough": entry.playthrough}
    if entry.media.media_type != MediaItem.MediaType.TV:
        return {"kind": "work"}
    if seasons is None:
        seasons = representative_seasons([entry])
    season = seasons.get(entry.id)
    if season is not None:
        return {"kind": "season_summary", "entry_id": season["id"], "season_number": season["season_number"], "playthrough": season["playthrough"]}
    return {"kind": "work"}
