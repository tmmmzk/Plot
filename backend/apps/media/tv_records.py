"""TV records: the series record, the season records under it and the series status the seasons move.

Only TMDB TV has seasons. A user keeps one series record per work (`tracking_one_tv_series`) with its own status,
score, notes and dates; its progress is counted from the regular seasons. A season counts its own playthroughs, so
only watching the same season again makes another one. Specials (season 0) are recorded like a season but move
nothing on the series. Call the functions here inside the mutation's transaction unless they say otherwise.
"""
from datetime import datetime
from decimal import Decimal
from typing import Any

import httpx
from django.db import transaction
from django.db.models import Max
from django.shortcuts import get_object_or_404
from django.utils import timezone
from ninja.errors import HttpError

from apps.core.models import get_user_preferences
from apps.providers.types import ProviderSearchError

from .episode_watches import fill_completed_episode_watches, normalize_watched_at, sync_entry_from_episode_watches
from .locking import lock_episode_watch, lock_tracking_entry
from .models import EpisodeWatch, MediaItem, TrackingEntry
from .structures import current_structure, get_or_refresh_structure
from .tracking_events import record_change_events, tracking_snapshot
from .tracking_rows import create_tracking_entry
from .tracking_schemas import TrackingEntryCreateIn
from .tracking_state import apply_status_invariants, first_int, normalize_progress
from .tracking_totals import provider_total
from .tv_tracking import released_season_groups, season_groups
from .url_validation import normalize_optional_url

STARTED_STATUSES = {TrackingEntry.Status.IN_PROGRESS, TrackingEntry.Status.COMPLETED}
# The creation event sources the user made, the oldest recorded by migration 0007; a series record's other
# creations came from its seasons.
USER_CREATION_SOURCES = {"create", "migration"}


def is_tv_series(entry: TrackingEntry) -> bool:
    return entry.kind == TrackingEntry.Kind.TV_SERIES


def load_tv_season_groups(
    media: MediaItem, *, suppress_errors: bool = True, specials: bool = False,
) -> list[dict[str, Any]]:
    """The seasons as the provider gives them now, stored for the transaction that follows. Call it before one; when
    the provider cannot answer, the transaction knows no seasons (see current_season_groups)."""
    try:
        structure = get_or_refresh_structure(media)
    except (ProviderSearchError, httpx.HTTPError, ValueError, TypeError):
        if not suppress_errors:
            raise
        return []
    return season_groups(structure, specials=specials)


def current_season_groups(media: MediaItem, *, specials: bool = False) -> list[dict[str, Any]]:
    """The seasons a change inside the transaction goes by: the stored ones while they belong to the work's current
    details, else none. With none, nothing is judged from the seasons: the series is not completed by them, the
    quick control starts no season, completing the series completes none and adding it starts no season 1."""
    structure = current_structure(media)
    return season_groups(structure, specials=specials) if structure is not None else []


def _released_regular_seasons(media: MediaItem) -> set[int]:
    return {
        number
        for group in released_season_groups(current_season_groups(media), timezone.localdate())
        if (number := first_int(group.get("number"))) is not None
    }


def _season_group(media: MediaItem, season_number: int) -> dict[str, Any]:
    return next(
        (group for group in current_season_groups(media, specials=True) if first_int(group.get("number")) == season_number),
        {"number": season_number},
    )


def series_entry(user, media: MediaItem) -> TrackingEntry | None:
    return TrackingEntry.objects.filter(user=user, media=media, kind=TrackingEntry.Kind.TV_SERIES).first()


def latest_season_entries(user, media: MediaItem) -> dict[int, TrackingEntry]:
    """Each season's latest playthrough."""
    latest: dict[int, TrackingEntry] = {}
    entries = (
        TrackingEntry.objects.select_for_update()
        .filter(user=user, media=media, season_number__isnull=False)
        .order_by("season_number", "-playthrough", "-id")
    )
    for entry in entries:
        latest.setdefault(entry.season_number, entry)
    return latest


def _series_of(season: TrackingEntry) -> TrackingEntry:
    series = TrackingEntry.objects.select_for_update().get(pk=season.parent_entry_id)
    series.media = season.media
    return series


def create_season_entry(
    series: TrackingEntry,
    group: dict[str, Any],
    payload: TrackingEntryCreateIn,
    *,
    source: str,
) -> TrackingEntry:
    """A season record under the series record; the season's next playthrough when it has one already."""
    season_number = first_int(group.get("number"))
    if season_number is None:
        raise ValueError("Season number is required")
    return create_tracking_entry(
        series.user,
        series.media,
        payload,
        parent_entry=series,
        season_number=season_number,
        season_title=str(group.get("title") or ("스페셜" if season_number == 0 else f"시즌 {season_number}")),
        season_poster_url=normalize_optional_url(str(group.get("poster_url") or ""), "Season poster URL"),
        season_total=first_int(group.get("item_count")),
        source=source,
    )


def counts_seasons(series: TrackingEntry) -> bool:
    """Whether the series' progress is its seasons'. One with no season record, as recorded before seasons were or
    added while the provider could not list them, keeps the progress and total the user gave it."""
    return series.season_entries.exists()


def counted_series_progress(series: TrackingEntry) -> Decimal:
    """Each regular season's furthest playthrough, added up, finished or not."""
    furthest = (
        TrackingEntry.objects.filter(parent_entry=series, season_number__gte=1)
        .values("season_number")
        .annotate(value=Max("progress"))
    )
    return normalize_progress(sum(row["value"] for row in furthest), series.total)


def restore_series_counts(series: TrackingEntry) -> None:
    """A restored series record's total and progress as the app counts them, whatever a backup copied from a
    season, as migration 0066 counts stored ones. A restore records no events."""
    if not counts_seasons(series):
        return
    series.total = provider_total(series.media)
    series.progress = counted_series_progress(series)
    series.save(update_fields=["total", "progress"])


def refresh_series_progress(series: TrackingEntry, *, source: str, counted: bool | None = None) -> None:
    """The series' progress after its seasons changed; `counted` says it counted its seasons before the change,
    which a season just deleted leaves the database unable to tell."""
    if not (counts_seasons(series) if counted is None else counted):
        return
    progress = counted_series_progress(series)
    if progress == series.progress:
        return
    before = tracking_snapshot(series)
    series.progress = progress
    series.save(update_fields=["progress", "updated_at"])
    # Prefixed like every change a season made on its series, so activity counts the season's own change once.
    record_change_events(series, before, source=f"season_{source}")


def _set_series_status(series: TrackingEntry, status: str, season: TrackingEntry, *, source: str) -> None:
    """The status a season's watching moved the series to, dated by the season when the settings fill dates."""
    before = tracking_snapshot(series)
    preferences = get_user_preferences(series.user)
    series.status = status
    if status == TrackingEntry.Status.IN_PROGRESS:
        started_on = season.started_on or timezone.localdate()
        if (
            preferences.set_started_on_progress
            and series.started_on is None
            and not series.started_on_unknown
            and (series.finished_on is None or started_on <= series.finished_on)
        ):
            series.started_on = started_on
    if status == TrackingEntry.Status.COMPLETED:
        finished_on = season.finished_on or timezone.localdate()
        if (
            preferences.set_finished_on_complete
            and series.finished_on is None
            and not series.finished_on_unknown
            and (series.started_on is None or series.started_on <= finished_on)
        ):
            series.finished_on = finished_on
    series.save(update_fields=["status", "started_on", "finished_on", "updated_at"])
    record_change_events(series, before, source=f"season_{source}")


def follow_season(
    series: TrackingEntry,
    season: TrackingEntry,
    *,
    previous_status: str | None,
    viewed: bool,
    source: str,
) -> None:
    """The series after the user changed one of its seasons: `previous_status` is the season's before, none when
    it is new, and `viewed` whether the change was watching some of it.

    Completing the last released regular season completes the series; any other watching of a regular season that
    leaves it being watched or finished makes the series watching again. Specials and provider changes never move
    it, and a status the user set stays until the seasons are watched again. A dropped series stays as the user left
    it, finished or not.
    """
    if season.season_number >= 1 and series.status != TrackingEntry.Status.DROPPED:
        finished = season.status == TrackingEntry.Status.COMPLETED and previous_status != TrackingEntry.Status.COMPLETED
        released = _released_regular_seasons(series.media)
        completed = set(
            TrackingEntry.objects.filter(
                user=series.user, media=series.media, season_number__gte=1, status=TrackingEntry.Status.COMPLETED,
            ).values_list("season_number", flat=True)
        )
        if finished and released and released <= completed:
            if series.status != TrackingEntry.Status.COMPLETED:
                _set_series_status(series, TrackingEntry.Status.COMPLETED, season, source=source)
        elif (
            viewed
            and (finished or season.status == TrackingEntry.Status.IN_PROGRESS)
            and series.status != TrackingEntry.Status.IN_PROGRESS
        ):
            _set_series_status(series, TrackingEntry.Status.IN_PROGRESS, season, source=source)
    refresh_series_progress(series, source=source)


def after_entry_change(entry: TrackingEntry, before: dict[str, Any], *, source: str) -> int:
    """The other TV records after the user changed this one; returns how many seasons a completed series completed."""
    if entry.kind == TrackingEntry.Kind.WORK:
        return 0
    if entry.kind == TrackingEntry.Kind.TV_SEASON:
        viewed = entry.progress > before["progress"] or (
            entry.status in STARTED_STATUSES and entry.status != before["status"]
        )
        follow_season(_series_of(entry), entry, previous_status=before["status"], viewed=viewed, source=source)
        return 0
    completed_count = 0
    if (
        entry.status == TrackingEntry.Status.COMPLETED
        and before["status"] != TrackingEntry.Status.COMPLETED
        and get_user_preferences(entry.user).complete_all_tv_seasons
    ):
        completed_count = complete_released_seasons(entry)
    refresh_series_progress(entry, source=source)
    return completed_count


def _set_season_status(season: TrackingEntry, status: str, *, source: str) -> None:
    before = tracking_snapshot(season)
    previous_status = season.status
    season.status = status
    apply_status_invariants(season, previous_status, get_user_preferences(season.user))
    season.save(update_fields=["status", "progress", "started_on", "finished_on", "updated_at"])
    record_change_events(season, before, source=source)
    fill_completed_episode_watches(season)


def complete_released_seasons(series: TrackingEntry) -> int:
    """The setting that completes every released regular season with the series; returns how many it changed."""
    latest = latest_season_entries(series.user, series.media)
    count = 0
    for group in released_season_groups(current_season_groups(series.media), timezone.localdate()):
        season_number = first_int(group.get("number"))
        season = latest.get(season_number)
        if season is None:
            create_season_entry(
                series, group, TrackingEntryCreateIn(status=TrackingEntry.Status.COMPLETED), source="parent_status_sync",
            )
        elif season.status != TrackingEntry.Status.COMPLETED:
            _set_season_status(season, TrackingEntry.Status.COMPLETED, source="parent_status_sync")
        else:
            continue
        count += 1
    return count


def create_first_season(series: TrackingEntry, payload: TrackingEntryCreateIn, groups: list[dict[str, Any]]) -> None:
    """Season 1 with the status and dates the series was added with; the score and notes stay on the series. The
    groups are the seasons the addition read; none when it could not, so a stale stored list starts no season."""
    group = next((group for group in groups if first_int(group.get("number")) == 1), None)
    if group is None:
        return
    create_season_entry(
        series,
        group,
        TrackingEntryCreateIn(
            status=payload.status,
            progress=payload.progress,
            started_on=payload.started_on,
            finished_on=payload.finished_on,
            started_on_unknown=payload.started_on_unknown,
            finished_on_unknown=payload.finished_on_unknown,
        ),
        source="initial_season_created",
    )
    refresh_series_progress(series, source="initial_season_created")


def progress_target(series: TrackingEntry, delta: int) -> TrackingEntry | None:
    """The season the quick progress control of a series that counts its seasons moves: the regular season being
    watched, else the first released one not started yet."""
    latest = {
        number: season
        for number, season in latest_season_entries(series.user, series.media).items()
        if number >= 1
    }
    open_seasons = [
        latest[number]
        for number in sorted(latest)
        if latest[number].status not in {TrackingEntry.Status.COMPLETED, TrackingEntry.Status.DROPPED}
        and (delta > 0 or latest[number].progress > 0)
    ]
    for status in (TrackingEntry.Status.IN_PROGRESS, TrackingEntry.Status.PAUSED, TrackingEntry.Status.PLANNED):
        season = next((season for season in open_seasons if season.status == status), None)
        if season is not None:
            return season
    if delta < 0:
        return None
    next_group = next(
        (
            group
            for group in sorted(
                released_season_groups(current_season_groups(series.media), timezone.localdate()),
                key=lambda group: first_int(group.get("number")) or 0,
            )
            if first_int(group.get("number")) not in latest
        ),
        None,
    )
    if next_group is None:
        return None
    # The caller's progress change moves the series.
    return create_season_entry(
        series,
        next_group,
        TrackingEntryCreateIn(status=TrackingEntry.Status.IN_PROGRESS),
        source="parent_progress_adjustment",
    )


def create_season_playthrough(source: TrackingEntry, payload: TrackingEntryCreateIn) -> TrackingEntry:
    """Watching a season again: its next playthrough under the series record."""
    series = _series_of(source)
    season = create_season_entry(
        series,
        {
            "number": source.season_number,
            "title": source.season_title,
            "poster_url": source.season_poster_url,
            "item_count": source.total,
        },
        payload,
        source="season_tracking_created",
    )
    follow_season(
        series, season, previous_status=None, viewed=season.status in STARTED_STATUSES, source="season_tracking_created",
    )
    return season


def create_season_tracking(user, entry_id: int, season_number: int, payload: TrackingEntryCreateIn) -> TrackingEntry:
    """A season record under this TV series record, or the season's next playthrough when it has one."""
    series = get_object_or_404(
        TrackingEntry.objects.select_related("media"),
        id=entry_id,
        user=user,
        kind=TrackingEntry.Kind.TV_SERIES,
    )
    if season_number < 0:
        raise HttpError(400, "Invalid season number")
    try:
        groups = load_tv_season_groups(series.media, suppress_errors=False, specials=True)
    except (ProviderSearchError, httpx.HTTPError, ValueError, TypeError) as exc:
        raise HttpError(502, "시즌 정보를 불러오지 못했습니다") from exc
    group = next((group for group in groups if first_int(group.get("number")) == season_number), None)
    if group is None:
        raise HttpError(404, "시즌을 찾지 못했습니다")
    with transaction.atomic():
        series = lock_tracking_entry(user, entry_id, kind=TrackingEntry.Kind.TV_SERIES)
        season = create_season_entry(series, group, payload, source="season_tracking_created")
        follow_season(
            series, season, previous_status=None, viewed=season.status in STARTED_STATUSES,
            source="season_tracking_created",
        )
    return season


def record_episode_watch(
    user,
    entry_id: int,
    season_number: int,
    *,
    episode_number: int,
    provider_episode_id: str,
    watched_at: datetime | None,
) -> TrackingEntry:
    """A watch of one episode under this TV series record; returns the season record it went to."""
    series = get_object_or_404(
        TrackingEntry.objects.select_related("media"),
        id=entry_id,
        user=user,
        kind=TrackingEntry.Kind.TV_SERIES,
    )
    if season_number < 0 or episode_number < 1:
        raise HttpError(400, "Invalid episode number")
    provider_episode_id = provider_episode_id.strip()
    if len(provider_episode_id) > 120:
        raise HttpError(400, "Episode provider ID is too long")
    load_tv_season_groups(series.media)
    with transaction.atomic():
        series = lock_tracking_entry(user, entry_id, kind=TrackingEntry.Kind.TV_SERIES)
        season = latest_season_entries(user, series.media).get(season_number)
        previous_status = season.status if season is not None else None
        if season is None:
            season = create_season_entry(
                series,
                _season_group(series.media, season_number),
                TrackingEntryCreateIn(status=TrackingEntry.Status.IN_PROGRESS),
                source="episode_watch",
            )
        watch = (
            EpisodeWatch.objects.select_for_update()
            .filter(entry=season, episode_number=episode_number, watched_at_unknown=True)
            .order_by("id")
            .first()
        )
        if watch is None:
            EpisodeWatch.objects.create(
                entry=season,
                episode_number=episode_number,
                provider_episode_id=provider_episode_id,
                watched_at=normalize_watched_at(watched_at),
                watched_at_unknown=False,
            )
        else:
            watch.provider_episode_id = provider_episode_id or watch.provider_episode_id
            watch.watched_at = normalize_watched_at(watched_at)
            watch.watched_at_unknown = False
            watch.save(update_fields=["provider_episode_id", "watched_at", "watched_at_unknown", "updated_at"])
        sync_entry_from_episode_watches(season, source="episode_watch", resume=True)
        follow_season(series, season, previous_status=previous_status, viewed=True, source="episode_watch")
    return season


@transaction.atomic
def delete_episode_watch(user, watch_id: int) -> TrackingEntry:
    """Remove one watch; returns the season record it was under. The series keeps its status."""
    watch = lock_episode_watch(user, watch_id)
    season = watch.entry
    watch.delete()
    sync_entry_from_episode_watches(season, source="episode_watch_delete", resume=False)
    refresh_series_progress(_series_of(season), source="episode_watch_delete")
    return season


def delete_season(season: TrackingEntry) -> list[int]:
    """One season playthrough and its watches; the other seasons and the series stay."""
    series = _series_of(season)
    deleted_ids = [season.id]
    season.delete()
    # It counted its seasons until now, the last one deleted included, so it counts what is left: none, nothing.
    refresh_series_progress(series, source="season_deleted", counted=True)
    return deleted_ids
