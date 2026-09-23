"""Token-authenticated iCalendar subscription endpoint."""

from datetime import timedelta
from hashlib import sha256

from django.core.cache import cache
from django.core.exceptions import ImproperlyConfigured
from django.db import DatabaseError
from django.http import Http404, HttpResponse
from django.shortcuts import get_object_or_404
from django.utils import timezone
from django.views.decorators.http import require_http_methods

from .icalendar_service import calendar_bytes
from .models import CalendarSubscription


def _invalid_token_rate_limit(request):
    # Count invalid requests only, so shared calendar-provider IPs are not
    # penalized for the normal polling volume of valid subscriptions.
    address = request.META.get("REMOTE_ADDR", "unknown")
    minute = int(timezone.now().timestamp()) // 60
    key = f"calendar-invalid:{sha256(address.encode()).hexdigest()}:{minute}"
    try:
        if cache.add(key, 1, timeout=120):
            return False
        return cache.incr(key) > 60
    except Exception:
        return False


@require_http_methods(["GET", "HEAD"])
def calendar_feed(request, token):
    try:
        subscription = get_object_or_404(
            CalendarSubscription.objects.select_related("user"),
            token=token,
            user__is_active=True,
        )
    except Http404:
        if _invalid_token_rate_limit(request):
            response = HttpResponse(status=429)
            response["Cache-Control"] = "no-store"
            return response
        raise
    except DatabaseError:
        response = HttpResponse(status=503)
        response["Cache-Control"] = "no-store"
        return response
    today = timezone.localdate(timezone.now(), timezone.get_default_timezone())
    try:
        contents = calendar_bytes(
            subscription.user,
            today - timedelta(days=30),
            today + timedelta(days=335),
            timezone.get_default_timezone_name(),
            request=request,
        )
    except (DatabaseError, ImproperlyConfigured):
        response = HttpResponse(status=503)
        response["Cache-Control"] = "no-store"
        return response
    etag = f'"{sha256(contents).hexdigest()}"'
    matched = etag in [value.strip() for value in request.headers.get("If-None-Match", "").split(",")]
    response = HttpResponse(
        status=304 if matched else 200,
        content=b"" if matched or request.method == "HEAD" else contents,
        content_type="text/calendar; charset=utf-8",
    )
    response["ETag"] = etag
    response["Cache-Control"] = "private, no-cache"
    response["X-Content-Type-Options"] = "nosniff"
    response["X-Robots-Tag"] = "noindex, nofollow, noarchive"
    response["Referrer-Policy"] = "no-referrer"
    return response
