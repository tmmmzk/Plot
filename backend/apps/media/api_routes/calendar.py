from datetime import date

from ninja.security import django_auth

from apps.media.api_schemas import ReleaseEventFeedOut, ReleaseScheduleRefreshOut

from . import router
from .release_schedules import release_event_feed, refresh_release_schedules_for_request


@router.get("/calendar", response=ReleaseEventFeedOut, auth=django_auth)
def release_calendar(request, start: date, end: date):
    return release_event_feed(request.user, start, end)


@router.post("/calendar/refresh", response=ReleaseScheduleRefreshOut, auth=django_auth)
def refresh_release_calendar(request):
    return refresh_release_schedules_for_request(request)
