from django.http import JsonResponse
from django.shortcuts import get_object_or_404
from django.views.decorators.http import require_GET

from apps.providers.normalization import clean_localized_title, normalize_metadata

from .image_sources import ImageCacheError, ImageSourceError
from .image_storage import _get_custom_artwork, _get_persistent_image
from .image_views import _not_found, _serve_image
from .models import MediaList, TrackingEntry, UserMediaArtwork


def shared_list(token):
    return get_object_or_404(MediaList.objects.select_related("user"), share_token=token, user__is_active=True)


def private_response(response):
    response["Cache-Control"] = "no-store"
    response["X-Robots-Tag"] = "noindex, nofollow, noarchive"
    response["Referrer-Policy"] = "no-referrer"
    return response


@require_GET
def shared_list_detail(request, token):
    media_list = shared_list(token)
    memberships = list(media_list.items.select_related("media").order_by("position", "id"))
    media_ids = [membership.media_id for membership in memberships]
    entry_by_media: dict[int, TrackingEntry] = {}
    for entry in TrackingEntry.objects.filter(
        user_id=media_list.user_id,
        media_id__in=media_ids,
        season_number__isnull=True,
    ).order_by("media_id", "-playthrough", "-id"):
        entry_by_media.setdefault(entry.media_id, entry)
    custom_poster_media_ids = set(
        UserMediaArtwork.objects.filter(
            user_id=media_list.user_id,
            media_id__in=entry_by_media,
            poster_revision__gt="",
        ).values_list("media_id", flat=True)
    )
    prefix = f"/images/shared-lists/{token}"
    items = []
    for membership in memberships:
        media = membership.media
        entry = entry_by_media.get(media.id)
        stored = media.metadata if isinstance(media.metadata, dict) else {}
        raw = stored.get("raw") if isinstance(stored.get("raw"), dict) else {}
        normalized = stored.get("normalized") if isinstance(stored.get("normalized"), dict) else {}
        metadata = normalize_metadata(media.primary_provider, media.media_type, raw, normalized)
        media_type = (
            (entry.library_category if entry else "")
            or metadata.get("library_category")
            or media.media_type
        )
        items.append(
            {
                "title": (
                    clean_localized_title(media.title, media.original_title)
                    if media.primary_provider == "tmdb"
                    else media.title
                ),
                "year": media.release_year,
                "media_type": media_type,
                "poster_url": (
                    f"{prefix}/{media.id}"
                    if media.poster_url or media.id in custom_poster_media_ids
                    else ""
                ),
            }
        )
    return private_response(
        JsonResponse(
            {
                "title": media_list.title,
                "description": media_list.description,
                "shared_by": media_list.user.get_full_name().strip() or media_list.user.username,
                "items": items,
            }
        )
    )


@require_GET
def shared_list_image(request, token, media_id):
    media_list = shared_list(token)
    try:
        membership = get_object_or_404(media_list.items.select_related("media"), media_id=media_id)
        artwork = UserMediaArtwork.objects.filter(
            user_id=media_list.user_id, media_id=media_id,
            media__tracking_entries__user_id=media_list.user_id,
        ).first()
        if artwork and artwork.poster_revision:
            image = _get_custom_artwork(media_list.user_id, media_id, "poster", artwork.poster_revision)
        else:
            image = _get_persistent_image(media_id, "poster", membership.media.poster_url)
        return private_response(_serve_image(request, image, permanent=False))
    except (ImageSourceError, ImageCacheError, OSError):
        return _not_found()
