import uuid
from datetime import date

from django.contrib.auth import get_user_model
from django.core.exceptions import ImproperlyConfigured
from django.db import transaction
from django.http import HttpResponse, JsonResponse
from django.utils import timezone
from ninja.errors import HttpError

from ninja.security import django_auth

from apps.media.api_schemas import ReleaseEventFeedOut, ReleaseScheduleRefreshOut
from apps.media.icalendar_service import calendar_bytes, public_base_url
from apps.media.models import CalendarSubscription

from . import router
from .release_schedules import release_event_feed, refresh_release_schedules_for_request


@router.get("/calendar", response=ReleaseEventFeedOut, auth=django_auth)
def release_calendar(request, start: date, end: date, tz: str | None = None):
    return release_event_feed(request.user, start, end, tz)


@router.post("/calendar/refresh", response=ReleaseScheduleRefreshOut, auth=django_auth)
def refresh_release_calendar(request):
    return refresh_release_schedules_for_request(request)


def _subscription_payload(request, subscription):
    return {
        "enabled": subscription is not None,
        "url": f"{public_base_url(request)}/api/calendar/feeds/{subscription.token}.ics" if subscription else None,
        "created_at": subscription.created_at.isoformat() if subscription else None,
        "rotated_at": subscription.rotated_at.isoformat() if subscription and subscription.rotated_at else None,
    }


def _private_json(payload):
    response = JsonResponse(payload)
    response["Cache-Control"] = "no-store"
    return response


@router.get("/calendar/subscription", auth=django_auth)
def calendar_subscription(request):
    subscription = CalendarSubscription.objects.filter(user=request.user).first()
    try:
        return _private_json(_subscription_payload(request, subscription))
    except ImproperlyConfigured as exc:
        raise HttpError(503, str(exc)) from exc


@router.post("/calendar/subscription", auth=django_auth)
def create_calendar_subscription(request):
    try:
        public_base_url(request)
    except ImproperlyConfigured as exc:
        raise HttpError(503, str(exc)) from exc
    with transaction.atomic():
        get_user_model().objects.select_for_update().get(pk=request.user.pk)
        subscription, _created = CalendarSubscription.objects.get_or_create(user=request.user)
    return _private_json(_subscription_payload(request, subscription))


@router.post("/calendar/subscription/rotate", auth=django_auth)
def rotate_calendar_subscription(request):
    try:
        public_base_url(request)
    except ImproperlyConfigured as exc:
        raise HttpError(503, str(exc)) from exc
    with transaction.atomic():
        subscription = CalendarSubscription.objects.select_for_update().filter(user=request.user).first()
        if subscription is None:
            raise HttpError(404, "구독 주소가 없습니다")
        subscription.token = uuid.uuid4()
        subscription.rotated_at = timezone.now()
        subscription.save(update_fields=["token", "rotated_at"])
    return _private_json(_subscription_payload(request, subscription))


@router.delete("/calendar/subscription", auth=django_auth)
def delete_calendar_subscription(request):
    CalendarSubscription.objects.filter(user=request.user).delete()
    response = HttpResponse(status=204)
    response["Cache-Control"] = "no-store"
    return response


@router.get("/calendar/export.ics", auth=django_auth)
def export_release_calendar(request, start: date, end: date, tz: str):
    try:
        contents = calendar_bytes(request.user, start, end, tz, request=request)
    except ValueError as exc:
        raise HttpError(400, str(exc)) from exc
    except ImproperlyConfigured as exc:
        raise HttpError(503, str(exc)) from exc
    response = HttpResponse(contents, content_type="text/calendar; charset=utf-8")
    response["Content-Disposition"] = f'attachment; filename="plot-{start:%Y-%m}.ics"'
    response["Cache-Control"] = "no-store"
    response["X-Content-Type-Options"] = "nosniff"
    return response
