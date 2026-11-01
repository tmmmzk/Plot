"""Build deterministic, read-only snapshots from the saved release schedule."""

from datetime import UTC, date, datetime, time, timedelta
from hashlib import sha256
from typing import Any
from urllib.parse import quote
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from django.db.models import Q
from icalendar import Calendar, Event

from .categories import effective_category
from .models import ReleaseEvent
from .release_dates import release_day
from .releases import latest_schedule_entries


def valid_zone(name: str) -> ZoneInfo:
    try:
        return ZoneInfo(name)
    except (ZoneInfoNotFoundError, ValueError, TypeError) as exc:
        raise ValueError("올바른 IANA 시간대를 지정해 주세요") from exc


def validate_range(start: date, end: date) -> None:
    if start >= end:
        raise ValueError("일정 종료일은 시작일보다 뒤여야 합니다")
    if end - start > timedelta(days=370):
        raise ValueError("일정은 최대 370일 범위로 조회할 수 있습니다")


def _event_uid(event: ReleaseEvent) -> str:
    if event.kind == ReleaseEvent.Kind.EPISODE:
        identity = f"{event.media_id}:{event.source}:episode:{event.season_number}:{event.episode_number}"
    else:
        identity = f"{event.media_id}:{event.source}:{event.source_event_id}"
    return f"{sha256(identity.encode('utf-8')).hexdigest()}@plot.calendar"


def _summary(event: ReleaseEvent) -> str:
    if event.kind == ReleaseEvent.Kind.EPISODE:
        season = f"S{event.season_number:02d}" if event.season_number is not None else ""
        return f"{event.media.title} · {season}E{event.episode_number:02d}"
    category = "개봉" if event.media.media_type == "movie" else "출시"
    return f"{event.media.title} · {category}"


def _description(event: ReleaseEvent) -> str:
    details = [event.label] if event.label else []
    details.append(f"제공자: {event.source}")
    return "\n".join(details)


def _deduplicate_release_events(events: list[ReleaseEvent]) -> list[ReleaseEvent]:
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
    selected = _deduplicate_release_events(list(candidates))
    return [event for event in selected if start <= (release_day(event) or event.airs_at.astimezone(zone).date()) < end]


def calendar_bytes(user, start: date, end: date, zone_name: str, request=None) -> bytes:
    validate_range(start, end)
    zone = valid_zone(zone_name)
    calendar = Calendar()
    calendar.add("prodid", "-//Plot//Release Calendar//KO")
    calendar.add("version", "2.0")
    calendar.add("calscale", "GREGORIAN")
    calendar.add("x-wr-calname", "Plot 작품 일정")
    entries = latest_schedule_entries(user)
    for item in events_for_range(entries, start, end, zone):
        event = Event()
        modified = max(item.updated_at, item.media.updated_at).astimezone(UTC)
        event.add("uid", _event_uid(item))
        event.add("dtstamp", modified)
        event.add("last-modified", modified)
        if (day := release_day(item)) is not None:
            event.add("dtstart", day)
            event.add("dtend", day + timedelta(days=1))
        else:
            event.add("dtstart", item.airs_at.astimezone(UTC))
        event.add("summary", _summary(item))
        event.add("description", _description(item))
        if request is not None:
            event.add("url", request.build_absolute_uri(
                f"/{effective_category(item.media, entries[item.media_id].library_category)}/{quote(item.media.slug, safe='')}"
            ))
        event.add("transp", "TRANSPARENT")
        calendar.add_component(event)
    return calendar.to_ical()
