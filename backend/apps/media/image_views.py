from __future__ import annotations

import hashlib
import re
from typing import Any
from urllib.parse import quote

from django.conf import settings
from django.core import signing
from django.db.models import Q
from django.http import FileResponse, HttpRequest, HttpResponse
from django.views.decorators.http import require_GET

from apps.providers.normalization import normalize_metadata
from .image_sources import (
    CUSTOM_ARTWORK_KINDS, ImageCacheError, ImageFetchError, ImageSourceError, StoredImage,
    _image_signer, auth_poster_revision, source_revision, unwrap_proxy_image_url,
)
from .image_storage import (
    _get_auth_poster_image, _get_custom_artwork, _get_home_background,
    _get_list_cover, _get_persistent_image, _get_proxy_image, _image_root,
)
from .models import MediaItem, MediaList, TrackingEntry, UserMediaArtwork

def _unauthorized() -> HttpResponse:
    response = HttpResponse(status=401)
    response["Cache-Control"] = "no-store"
    return response


def _not_found() -> HttpResponse:
    response = HttpResponse(status=404)
    response["Cache-Control"] = "no-store"
    return response


def _unavailable() -> HttpResponse:
    response = HttpResponse(status=502)
    response["Cache-Control"] = "no-store"
    return response


def _serve_image(
    request: HttpRequest,
    image: StoredImage,
    *,
    permanent: bool,
    public: bool = False,
) -> HttpResponse:
    stat = image.path.stat()
    if request.META.get("HTTP_X_PLOT_IMAGE_ACCEL") == "1":
        try:
            relative_path = image.path.resolve().relative_to(_image_root().resolve())
        except ValueError as exc:
            raise ImageCacheError("Image path is outside the configured image root") from exc
        if stat.st_mode & 0o044 != 0o044:
            image.path.chmod(stat.st_mode | 0o044)
            stat = image.path.stat()
        response = HttpResponse(content_type=image.content_type)
        response["X-Accel-Redirect"] = f"/_protected_images/{quote(relative_path.as_posix(), safe='/')}"
    else:
        response = FileResponse(image.path.open("rb"), content_type=image.content_type)
    if public and permanent and image.matches_source:
        response["Cache-Control"] = "public, max-age=31536000, immutable"
    elif permanent and image.matches_source:
        response["Cache-Control"] = "private, max-age=31536000, immutable"
    elif image.stale:
        response["Cache-Control"] = "private, max-age=300"
    else:
        response["Cache-Control"] = f"private, max-age={settings.PLOT_IMAGE_BROWSER_CACHE_SECONDS}"
    response["Content-Length"] = str(stat.st_size)
    response["Cross-Origin-Resource-Policy"] = "same-origin"
    etag = hashlib.sha256(f"{image.path.name}:{stat.st_size}:{stat.st_mtime_ns}".encode()).hexdigest()
    response["ETag"] = f'"{etag}"'
    if not public:
        response["Vary"] = "Cookie"
    response["X-Content-Type-Options"] = "nosniff"
    return response


def _media_metadata(media: MediaItem) -> dict[str, Any]:
    metadata = media.metadata or {}
    raw = metadata.get("raw") if isinstance(metadata.get("raw"), dict) else {}
    normalized = metadata.get("normalized") if isinstance(metadata.get("normalized"), dict) else {}
    return normalize_metadata(media.primary_provider, media.media_type, raw, normalized, include_credits=False, include_publication=False)


@require_GET
def proxy_image(request: HttpRequest, token: str) -> HttpResponse:
    if not request.user.is_authenticated or not request.user.is_active:
        return _unauthorized()
    try:
        source = _image_signer().unsign_object(token)
        if not isinstance(source, str):
            return _not_found()
        image = _get_proxy_image(source)
    except (signing.BadSignature, ImageSourceError):
        return _not_found()
    except (ImageFetchError, ImageCacheError, OSError):
        return _unavailable()
    return _serve_image(request, image, permanent=False)


@require_GET
def auth_poster_image(request: HttpRequest, revision: str) -> HttpResponse:
    if not re.fullmatch(r"[0-9a-f]{20}", revision):
        return _not_found()

    from apps.core.models import AuthPoster

    selected = AuthPoster.objects.only("poster_path", "revision").filter(revision=revision).first()
    if selected is None:
        return _not_found()
    try:
        if auth_poster_revision(selected.poster_path) != revision:
            return _not_found()
        image = _get_auth_poster_image(selected.poster_path)
    except ImageSourceError:
        return _not_found()
    except (ImageFetchError, ImageCacheError, OSError):
        return _unavailable()
    return _serve_image(request, image, permanent=True, public=True)


@require_GET
def media_image(request: HttpRequest, media_id: int, kind: str, revision: str) -> HttpResponse:
    if not request.user.is_authenticated or not request.user.is_active:
        return _unauthorized()
    media = MediaItem.objects.filter(
        Q(tracking_entries__user=request.user) | Q(list_items__media_list__user=request.user),
        id=media_id,
    ).distinct().first()
    if media is None or kind not in {"poster", "backdrop"}:
        return _not_found()
    source = media.poster_url if kind == "poster" else str(_media_metadata(media).get("backdrop_url") or "")
    try:
        source = unwrap_proxy_image_url(source)
    except ImageSourceError:
        return _not_found()
    if not source or source_revision(source) != revision:
        return _not_found()
    try:
        image = _get_persistent_image(media.id, kind, source)
    except ImageSourceError:
        return _not_found()
    except (ImageFetchError, ImageCacheError, OSError):
        return _unavailable()
    return _serve_image(request, image, permanent=True)


@require_GET
def user_media_artwork_image(
    request: HttpRequest,
    media_id: int,
    kind: str,
    revision: str,
) -> HttpResponse:
    if not request.user.is_authenticated or not request.user.is_active:
        return _unauthorized()
    if kind not in CUSTOM_ARTWORK_KINDS or not re.fullmatch(r"[0-9a-f]{20}", revision):
        return _not_found()
    artwork = (
        UserMediaArtwork.objects.filter(
            user=request.user,
            media_id=media_id,
            media__tracking_entries__user=request.user,
        )
        .distinct()
        .first()
    )
    if artwork is None or getattr(artwork, f"{kind}_revision") != revision:
        return _not_found()
    try:
        image = _get_custom_artwork(request.user.id, media_id, kind, revision)
    except (ImageSourceError, ImageCacheError, OSError):
        return _not_found()
    return _serve_image(request, image, permanent=True)


@require_GET
def user_home_background_image(request: HttpRequest, revision: str) -> HttpResponse:
    if not request.user.is_authenticated or not request.user.is_active:
        return _unauthorized()
    if not re.fullmatch(r"[0-9a-f]{20}", revision):
        return _not_found()

    from apps.core.models import UserPreferences

    preferences = UserPreferences.objects.only("home_background_revision").filter(user=request.user).first()
    if preferences is None or preferences.home_background_revision != revision:
        return _not_found()
    try:
        image = _get_home_background(request.user.id, revision)
    except (ImageSourceError, ImageCacheError, OSError):
        return _not_found()
    return _serve_image(request, image, permanent=True)


@require_GET
def user_list_cover_image(request: HttpRequest, list_id: int, revision: str) -> HttpResponse:
    if not request.user.is_authenticated or not request.user.is_active:
        return _unauthorized()
    if not re.fullmatch(r"[0-9a-f]{20}", revision):
        return _not_found()
    media_list = MediaList.objects.filter(id=list_id, user=request.user).only("cover_revision").first()
    if media_list is None or media_list.cover_revision != revision:
        return _not_found()
    try:
        image = _get_list_cover(request.user.id, list_id, revision)
    except (ImageSourceError, ImageCacheError, OSError):
        return _not_found()
    return _serve_image(request, image, permanent=True)


@require_GET
def media_season_image(
    request: HttpRequest,
    media_id: int,
    season_number: int,
    revision: str,
) -> HttpResponse:
    if not request.user.is_authenticated or not request.user.is_active:
        return _unauthorized()
    entry = (
        TrackingEntry.objects.filter(
            user=request.user,
            media_id=media_id,
            season_number=season_number,
        )
        .exclude(season_poster_url="")
        .order_by("-updated_at", "-id")
        .first()
    )
    if entry is None:
        return _not_found()
    try:
        source = unwrap_proxy_image_url(entry.season_poster_url)
    except ImageSourceError:
        return _not_found()
    if not source or source_revision(source) != revision:
        return _not_found()
    try:
        image = _get_persistent_image(media_id, f"season-{season_number}", source)
    except ImageSourceError:
        return _not_found()
    except (ImageFetchError, ImageCacheError, OSError):
        return _unavailable()
    return _serve_image(request, image, permanent=True)
