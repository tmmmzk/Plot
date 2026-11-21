from datetime import date

from django.utils import timezone

from ninja.security import django_auth

import apps.media.releases as media_releases
from apps.core.api_errors import ApiError
from apps.media.api_schemas import ReleaseEventFeedOut, ReleaseScheduleRefreshOut
from apps.media.contract import catalog_auth
from apps.media.artwork_service import user_artwork_map
from apps.media.icalendar_service import valid_zone, validate_range
from apps.media.release_events import batch_episode_numbers, events_for_range, release_batches
from apps.media.release_dates import release_day
from apps.media.releases import ReleaseScheduleError, latest_schedule_entries, release_schedule_freshness
from apps.media.serializers import release_event_payload

from . import router


def release_event_feed(user, start: date, end: date, tz: str | None = None):
    try:
        validate_range(start, end)
        zone = valid_zone(tz or timezone.get_default_timezone_name())
    except ValueError as exc:
        raise ApiError(400, "invalid_request") from exc
    entries = latest_schedule_entries(user)
    stale, refreshed_at = release_schedule_freshness(entries)
    if not entries:
        return {"events": [], "stale": False, "refreshed_at": None, "eligible_media_count": 0}
    batches = release_batches(events_for_range(entries, start, end, zone))
    artworks = user_artwork_map(user.id, entries)
    return {
        # Episodes released together are one event, named by its first episode and listing them all.
        "events": [
            {
                **release_event_payload(batch[0], entries[batch[0].media_id], artworks.get(batch[0].media_id)),
                "episode_numbers": batch_episode_numbers(batch),
                "release_date": release_day(batch[0]),
            }
            for batch in batches
        ],
        "stale": stale,
        "refreshed_at": refreshed_at,
        "eligible_media_count": len(entries),
    }


def refresh_release_schedules_for_request(request):
    try:
        result = media_releases.refresh_release_events_for_user(request.user)
    except ReleaseScheduleError as exc:
        raise ApiError(502, "release_refresh_failed") from exc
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
