import uuid
from datetime import date

from django.db import transaction
from django.http import HttpResponse, JsonResponse

from ninja.security import django_auth

from apps.core.api_errors import ApiError
from apps.media.icalendar_service import calendar_bytes
from apps.media.models import CalendarSubscription

from . import router


def _subscription_payload(request, subscription):
    return {
        "url": request.build_absolute_uri(f"/api/calendar/feeds/{subscription.token}.ics") if subscription else None,
    }


def _private_json(payload):
    response = JsonResponse(payload)
    response["Cache-Control"] = "no-store"
    return response


@router.get("/calendar/subscription", auth=django_auth)
def calendar_subscription(request):
    subscription = CalendarSubscription.objects.filter(user=request.user).first()
    return _private_json(_subscription_payload(request, subscription))


@router.post("/calendar/subscription", auth=django_auth)
def create_calendar_subscription(request):
    subscription, _created = CalendarSubscription.objects.get_or_create(user=request.user)
    return _private_json(_subscription_payload(request, subscription))


@router.post("/calendar/subscription/rotate", auth=django_auth)
def rotate_calendar_subscription(request):
    with transaction.atomic():
        subscription = CalendarSubscription.objects.select_for_update().filter(user=request.user).first()
        if subscription is None:
            raise ApiError(404, "calendar_subscription_missing")
        subscription.token = uuid.uuid4()
        subscription.save(update_fields=["token"])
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
        raise ApiError(400, "invalid_request") from exc
    response = HttpResponse(contents, content_type="text/calendar; charset=utf-8")
    response["Content-Disposition"] = f'attachment; filename="plot-{start:%Y-%m}.ics"'
    response["Cache-Control"] = "no-store"
    response["X-Content-Type-Options"] = "nosniff"
    return response
