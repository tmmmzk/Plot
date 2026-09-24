from apps.core.admin_api import router as admin_router
from apps.core.api_common import preferences_payload, user_payload
from apps.core.api import router as core_router
from apps.core.models import get_user_preferences
from apps.core.security_api import router as security_router
from apps.media.api import router as media_router
from apps.media.artwork_service import user_artwork_map
from apps.media.metadata import summary_metadata_from_media
from apps.media.models import TrackingEntry
from apps.media.serializers import library_summary_payload, next_release_payload_map
from apps.notifications.api import router as notifications_router
from apps.providers.api import router as providers_router
from django.db import DatabaseError, connection
from django.http import JsonResponse
from ninja import NinjaAPI
from ninja.security import django_auth

api = NinjaAPI(title="Plot API", version="0.1.0")

api.add_router("", core_router)
api.add_router("", security_router)
api.add_router("/admin", admin_router)
api.add_router("/providers", providers_router)
api.add_router("/media", media_router)
api.add_router("/notifications", notifications_router)


@api.get("/bootstrap", auth=django_auth)
def bootstrap(request):
    entries = list(
        TrackingEntry.objects.filter(user=request.user)
        .select_related("media")
        .defer("notes")
        .order_by("media__title", "playthrough", "id")
    )
    artworks = user_artwork_map(request.user.id, (entry.media_id for entry in entries))
    metadata_by_media = {}
    for entry in entries:
        if entry.media_id not in metadata_by_media:
            metadata_by_media[entry.media_id] = summary_metadata_from_media(entry.media)
    next_releases = next_release_payload_map(entries, metadata_by_media)
    library = []
    for entry in entries:
        source_metadata = metadata_by_media[entry.media_id]
        library.append(library_summary_payload(
            entry,
            source_metadata,
            artworks.get(entry.media_id),
            next_release=next_releases.get(entry.id),
        ))
    return {
        "user": user_payload(request.user),
        "preferences": preferences_payload(get_user_preferences(request.user)),
        "library": library,
    }


@api.get("/health", auth=None)
def health(request):
    try:
        with connection.cursor() as cursor:
            cursor.execute("SELECT 1")
    except DatabaseError:
        return JsonResponse({"status": "unavailable"}, status=503)
    return {"status": "ok"}
