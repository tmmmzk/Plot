"""Making one tracking record: its playthrough, the values it starts with and its created event.

Every kind of record is made here, so the work's records and the TV records above them share it without importing
each other. Call it inside the mutation's transaction.
"""
from django.db.models import Max

from apps.core.models import get_user_preferences

from .episode_watches import fill_completed_episode_watches, fill_progress_episode_watches
from .models import MediaItem, TrackingEntry
from .tracking_events import record_created_event
from .tracking_schemas import TrackingEntryCreateIn
from .tracking_state import (
    apply_status_invariants,
    normalize_notes,
    normalize_progress,
    normalize_score,
    normalize_total,
    validate_status,
)
from .tracking_totals import provider_total


def set_work_category(user, media: MediaItem, override: str | None) -> str:
    """The user's category for a work, kept on every one of their records of it: each season and playthrough. None
    returns the work to its automatic category. Returns the value the records now hold."""
    category = override or ""
    TrackingEntry.objects.filter(user=user, media=media).update(library_category=category)
    return category


def create_tracking_entry(
    user,
    media: MediaItem,
    payload: TrackingEntryCreateIn,
    *,
    parent_entry: TrackingEntry | None = None,
    season_number: int | None = None,
    season_title: str = "",
    season_poster_url: str = "",
    season_total: int | None = None,
    source: str = "create",
) -> TrackingEntry:
    # A media-row lock serializes playthrough allocation for every user/media pair.
    # The database uniqueness constraint remains the final invariant.
    media = MediaItem.objects.select_for_update().get(id=media.id)
    if "library_category_override" in payload.model_fields_set:
        category = set_work_category(user, media, payload.library_category_override)
    else:
        category = TrackingEntry.objects.filter(user=user, media=media).exclude(library_category="").values_list("library_category", flat=True).first() or ""
    playthrough = (
        TrackingEntry.objects.filter(user=user, media=media, season_number=season_number).aggregate(value=Max("playthrough"))["value"] or 0
    ) + 1
    total = normalize_total(season_total if season_number is not None else payload.total)
    # A TV series counts its seasons, over the provider's whole episode count rather than what the screen showed.
    if media.media_type == MediaItem.MediaType.TV and season_number is None:
        total = provider_total(media) or total
    status = validate_status(payload.status)
    started_on = payload.started_on
    finished_on = payload.finished_on
    started_on_unknown = payload.started_on_unknown
    finished_on_unknown = payload.finished_on_unknown
    if started_on_unknown:
        started_on = None
    if finished_on_unknown:
        finished_on = None
    progress = normalize_progress(payload.progress, total)
    entry = TrackingEntry(
        library_category=category,
        user=user,
        media=media,
        parent_entry=parent_entry,
        season_number=season_number,
        season_title=season_title[:255],
        season_poster_url=season_poster_url,
        playthrough=playthrough,
        status=status,
        progress=progress,
        total=total,
        score=normalize_score(payload.score),
        started_on=started_on,
        finished_on=finished_on,
        started_on_unknown=started_on_unknown,
        finished_on_unknown=finished_on_unknown,
        notes=normalize_notes(payload.notes),
    )
    entry.assign_kind()
    apply_status_invariants(entry, None, get_user_preferences(user))
    entry.save(force_insert=True)
    record_created_event(entry, source=source)
    fill_completed_episode_watches(entry)
    fill_progress_episode_watches(entry)
    return entry
