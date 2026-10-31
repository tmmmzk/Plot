"""Work summary, classification, record scope and activity change projections from the existing stored values."""

from apps.providers.types import item_summary

from .image_sources import season_image_url
from .models import MediaItem, TrackingEntry


def stored_item_summary(media: MediaItem, poster_url: str) -> dict:
    """A stored work's summary, with the poster the response shows for it."""
    return item_summary(
        provider=media.primary_provider,
        provider_id=media.primary_provider_id,
        url=media.external_url,
        title=media.title,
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


def series_with_seasons(entries: list[TrackingEntry]) -> set[int]:
    """The series records among an already complete collection of a user's records that group regular seasons."""
    return {entry.parent_entry_id for entry in entries if entry.parent_entry_id is not None and entry.season_number >= 1}


def tracking_scope_kind(entry: TrackingEntry, grouping: set[int] | None = None) -> str:
    """A season, a series grouping regular seasons, or a work; a series without any stands for itself like a work."""
    if entry.season_number is not None:
        return "season"
    if entry.media.media_type != MediaItem.MediaType.TV:
        return "work"
    if grouping is None:
        groups = TrackingEntry.objects.filter(parent_entry=entry, season_number__gte=1).exists()
    else:
        groups = entry.id in grouping
    return "season_summary" if groups else "work"
