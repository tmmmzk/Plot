"""Build deterministic, read-only snapshots from the saved release schedule."""

from datetime import UTC, date, timedelta
from hashlib import sha256
from urllib.parse import quote
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from icalendar import Calendar, Event

from apps.core.messages import message, user_language

from .categories import effective_category
from .models import ReleaseEvent
from .release_dates import release_day
from .release_events import events_for_range, release_batches, release_descriptor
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


def _summary(batch: list[ReleaseEvent], language: str) -> str:
    return f"{batch[0].media.title} - {release_descriptor(batch, language=language, compact=True)}"


def _description(batch: list[ReleaseEvent], language: str) -> str:
    # A release's label is already its summary; an episode's is the episode's own title, one line per episode.
    details = [event.label for event in batch if event.label and event.kind == ReleaseEvent.Kind.EPISODE]
    details.append(message(language, "calendar.provider", source=batch[0].source))
    return "\n".join(details)


def calendar_bytes(user, start: date, end: date, zone_name: str, request=None) -> bytes:
    validate_range(start, end)
    zone = valid_zone(zone_name)
    language = user_language(user)
    calendar = Calendar()
    calendar.add("prodid", "-//Plot//Release Calendar//KO")
    calendar.add("version", "2.0")
    calendar.add("calscale", "GREGORIAN")
    calendar.add("x-wr-calname", message(language, "calendar.name"))
    entries = latest_schedule_entries(user)
    # Episodes released together are one calendar event, known by the first of them.
    for batch in release_batches(events_for_range(entries, start, end, zone)):
        item = batch[0]
        event = Event()
        modified = max(*(member.updated_at for member in batch), item.media.updated_at).astimezone(UTC)
        event.add("uid", _event_uid(item))
        event.add("dtstamp", modified)
        event.add("last-modified", modified)
        if (day := release_day(item)) is not None:
            event.add("dtstart", day)
            event.add("dtend", day + timedelta(days=1))
        else:
            event.add("dtstart", item.airs_at.astimezone(UTC))
        event.add("summary", _summary(batch, language))
        event.add("description", _description(batch, language))
        if request is not None:
            event.add("url", request.build_absolute_uri(
                f"/{effective_category(item.media, entries[item.media_id].library_category)}/{quote(item.media.slug, safe='')}"
            ))
        event.add("transp", "TRANSPARENT")
        calendar.add_component(event)
    return calendar.to_ical()
