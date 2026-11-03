from datetime import date

from django.utils import timezone

from ninja.errors import HttpError
from ninja.security import django_auth

import apps.media.releases as media_releases
from apps.media.api_schemas import ReleaseEventFeedOut, ReleaseScheduleRefreshOut
from apps.media.contract import catalog_auth
from apps.media.artwork_service import user_artwork_map
from apps.media.icalendar_service import valid_zone, validate_range
from apps.media.release_events import events_for_range
from apps.media.release_dates import release_day
from apps.media.releases import ReleaseScheduleError, latest_schedule_entries, release_schedule_freshness
from apps.media.serializers import release_event_payload

from . import router


def release_event_feed(user, start: date, end: date, tz: str | None = None):
    try:
        validate_range(start, end)
        zone = valid_zone(tz or timezone.get_default_timezone_name())
    except ValueError as exc:
        raise HttpError(400, str(exc)) from exc
    entries = latest_schedule_entries(user)
    stale, refreshed_at = release_schedule_freshness(entries)
    if not entries:
        return {"events": [], "stale": False, "refreshed_at": None, "eligible_media_count": 0}
    events = events_for_range(entries, start, end, zone)
    artworks = user_artwork_map(user.id, entries)
    return {
        "events": [
            {
                **release_event_payload(event, entries[event.media_id], artworks.get(event.media_id)),
                "release_date": release_day(event),
            }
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


@router.get("/release-events", response=ReleaseEventFeedOut, auth=catalog_auth)
def release_events(request, start: date, end: date, tz: str | None = None):
    return release_event_feed(request.user, start, end, tz)


@router.post("/release-schedules/refresh", response=ReleaseScheduleRefreshOut, auth=django_auth)
def refresh_release_schedules(request):
    return refresh_release_schedules_for_request(request)
