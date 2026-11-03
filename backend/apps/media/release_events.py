"""Which saved release events a screen, the calendar feed or a notification reads, and how each is named."""

from datetime import UTC, date, datetime, time, timedelta
from typing import Any
from zoneinfo import ZoneInfo

from django.db.models import Q

from .models import ReleaseEvent
from .release_dates import release_day
from .tv_tracking import season_label


def release_descriptor(event: ReleaseEvent, *, compact: bool = False) -> str:
    """The event's name next to its work's title, as the calendar screen writes it."""
    if event.kind != ReleaseEvent.Kind.EPISODE:
        return event.label or "공개"
    if event.episode_number is None:
        return event.label or "에피소드"
    if compact:
        episode = f"E{event.episode_number:02d}"
        if event.season_number is None:
            return f"EP {event.episode_number}"
        return f"스페셜 {episode}" if event.season_number == 0 else f"S{event.season_number:02d}{episode}"
    season = f"{season_label(event.season_number)} " if event.season_number is not None else ""
    return f"{season}에피소드 {event.episode_number}"


def deduplicate_release_events(events) -> list[ReleaseEvent]:
    """One row per episode, the most recently saved, sorted by air time and title."""
    selected: dict[tuple[Any, ...], ReleaseEvent] = {}
    for event in events:
        if event.kind == ReleaseEvent.Kind.EPISODE:
            key = (
                event.media_id,
                event.source,
                event.kind,
                event.season_number,
                event.episode_number,
            )
        else:
            key = ("event", event.id)
        previous = selected.get(key)
        if previous is None or (event.updated_at, event.id) > (previous.updated_at, previous.id):
            selected[key] = event

    return sorted(
        selected.values(),
        key=lambda event: (
            event.airs_at,
            event.media.title,
            event.season_number if event.season_number is not None else -1,
            event.episode_number if event.episode_number is not None else -1,
            event.id,
        ),
    )


def events_for_range(entries, start: date, end: date, zone: ZoneInfo) -> list[ReleaseEvent]:
    if not entries:
        return []
    # Candidates reach a couple of days past the range: a timed row may fall inside it in any IANA zone,
    # and a duplicate row of an episode that moved across the range's edge must meet its newer row in
    # deduplication before the range is applied, or the stale one would show.
    start_padding = min(2, (start - date.min).days)
    end_padding = min(2, (date.max - end).days)
    first_day = start - timedelta(days=start_padding)
    last_day = end + timedelta(days=end_padding)
    candidates = ReleaseEvent.objects.filter(
        Q(precision=ReleaseEvent.Precision.DATE, release_date__gte=first_day, release_date__lt=last_day)
        | Q(
            precision=ReleaseEvent.Precision.DATETIME,
            airs_at__gte=datetime.combine(first_day, time.min, UTC),
            airs_at__lt=datetime.combine(last_day, time.min, UTC),
        ),
        media_id__in=entries,
    ).select_related("media").defer("media__metadata")
    selected = deduplicate_release_events(candidates)
    return [event for event in selected if start <= (release_day(event) or event.airs_at.astimezone(zone).date()) < end]
