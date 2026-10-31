"""Work summary, classification, record scope and activity change projections from the existing stored values."""

from apps.providers.types import item_summary

from .image_sources import season_image_url
from .models import MediaItem, TrackingEntry
from .tv_tracking import open_season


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


def _latest_changed_seasons(seasons) -> dict[int, dict]:
    """Each series record's summary season: the regular one changed last, which every response names alike; a special
    speaks for no series. Only a season is linked to a series record (`tracking_linked_record_is_season`)."""
    latest: dict[int, TrackingEntry] = {}
    for season in seasons:
        if season.season_number < 1:
            continue
        current = latest.get(season.parent_entry_id)
        if current is None or (season.updated_at, season.id) > (current.updated_at, current.id):
            latest[season.parent_entry_id] = season
    return {
        parent_id: {"id": season.id, "season_number": season.season_number, "playthrough": season.playthrough}
        for parent_id, season in latest.items()
    }


def representative_seasons(entries: list[TrackingEntry]) -> dict[int, dict]:
    """Load linked seasons in one query when the caller only has parent records."""
    parents = {
        entry.id for entry in entries
        if entry.media.media_type == MediaItem.MediaType.TV and entry.season_number is None
    }
    if not parents:
        return {}
    return _latest_changed_seasons(
        TrackingEntry.objects.filter(parent_entry_id__in=parents)
        .only("id", "parent_entry_id", "season_number", "playthrough", "updated_at")
    )


def season_scope_map(entries: list[TrackingEntry]) -> dict[int, dict]:
    """Use an already complete collection of a user's records without querying again."""
    return _latest_changed_seasons(entry for entry in entries if entry.parent_entry_id is not None)


def progress_target_map(entries: list[TrackingEntry]) -> dict[int, TrackingEntry]:
    """From an already complete collection of a user's records, the season each series record's quick control moves.
    One with no open season has none here: its control goes by the series' progress, and starting the next season
    is decided by the seasons the provider gives at that moment."""
    seasons: dict[int, list[TrackingEntry]] = {}
    for entry in entries:
        if entry.parent_entry_id is not None:
            seasons.setdefault(entry.parent_entry_id, []).append(entry)
    targets = {}
    for entry in entries:
        if entry.counts_seasons and (season := open_season(seasons.get(entry.id, []), 1)) is not None:
            targets[entry.id] = season
    return targets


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
