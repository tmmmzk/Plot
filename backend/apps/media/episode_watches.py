"""TV season records' episode watches and the progress they make.

Only TV season records have watches. A record's progress follows its watches here; the series record above it
is kept by the caller, which knows the series.
"""
from datetime import datetime
from decimal import Decimal

from django.db.models import Max
from django.utils import timezone

from apps.core.models import get_user_preferences

from .models import EpisodeWatch, MediaItem, TrackingEntry
from .tracking_events import record_change_events, tracking_snapshot
from .tracking_state import normalize_progress, validate_watched_at
from .tv_tracking import episode_progress_status

MAX_SEASON_EPISODES = 1000


def fill_completed_episode_watches(entry: TrackingEntry) -> int:
    if (
        entry.season_number is None
        or entry.status != TrackingEntry.Status.COMPLETED
        or entry.total is None
        or entry.total < 1
        or entry.total > MAX_SEASON_EPISODES
    ):
        return 0
    existing_numbers = set(entry.episode_watches.values_list("episode_number", flat=True))
    missing = [
        EpisodeWatch(
            entry=entry,
            episode_number=episode_number,
            watched_at=None,
            watched_at_unknown=True,
        )
        for episode_number in range(1, entry.total + 1)
        if episode_number not in existing_numbers
    ]
    if missing:
        EpisodeWatch.objects.bulk_create(missing, batch_size=250)
    return len(missing)


def fill_progress_episode_watches(entry: TrackingEntry) -> int:
    if (
        entry.media.media_type != MediaItem.MediaType.TV
        or entry.season_number is None
        or entry.status == TrackingEntry.Status.COMPLETED
        or entry.progress < 1
    ):
        return 0
    progress = min(int(entry.progress), MAX_SEASON_EPISODES)
    existing_numbers = set(entry.episode_watches.values_list("episode_number", flat=True))
    missing = [
        EpisodeWatch(
            entry=entry,
            episode_number=episode_number,
            watched_at=None,
            watched_at_unknown=True,
        )
        for episode_number in range(1, progress + 1)
        if episode_number not in existing_numbers
    ]
    if missing:
        EpisodeWatch.objects.bulk_create(missing, batch_size=250)
    return len(missing)


def reconcile_episode_watches_with_progress(
    entry: TrackingEntry,
    previous_progress: Decimal,
    next_progress: Decimal,
) -> None:
    if entry.media.media_type != MediaItem.MediaType.TV or entry.season_number is None:
        return
    previous_episode = max(int(previous_progress), 0)
    next_episode = max(int(next_progress), 0)
    if next_episode > previous_episode:
        watched_at = timezone.now()
        existing_numbers = set(
            entry.episode_watches.filter(
                episode_number__gt=previous_episode,
                episode_number__lte=next_episode,
            ).values_list("episode_number", flat=True)
        )
        unknown_by_number = {
            watch.episode_number: watch
            for watch in entry.episode_watches.select_for_update().filter(
                episode_number__gt=previous_episode,
                episode_number__lte=next_episode,
                watched_at_unknown=True,
            ).order_by("episode_number", "id")
        }
        to_create = []
        for episode_number in range(previous_episode + 1, next_episode + 1):
            unknown = unknown_by_number.get(episode_number)
            if unknown is not None:
                unknown.watched_at = watched_at
                unknown.watched_at_unknown = False
                unknown.save(update_fields=["watched_at", "watched_at_unknown", "updated_at"])
            elif episode_number not in existing_numbers:
                to_create.append(
                    EpisodeWatch(
                        entry=entry,
                        episode_number=episode_number,
                        watched_at=watched_at,
                        watched_at_unknown=False,
                    )
                )
        if to_create:
            EpisodeWatch.objects.bulk_create(to_create, batch_size=250)
    elif next_episode < previous_episode:
        entry.episode_watches.filter(episode_number__gt=next_episode).delete()


def normalize_watched_at(value: datetime | None) -> datetime:
    watched_at = value or timezone.now()
    if timezone.is_naive(watched_at):
        watched_at = timezone.make_aware(watched_at, timezone.get_current_timezone())
    validate_watched_at(watched_at)
    return watched_at


def sync_entry_from_episode_watches(entry: TrackingEntry, *, source: str, resume: bool) -> None:
    """The season record's progress, status and empty dates as its watches give them. The caller then brings the
    series record up to date."""
    before = tracking_snapshot(entry)
    progress = entry.episode_watches.aggregate(value=Max("episode_number"))["value"] or 0
    entry.progress = normalize_progress(progress, entry.total)
    entry.status = episode_progress_status(entry.status, progress, entry.total, resume=resume)

    preferences = get_user_preferences(entry.user)
    dated_watches = entry.episode_watches.filter(watched_at__isnull=False)
    # A date read from the watches fills an empty one only while it keeps the dates in order; a date the user
    # gave stays, and a watch dated across it is still saved.
    watched_at = dated_watches.order_by("watched_at").values_list("watched_at", flat=True).first()
    started_on = watched_at and timezone.localtime(watched_at).date()
    if (
        started_on
        and preferences.set_started_on_progress
        and entry.started_on is None
        and not entry.started_on_unknown
        and (entry.finished_on is None or started_on <= entry.finished_on)
    ):
        entry.started_on = started_on
    latest_watched_at = dated_watches.order_by("-watched_at").values_list("watched_at", flat=True).first()
    finished_on = latest_watched_at and timezone.localtime(latest_watched_at).date()
    if (
        entry.status == TrackingEntry.Status.COMPLETED
        and finished_on
        and preferences.set_finished_on_complete
        and entry.finished_on is None
        and not entry.finished_on_unknown
        and (entry.started_on is None or entry.started_on <= finished_on)
    ):
        entry.finished_on = finished_on
    entry.save()
    record_change_events(entry, before, source=source)
    fill_completed_episode_watches(entry)
