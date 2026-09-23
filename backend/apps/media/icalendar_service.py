"""Build deterministic, read-only snapshots from the saved release schedule."""

from datetime import UTC, date, datetime, time, timedelta
from hashlib import sha256
from urllib.parse import quote, urlsplit
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from django.conf import settings
from django.core.exceptions import ImproperlyConfigured
from django.utils import timezone
from icalendar import Calendar, Event

from .models import ReleaseEvent
from .releases import latest_schedule_entries
from .serializers import _deduplicate_release_events


def public_base_url() -> str:
    value = settings.PLOT_PUBLIC_BASE_URL
    parsed = urlsplit(value)
    local = parsed.hostname in {"localhost", "127.0.0.1", "[::1]", "::1"}
    if (
        not parsed.netloc
        or parsed.scheme not in {"https", "http"}
        or (parsed.scheme == "http" and not (settings.DEBUG and local))
        or parsed.username or parsed.password or parsed.path not in {"", "/"}
        or parsed.query or parsed.fragment
    ):
        raise ImproperlyConfigured("PLOT_PUBLIC_BASE_URL에 공개 HTTPS 주소를 설정해 주세요 (로컬 개발에서는 HTTP 허용)")
    return value.rstrip("/")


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


def release_date(event: ReleaseEvent) -> date:
    # Date-only providers save 09:00 in the server's configured timezone.
    return timezone.localtime(event.airs_at, timezone.get_default_timezone()).date()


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


def events_for_range(entries, start: date, end: date, zone: ZoneInfo) -> list[ReleaseEvent]:
    if not entries:
        return []
    # The wider candidate window covers date-only rows stored in the default zone
    # and exact-time rows viewed in an IANA zone on either side of the date line.
    start_padding = min(2, (start - date.min).days)
    end_padding = min(2, (date.max - end).days)
    start_utc = datetime.combine(start - timedelta(days=start_padding), time.min, UTC)
    end_utc = datetime.combine(end + timedelta(days=end_padding), time.min, UTC)
    candidates = ReleaseEvent.objects.filter(
        media_id__in=entries,
        airs_at__gte=start_utc,
        airs_at__lt=end_utc,
    ).select_related("media")
    selected = _deduplicate_release_events(list(candidates))
    return [
        event for event in selected
        if start <= (
            release_date(event) if event.precision == ReleaseEvent.Precision.DATE
            else event.airs_at.astimezone(zone).date()
        ) < end
    ]


def calendar_bytes(user, start: date, end: date, zone_name: str) -> bytes:
    validate_range(start, end)
    zone = valid_zone(zone_name)
    base = public_base_url()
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
        if item.precision == ReleaseEvent.Precision.DATE:
            day = release_date(item)
            event.add("dtstart", day)
            event.add("dtend", day + timedelta(days=1))
        else:
            event.add("dtstart", item.airs_at.astimezone(UTC))
        event.add("summary", _summary(item))
        event.add("description", _description(item))
        event.add("url", f"{base}/{item.media.media_type}/{quote(item.media.slug, safe='')}")
        event.add("transp", "TRANSPARENT")
        calendar.add_component(event)
    return calendar.to_ical()
