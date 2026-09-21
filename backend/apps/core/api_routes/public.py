import hashlib
import json
from typing import Any

from django.conf import settings
from django.contrib.auth import get_user_model
from django.http import JsonResponse
from django.middleware.csrf import get_token
from django.utils.cache import get_conditional_response

from apps.media.image_sources import ImageSourceError, auth_poster_image_url
from ..models import AuthPoster
from .router import router

User = get_user_model()


@router.get("/auth/csrf", auth=None, operation_id="apps_core_api_csrf")
def csrf(request):
    return {"csrfToken": get_token(request)}


@router.get("/auth/posters", auth=None, operation_id="apps_core_api_auth_posters")
def auth_posters(request):
    poster_urls: list[str] = []
    items: list[dict[str, Any]] = []
    for poster in AuthPoster.objects.only("poster_path", "tmdb_id", "media_type", "title", "year").order_by("position"):
        try:
            image_url = auth_poster_image_url(poster.poster_path)
        except ImageSourceError:
            continue
        poster_urls.append(image_url)
        items.append({
            "tmdb_id": poster.tmdb_id,
            "media_type": poster.media_type,
            "title": poster.title,
            "year": poster.year,
            "image_url": image_url,
        })
    registration_open = settings.PLOT_ALLOW_REGISTRATION or not User.objects.exists()
    payload = {"posters": poster_urls, "items": items, "registration_open": registration_open}
    etag_value = json.dumps(payload, sort_keys=True)
    etag = f'"{hashlib.sha256(etag_value.encode()).hexdigest()}"'
    response = JsonResponse(payload)
    response["Cache-Control"] = "public, max-age=60, stale-while-revalidate=300"
    response["ETag"] = etag
    response["X-Content-Type-Options"] = "nosniff"
    return get_conditional_response(request, etag=etag, response=response)
