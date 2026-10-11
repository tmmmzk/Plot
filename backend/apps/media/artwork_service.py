"""Resolve user artwork and populate missing artwork colors."""

from typing import Any

from apps.media.image_sources import (
    ImageSourceError,
    custom_artwork_image_url,
    media_image_url,
    source_revision,
    unwrap_proxy_image_url,
)
from apps.media.image_storage import ensure_custom_artwork_point_color, ensure_media_point_color
from apps.media.details import backdrop_source
from apps.media.models import MediaItem, TrackingEntry, UserMediaArtwork

_ARTWORK_UNSET = object()


def user_artwork_map(user_id: int, media_ids) -> dict[int, UserMediaArtwork]:
    return {
        artwork.media_id: artwork
        for artwork in UserMediaArtwork.objects.filter(user_id=user_id, media_id__in=set(media_ids))
    }


def _entry_artwork(entry: TrackingEntry, artwork):
    if artwork is not _ARTWORK_UNSET:
        return artwork
    return UserMediaArtwork.objects.filter(user_id=entry.user_id, media_id=entry.media_id).first()


def stored_media_point_color(media: MediaItem, kind: str, source_url: str) -> str:
    """The work's stored color for an image, while it was taken from the image the work has now."""
    try:
        source = unwrap_proxy_image_url(source_url)
    except ImageSourceError:
        return ""
    revision_field = f"{kind}_point_color_revision"
    if getattr(media, revision_field) != source_revision(source):
        return ""
    return getattr(media, f"{kind}_point_color")


def _resolved_artwork(
    entry: TrackingEntry,
    source_metadata: dict[str, Any],
    artwork,
) -> tuple[str, str, str]:
    media = entry.media
    poster_url = media_image_url(media.id, "poster", media.poster_url)
    backdrop_source = str(source_metadata.get("backdrop_url") or "")
    backdrop_url = media_image_url(media.id, "backdrop", backdrop_source) if backdrop_source else ""
    poster_point_color = stored_media_point_color(media, "poster", media.poster_url)
    backdrop_point_color = stored_media_point_color(media, "backdrop", backdrop_source)
    custom_poster = False
    custom_backdrop = False
    if artwork is not None:
        if artwork.poster_revision:
            poster_url = custom_artwork_image_url(media.id, "poster", artwork.poster_revision)
            custom_poster = bool(poster_url)
        if artwork.backdrop_revision:
            backdrop_url = custom_artwork_image_url(media.id, "backdrop", artwork.backdrop_revision)
            custom_backdrop = bool(backdrop_url)
    if poster_url:
        if custom_poster:
            point_color = artwork.poster_point_color
        else:
            point_color = poster_point_color
    elif backdrop_url:
        if custom_backdrop:
            point_color = artwork.backdrop_point_color
        else:
            point_color = backdrop_point_color
    else:
        point_color = ""
    return poster_url, backdrop_url, point_color


def ensure_entry_artwork_point_color(entry: TrackingEntry, artwork=_ARTWORK_UNSET):
    artwork = _entry_artwork(entry, artwork)
    if artwork is not None and artwork.poster_revision:
        ensure_custom_artwork_point_color(artwork, "poster")
    elif entry.media.poster_url:
        ensure_media_point_color(entry.media, "poster", entry.media.poster_url)
    else:
        backdrop = backdrop_source(entry.media.primary_provider, entry.media.media_type, entry.media.metadata or {})
        if artwork is not None and artwork.backdrop_revision:
            ensure_custom_artwork_point_color(artwork, "backdrop")
        elif backdrop:
            ensure_media_point_color(entry.media, "backdrop", backdrop)
    return artwork
