"""Classification and record scope projections from the existing stored values."""

from django.db.models import F

from .models import MediaItem, TrackingEntry


def classification_payload(media: MediaItem, override: str = "") -> dict:
    automatic = media.library_category or media.media_type
    return {"automatic": automatic, "override": override or None, "effective": override or automatic}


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
