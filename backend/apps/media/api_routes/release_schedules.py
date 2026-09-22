from datetime import date, datetime, time, timedelta

from django.utils import timezone

from ninja.errors import HttpError
from ninja.security import django_auth

import apps.media.releases as media_releases
from apps.media.api_schemas import ReleaseCalendarOut, ReleaseCalendarRefreshOut
from apps.media.artwork_service import user_artwork_map
from apps.media.models import ReleaseEvent
from apps.media.releases import ReleaseScheduleError, latest_calendar_entries, release_schedule_freshness
from apps.media.serializers import _deduplicate_release_calendar_events, release_calendar_event_payload

from . import router


def release_event_feed(user, start: date, end: date):
    if start >= end:
        raise HttpError(400, "일정 종료일은 시작일보다 뒤여야 합니다")
    if end - start > timedelta(days=370):
        raise HttpError(400, "일정은 최대 370일 범위로 조회할 수 있습니다")
    entries = latest_calendar_entries(user)
    stale, refreshed_at = release_schedule_freshness(entries)
    if not entries:
        return {"events": [], "stale": False, "refreshed_at": None, "eligible_media_count": 0}
    start_at = timezone.make_aware(datetime.combine(start, time.min))
    end_at = timezone.make_aware(datetime.combine(end, time.min))
    events = _deduplicate_release_calendar_events(list(
        ReleaseEvent.objects.filter(
            media_id__in=entries,
            airs_at__gte=start_at,
            airs_at__lt=end_at,
        ).select_related("media")
    ))
    artworks = user_artwork_map(user.id, entries)
    return {
        "events": [
            release_calendar_event_payload(event, entries[event.media_id], artworks.get(event.media_id))
            for event in events
        ],
        "stale": stale,
        "refreshed_at": refreshed_at,
        "eligible_media_count": len(entries),
    }


def refresh_release_schedules_for_request(request):
    try:
        result = media_releases.refresh_release_events_for_user(request.user)
    except ReleaseScheduleError as exc:
        raise HttpError(502, str(exc)) from exc
    return {
        "media_count": result.media_count,
        "event_count": result.event_count,
        "removed_event_count": result.removed_event_count,
        "refreshed_at": result.refreshed_at,
    }


@router.get("/release-events", response=ReleaseCalendarOut, auth=django_auth)
def release_events(request, start: date, end: date):
    return release_event_feed(request.user, start, end)


@router.post("/release-schedules/refresh", response=ReleaseCalendarRefreshOut, auth=django_auth)
def refresh_release_schedules(request):
    return refresh_release_schedules_for_request(request)
