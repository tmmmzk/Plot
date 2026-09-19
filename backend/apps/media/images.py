from __future__ import annotations

import atexit
import colorsys
import fcntl
import hashlib
import io
import ipaddress
import logging
import math
import os
import re
import shutil
import tempfile
import threading
import time
import warnings
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Iterator
from urllib.parse import quote, urlsplit, urlunsplit

import httpx
from PIL import Image, ImageOps, UnidentifiedImageError
from django.conf import settings
from django.core import signing
from django.core.cache import cache
from django.db.models import Q
from django.http import FileResponse, HttpRequest, HttpResponse
from django.views.decorators.http import require_GET

from apps.providers.normalization import normalize_metadata

from .models import MediaItem, MediaList, TrackingEntry, UserMediaArtwork
from .home_luminance import dither_luminance as dither_home_background

logger = logging.getLogger(__name__)

IMAGE_SIGNING_SALT = "plot.media.image-proxy.v1"
POINT_COLOR_CACHE_PREFIX = "media-point-color:v1"
POINT_COLOR_FAILURE_CACHE_SECONDS = 300
IMAGE_PROXY_PREFIX = "/images/proxy/"
AUTH_POSTER_PREFIX = "/images/auth-posters/"
HOME_BACKGROUND_PREFIX = "/images/home-background/"
LIST_COVER_PREFIX = "/images/lists/"
TMDB_AUTH_POSTER_BASE_URL = "https://image.tmdb.org/t/p/w500"
TMDB_POSTER_PATH_PATTERN = re.compile(r"^/[A-Za-z0-9._-]+\.(?:jpe?g|png|webp)$", re.IGNORECASE)
IMAGE_URL_FIELDS = {
    "backdrop_url",
    "image_url",
    "poster_url",
    "season_poster_url",
    "voice_actor_image_url",
}
CONTENT_TYPES = {
    "image/jpeg": (".jpg", {"JPEG"}),
    "image/png": (".png", {"PNG"}),
    "image/webp": (".webp", {"WEBP"}),
    "image/gif": (".gif", {"GIF"}),
    "image/avif": (".avif", {"AVIF"}),
}
EXTENSION_CONTENT_TYPES = {extension: content_type for content_type, (extension, _) in CONTENT_TYPES.items()}
VALID_EXTENSIONS = tuple(EXTENSION_CONTENT_TYPES)
CUSTOM_ARTWORK_KINDS = {"poster", "backdrop"}
CUSTOM_ARTWORK_SIZES = {
    "poster": (1600, 2400),
    "backdrop": (2500, 1000),
}
CUSTOM_ARTWORK_FORMATS = {"JPEG", "PNG", "WEBP"}
HOME_BACKGROUND_SIZE = (1600, 800)
UPSTREAM_HEADERS = {
    "Accept": "image/avif,image/webp,image/png,image/jpeg,image/gif;q=0.8",
    "User-Agent": "Plot-Image-Proxy/1.0",
}
_upstream_client: httpx.Client | None = None
_upstream_client_lock = threading.Lock()


class ImageSourceError(ValueError):
    pass


class ImageFetchError(RuntimeError):
    pass


class ImageCacheError(RuntimeError):
    pass


@dataclass(frozen=True)
class DownloadedImage:
    content: bytes
    content_type: str
    extension: str
    point_color: str = ""


@dataclass(frozen=True)
class StoredImage:
    path: Path
    content_type: str
    matches_source: bool = True
    stale: bool = False


def _image_root() -> Path:
    return Path(settings.PLOT_IMAGE_ROOT)


def _source_digest(source_url: str) -> str:
    return hashlib.sha256(source_url.encode("utf-8")).hexdigest()


def source_revision(source_url: str) -> str:
    return _source_digest(source_url)[:20] if source_url else ""


def _image_signer() -> signing.Signer:
    return signing.Signer(salt=IMAGE_SIGNING_SALT)


def public_image_url(source_url: Any) -> str:
    source = str(source_url or "").strip()
    if not source:
        return ""
    if (source.startswith("/") and not source.startswith("//")) or source.startswith("data:image/"):
        return source
    try:
        source = normalize_remote_image_url(source)
    except ImageSourceError:
        return ""
    token = _image_signer().sign_object(source, compress=True)
    return f"{IMAGE_PROXY_PREFIX}{token}"


def public_image_payload(value: Any) -> Any:
    if isinstance(value, list):
        return [public_image_payload(item) for item in value]
    if not isinstance(value, dict):
        return value
    result: dict[str, Any] = {}
    for key, item in value.items():
        if key in IMAGE_URL_FIELDS and isinstance(item, str):
            result[key] = public_image_url(item)
        else:
            result[key] = public_image_payload(item)
    return result


def _image_url_path(value: str) -> str:
    try:
        return urlsplit(str(value or "").strip()).path
    except ValueError as exc:
        raise ImageSourceError("Invalid image URL") from exc


def is_proxy_image_url(value: str) -> bool:
    return _image_url_path(value).startswith(IMAGE_PROXY_PREFIX)


def unwrap_proxy_image_url(value: str) -> str:
    source = str(value or "").strip()
    path = _image_url_path(source)
    if not path.startswith(IMAGE_PROXY_PREFIX):
        return source
    token = path.removeprefix(IMAGE_PROXY_PREFIX)
    try:
        decoded = _image_signer().unsign_object(token)
    except signing.BadSignature:
        return ""
    return decoded.strip() if isinstance(decoded, str) else ""


def media_image_url(media_id: int, kind: str, source_url: str) -> str:
    try:
        source = unwrap_proxy_image_url(source_url)
    except ImageSourceError:
        return ""
    revision = source_revision(source)
    if not revision or kind not in {"poster", "backdrop"}:
        return ""
    return f"/images/media/{media_id}/{kind}/{revision}"


def custom_artwork_image_url(media_id: int, kind: str, revision: str) -> str:
    if kind not in CUSTOM_ARTWORK_KINDS or not re.fullmatch(r"[0-9a-f]{20}", revision):
        return ""
    return f"/images/media/{media_id}/custom/{kind}/{revision}"


def home_background_image_url(revision: str) -> str:
    if not re.fullmatch(r"[0-9a-f]{20}", revision):
        return ""
    return f"{HOME_BACKGROUND_PREFIX}{revision}"


def list_cover_image_url(list_id: int, revision: str) -> str:
    if not re.fullmatch(r"[0-9a-f]{20}", revision):
        return ""
    return f"{LIST_COVER_PREFIX}{list_id}/cover/{revision}"


def season_image_url(media_id: int, season_number: int | None, source_url: str) -> str:
    try:
        source = unwrap_proxy_image_url(source_url)
    except ImageSourceError:
        return ""
    revision = source_revision(source)
    if season_number is None or not revision:
        return ""
    return f"/images/media/{media_id}/season/{season_number}/{revision}"


def auth_poster_source_url(poster_path: str) -> str:
    normalized = str(poster_path or "").strip()
    if not TMDB_POSTER_PATH_PATTERN.fullmatch(normalized):
        raise ImageSourceError("Invalid TMDB poster path")
    return f"{TMDB_AUTH_POSTER_BASE_URL}{normalized}"


def auth_poster_image_url(poster_path: str) -> str:
    return f"{AUTH_POSTER_PREFIX}{auth_poster_revision(poster_path)}"


def auth_poster_revision(poster_path: str) -> str:
    return source_revision(auth_poster_source_url(poster_path))


def normalize_remote_image_url(source_url: str) -> str:
    source = unwrap_proxy_image_url(source_url)
    try:
        parsed = urlsplit(source)
        port = parsed.port
    except ValueError as exc:
        raise ImageSourceError("Invalid image URL") from exc
    hostname = (parsed.hostname or "").rstrip(".").lower()
    if (
        parsed.scheme != "https"
        or not hostname
        or parsed.username is not None
        or parsed.password is not None
        or parsed.fragment
        or port not in (None, 443)
    ):
        raise ImageSourceError("Only standard HTTPS image URLs are allowed")
    if hostname == "localhost" or hostname.endswith((".localhost", ".local")):
        raise ImageSourceError("Local image hosts are not allowed")
    try:
        ipaddress.ip_address(hostname)
    except ValueError:
        pass
    else:
        raise ImageSourceError("IP image hosts are not allowed")

    exact_hosts: set[str] = set()
    wildcard_hosts: set[str] = set()
    for value in settings.PLOT_IMAGE_ALLOWED_HOSTS:
        allowed = str(value).strip().lower().rstrip(".")
        if not allowed:
            continue
        if allowed.startswith("*."):
            wildcard_hosts.add(allowed.removeprefix("*."))
        else:
            exact_hosts.add(allowed)
    if hostname not in exact_hosts and not any(hostname.endswith(f".{allowed}") for allowed in wildcard_hosts):
        raise ImageSourceError("Image host is not allowed")

    return urlunsplit(("https", hostname, parsed.path or "/", parsed.query, ""))


def _normalize_content_type(value: str) -> str:
    content_type = value.split(";", 1)[0].strip().lower()
    return "image/jpeg" if content_type == "image/jpg" else content_type


def _validate_downloaded_image(content: bytes, content_type: str) -> tuple[str, str]:
    normalized_type = _normalize_content_type(content_type)
    definition = CONTENT_TYPES.get(normalized_type)
    if definition is None:
        raise ImageFetchError("Unsupported image content type")
    extension, expected_formats = definition
    if normalized_type == "image/avif":
        if len(content) < 16 or content[4:8] != b"ftyp" or content[8:12] not in {b"avif", b"avis"}:
            raise ImageFetchError("Invalid AVIF image")
        return normalized_type, extension

    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            with Image.open(io.BytesIO(content)) as candidate:
                width, height = candidate.size
                if width <= 0 or height <= 0 or width * height > settings.PLOT_IMAGE_DOWNLOAD_MAX_PIXELS:
                    raise ImageFetchError("Image dimensions are too large")
                if (candidate.format or "").upper() not in expected_formats:
                    raise ImageFetchError("Image format does not match its content type")
                candidate.verify()
    except ImageFetchError:
        raise
    except (Image.DecompressionBombError, Image.DecompressionBombWarning, UnidentifiedImageError, OSError, ValueError) as exc:
        raise ImageFetchError("Invalid image data") from exc
    return normalized_type, extension


def _get_upstream_client() -> httpx.Client:
    global _upstream_client
    if _upstream_client is not None:
        return _upstream_client
    with _upstream_client_lock:
        if _upstream_client is None:
            _upstream_client = httpx.Client(
                follow_redirects=False,
                headers=UPSTREAM_HEADERS,
                limits=httpx.Limits(
                    max_connections=settings.PLOT_IMAGE_UPSTREAM_MAX_CONNECTIONS,
                    max_keepalive_connections=settings.PLOT_IMAGE_UPSTREAM_KEEPALIVE_CONNECTIONS,
                    keepalive_expiry=30,
                ),
            )
            atexit.register(_upstream_client.close)
    return _upstream_client


def _download_remote_image(source_url: str) -> DownloadedImage:
    source = normalize_remote_image_url(source_url)
    timeout_seconds = settings.PLOT_IMAGE_DOWNLOAD_TIMEOUT_SECONDS
    timeout = httpx.Timeout(timeout_seconds, connect=min(timeout_seconds, 5))
    try:
        client = _get_upstream_client()
        with client.stream("GET", source, timeout=timeout) as response:
            if response.status_code != 200:
                raise ImageFetchError(f"Upstream image returned {response.status_code}")
            declared_length = response.headers.get("content-length")
            if declared_length:
                try:
                    if int(declared_length) > settings.PLOT_IMAGE_DOWNLOAD_MAX_BYTES:
                        raise ImageFetchError("Image response is too large")
                except ValueError:
                    raise ImageFetchError("Invalid image content length") from None
            content = bytearray()
            for chunk in response.iter_bytes():
                content.extend(chunk)
                if len(content) > settings.PLOT_IMAGE_DOWNLOAD_MAX_BYTES:
                    raise ImageFetchError("Image response is too large")
            content_type, extension = _validate_downloaded_image(
                bytes(content),
                response.headers.get("content-type", ""),
            )
    except ImageFetchError:
        raise
    except httpx.HTTPError as exc:
        raise ImageFetchError("Could not fetch upstream image") from exc
    return DownloadedImage(bytes(content), content_type, extension)


def _content_type_for_path(path: Path) -> str:
    try:
        return EXTENSION_CONTENT_TYPES[path.suffix.lower()]
    except KeyError as exc:
        raise ImageCacheError("Unsupported cached image extension") from exc


def _matching_files(directory: Path, stem: str) -> list[Path]:
    if not directory.exists():
        return []
    matches = [path for path in directory.glob(f"{stem}.*") if path.is_file() and path.suffix in VALID_EXTENSIONS]
    return sorted(matches, key=lambda path: path.stat().st_mtime, reverse=True)


@contextmanager
def _file_lock(name: str) -> Iterator[None]:
    lock_directory = _image_root() / ".locks"
    lock_directory.mkdir(parents=True, exist_ok=True)
    lock_name = hashlib.sha256(name.encode("utf-8")).hexdigest()
    with (lock_directory / f"{lock_name}.lock").open("a+b") as lock_file:
        fcntl.flock(lock_file.fileno(), fcntl.LOCK_EX)
        try:
            yield
        finally:
            fcntl.flock(lock_file.fileno(), fcntl.LOCK_UN)


def _atomic_write(directory: Path, stem: str, image: DownloadedImage) -> Path:
    directory.mkdir(parents=True, exist_ok=True)
    target = directory / f"{stem}{image.extension}"
    descriptor, temporary_name = tempfile.mkstemp(prefix=".plot-image-", dir=directory)
    try:
        with os.fdopen(descriptor, "wb") as temporary:
            temporary.write(image.content)
            temporary.flush()
            os.fsync(temporary.fileno())
        os.chmod(temporary_name, 0o644)
        os.replace(temporary_name, target)
        for previous in _matching_files(directory, stem):
            if previous != target:
                previous.unlink(missing_ok=True)
    except Exception:
        try:
            os.close(descriptor)
        except OSError:
            pass
        Path(temporary_name).unlink(missing_ok=True)
        raise
    return target


def _atomic_copy(source: Path, directory: Path, stem: str) -> Path:
    directory.mkdir(parents=True, exist_ok=True)
    target = directory / f"{stem}{source.suffix}"
    descriptor, temporary_name = tempfile.mkstemp(prefix=".plot-image-", dir=directory)
    os.close(descriptor)
    try:
        shutil.copyfile(source, temporary_name)
        os.chmod(temporary_name, 0o644)
        os.replace(temporary_name, target)
        for previous in _matching_files(directory, stem):
            if previous != target:
                previous.unlink(missing_ok=True)
    except Exception:
        Path(temporary_name).unlink(missing_ok=True)
        raise
    return target


def _proxy_cache_file(source_url: str) -> Path | None:
    try:
        source = normalize_remote_image_url(source_url)
    except ImageSourceError:
        return None
    digest = _source_digest(source)
    matches = _matching_files(_image_root() / "cache" / digest[:2], digest)
    return matches[0] if matches else None


def _get_proxy_image(source_url: str) -> StoredImage:
    source = normalize_remote_image_url(source_url)
    digest = _source_digest(source)
    directory = _image_root() / "cache" / digest[:2]
    existing = _matching_files(directory, digest)
    if existing and time.time() - existing[0].stat().st_mtime < settings.PLOT_IMAGE_PROXY_CACHE_SECONDS:
        return StoredImage(existing[0], _content_type_for_path(existing[0]))

    with _file_lock(f"proxy:{digest}"):
        existing = _matching_files(directory, digest)
        if existing and time.time() - existing[0].stat().st_mtime < settings.PLOT_IMAGE_PROXY_CACHE_SECONDS:
            return StoredImage(existing[0], _content_type_for_path(existing[0]))
        try:
            downloaded = _download_remote_image(source)
            path = _atomic_write(directory, digest, downloaded)
            _maybe_prune_proxy_cache()
            return StoredImage(path, downloaded.content_type)
        except (ImageFetchError, OSError):
            if existing:
                return StoredImage(existing[0], _content_type_for_path(existing[0]), stale=True)
            raise


def _persistent_directory(media_id: int) -> Path:
    return _image_root() / "permanent" / "media" / str(media_id)


def _custom_artwork_directory(user_id: int, media_id: int) -> Path:
    return _image_root() / "permanent" / "users" / str(user_id) / "media" / str(media_id)


def _home_background_directory(user_id: int) -> Path:
    return _image_root() / "permanent" / "users" / str(user_id) / "home"


def _list_cover_directory(user_id: int, list_id: int) -> Path:
    return _image_root() / "permanent" / "users" / str(user_id) / "lists" / str(list_id)


def _auth_poster_directory() -> Path:
    return _image_root() / "permanent" / "auth-posters"


def _persistent_stem(kind: str, source_url: str) -> str:
    return f"{kind}-{source_revision(source_url)}"


def artwork_point_color(image: Image.Image) -> str:
    sample = image.resize((64, 64), Image.Resampling.LANCZOS).convert("RGBA")
    buckets = [{"weight": 0.0, "saturation": 0.0} for _ in range(24)]
    visible = 0
    chromatic = 0
    for red, green, blue, alpha in sample.getdata():
        if alpha < 128:
            continue
        visible += 1
        red /= 255
        green /= 255
        blue /= 255
        maximum = max(red, green, blue)
        minimum = min(red, green, blue)
        delta = maximum - minimum
        lightness = (maximum + minimum) / 2
        if delta < 0.04 or lightness < 0.08 or lightness > 0.92:
            continue
        saturation = delta / (1 - abs(2 * lightness - 1))
        if saturation < 0.12:
            continue
        chromatic += 1
        hue = colorsys.rgb_to_hsv(red, green, blue)[0] * 360
        bucket = buckets[math.floor(hue / 15 + 0.5) % len(buckets)]
        weight = 0.75 + saturation * 0.25
        bucket["weight"] += weight
        bucket["saturation"] += saturation * weight

    if not visible or chromatic / visible < 0.12:
        return "#808080"

    def at(index: int) -> dict[str, float]:
        return buckets[index % len(buckets)]

    dominant = max(
        range(len(buckets)),
        key=lambda index: at(index)["weight"] + 0.5 * (at(index - 1)["weight"] + at(index + 1)["weight"]),
    )
    weight = 0.0
    hue = 0.0
    saturation = 0.0
    for offset in (-1, 0, 1):
        bucket = at(dominant + offset)
        weight += bucket["weight"]
        hue += (dominant + offset) * 15 * bucket["weight"]
        saturation += bucket["saturation"]

    hue = math.floor(hue / weight + 0.5) % 360
    saturation = math.floor(min(55, saturation / weight * 100) + 0.5)
    red, green, blue = colorsys.hls_to_rgb(hue / 360, 0.5, saturation / 100)
    components = (math.floor(value * 255 + 0.5) for value in (red, green, blue))
    return "#" + "".join(f"{component:02x}" for component in components)


def _point_color_cache_key(source_url: str) -> str:
    return f"{POINT_COLOR_CACHE_PREFIX}:{source_revision(source_url)}"


def _cached_point_color(source_url: str) -> str | None:
    try:
        value = cache.get(_point_color_cache_key(source_url))
    except Exception:
        return None
    if value == "":
        return value
    if isinstance(value, str) and re.fullmatch(r"#[0-9a-f]{6}", value, re.IGNORECASE):
        return value
    return None


def _cache_point_color(source_url: str, point_color: str) -> None:
    timeout = (
        settings.PLOT_IMAGE_PROXY_CACHE_SECONDS
        if point_color
        else POINT_COLOR_FAILURE_CACHE_SECONDS
    )
    try:
        cache.set(_point_color_cache_key(source_url), point_color, timeout=timeout)
    except Exception:
        return


def _point_color_from_path(path: Path) -> str:
    try:
        with Image.open(path) as image:
            image.draft("RGB", (64, 64))
            return artwork_point_color(image)
    except (Image.DecompressionBombError, UnidentifiedImageError, OSError, ValueError):
        return ""


def _persist_media_point_color(
    media: MediaItem,
    kind: str,
    source_url: str,
    path: Path | None = None,
    *,
    point_color: str = "",
) -> None:
    if kind not in {"poster", "backdrop"}:
        return
    revision = source_revision(source_url)
    color_field = f"{kind}_point_color"
    revision_field = f"{color_field}_revision"
    if getattr(media, revision_field) == revision and getattr(media, color_field):
        return
    if not point_color and path is not None:
        point_color = _point_color_from_path(path)
    _cache_point_color(source_url, point_color)
    if not point_color:
        return

    updated = MediaItem.objects.filter(id=media.id).update(
        **{color_field: point_color, revision_field: revision},
    )
    if updated:
        setattr(media, color_field, point_color)
        setattr(media, revision_field, revision)


def _persist_custom_artwork_point_color(
    artwork: UserMediaArtwork,
    kind: str,
    revision: str,
    path: Path,
) -> None:
    color_field = f"{kind}_point_color"
    if getattr(artwork, color_field):
        return
    point_color = _point_color_from_path(path)
    if not point_color:
        return

    updated = UserMediaArtwork.objects.filter(
        id=artwork.id,
        **{f"{kind}_revision": revision},
    ).update(**{color_field: point_color})
    if updated:
        setattr(artwork, color_field, point_color)


def ensure_media_point_color(media: MediaItem, kind: str, source_url: str) -> str:
    try:
        source = unwrap_proxy_image_url(source_url)
    except ImageSourceError:
        return ""
    revision = source_revision(source)
    color_field = f"{kind}_point_color"
    if not revision or kind not in {"poster", "backdrop"}:
        return ""
    if getattr(media, f"{color_field}_revision") == revision and getattr(media, color_field):
        return getattr(media, color_field)
    cached = _cached_point_color(source)
    if cached is not None:
        if cached:
            _persist_media_point_color(media, kind, source, point_color=cached)
        return cached
    try:
        image = _get_persistent_image(media.id, kind, source)
    except (ImageSourceError, ImageFetchError, ImageCacheError, OSError):
        _cache_point_color(source, "")
        return ""
    if image.matches_source:
        _persist_media_point_color(media, kind, source, image.path)
    return getattr(media, color_field)


def ensure_custom_artwork_point_color(artwork: UserMediaArtwork, kind: str) -> str:
    if kind not in CUSTOM_ARTWORK_KINDS:
        return ""
    color_field = f"{kind}_point_color"
    revision = getattr(artwork, f"{kind}_revision", "")
    if not revision:
        return ""
    if getattr(artwork, color_field):
        return getattr(artwork, color_field)
    try:
        image = _get_custom_artwork(artwork.user_id, artwork.media_id, kind, revision)
    except (ImageSourceError, ImageCacheError, OSError):
        return ""
    _persist_custom_artwork_point_color(artwork, kind, revision, image.path)
    return getattr(artwork, color_field)


def remote_artwork_point_color(source_url: str) -> str:
    if not is_proxy_image_url(source_url):
        return ""
    try:
        source = unwrap_proxy_image_url(source_url)
    except ImageSourceError:
        return ""
    cached = _cached_point_color(source)
    if cached is not None:
        return cached
    try:
        image = _get_proxy_image(source)
    except (ImageFetchError, ImageCacheError, OSError):
        _cache_point_color(source, "")
        return ""
    point_color = _point_color_from_path(image.path)
    _cache_point_color(source, point_color)
    return point_color


def promote_media_image(media_id: int, kind: str, source_url: str) -> bool:
    try:
        source = unwrap_proxy_image_url(source_url)
    except ImageSourceError:
        return False
    if not source or kind not in {"poster", "backdrop"}:
        return False
    cached = _proxy_cache_file(source)
    if cached is None:
        return False
    stem = _persistent_stem(kind, source)
    try:
        with _file_lock(f"permanent:{media_id}:{kind}"):
            if _matching_files(_persistent_directory(media_id), stem):
                return True
            _atomic_copy(cached, _persistent_directory(media_id), stem)
        return True
    except OSError:
        logger.warning("Could not promote cached %s image for media %s", kind, media_id)
        return False


def promote_media_images(media_id: int, poster_url: str, backdrop_url: str) -> None:
    promote_media_image(media_id, "poster", poster_url)
    promote_media_image(media_id, "backdrop", backdrop_url)


def _normalize_custom_artwork(
    content: bytes,
    kind: str,
    *,
    target_size: tuple[int, int] | None = None,
    calculate_point_color: bool = False,
    preserve_aspect: bool = False,
) -> DownloadedImage:
    if kind not in CUSTOM_ARTWORK_KINDS:
        raise ImageSourceError("Invalid custom artwork kind")
    if not content:
        raise ImageSourceError("Image is empty")
    if len(content) > settings.PLOT_IMAGE_DOWNLOAD_MAX_BYTES:
        raise ImageSourceError("Image must be 15 MB or smaller")

    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            with Image.open(io.BytesIO(content)) as candidate:
                if (candidate.format or "").upper() not in CUSTOM_ARTWORK_FORMATS:
                    raise ImageSourceError("Image must be a PNG, JPEG, or WebP file")
                width, height = candidate.size
                if width <= 0 or height <= 0 or width * height > settings.PLOT_IMAGE_DOWNLOAD_MAX_PIXELS:
                    raise ImageSourceError("Image dimensions are too large")
                candidate.verify()

            with Image.open(io.BytesIO(content)) as source:
                source.seek(0)
                source.load()
                normalized = ImageOps.exif_transpose(source)
                if normalized.mode not in {"RGB", "RGBA"}:
                    normalized = normalized.convert("RGBA" if "transparency" in normalized.info else "RGB")
                maximum_width, maximum_height = target_size or CUSTOM_ARTWORK_SIZES[kind]
                if preserve_aspect:
                    output_image = normalized.copy()
                else:
                    target_aspect = maximum_width / maximum_height
                    width, height = normalized.size
                    source_aspect = width / height
                    if source_aspect > target_aspect:
                        crop_width = height * target_aspect
                        left = (width - crop_width) / 2
                        output_image = normalized.crop((left, 0, left + crop_width, height))
                    elif source_aspect < target_aspect:
                        crop_height = width / target_aspect
                        top = (height - crop_height) / 2
                        output_image = normalized.crop((0, top, width, top + crop_height))
                    else:
                        output_image = normalized.copy()
                output_image.thumbnail(
                    (maximum_width, maximum_height),
                    resample=Image.Resampling.LANCZOS,
                    reducing_gap=3.0,
                )
                point_color = artwork_point_color(output_image) if calculate_point_color else ""
                output = io.BytesIO()
                output_image.save(output, format="WEBP", quality=95, method=6)
    except ImageSourceError:
        raise
    except (Image.DecompressionBombError, Image.DecompressionBombWarning, UnidentifiedImageError, OSError, ValueError) as exc:
        raise ImageSourceError("Image could not be decoded") from exc

    return DownloadedImage(output.getvalue(), "image/webp", ".webp", point_color)


def store_custom_artwork(user_id: int, media_id: int, kind: str, content: bytes) -> tuple[str, str]:
    image = _normalize_custom_artwork(content, kind, calculate_point_color=True)
    revision = hashlib.sha256(image.content).hexdigest()[:20]
    directory = _custom_artwork_directory(user_id, media_id)
    with _file_lock(f"custom:{user_id}:{media_id}:{kind}"):
        if not _matching_files(directory, f"{kind}-{revision}"):
            _atomic_write(directory, f"{kind}-{revision}", image)
    return revision, image.point_color


def prune_custom_artwork(user_id: int, media_id: int, kind: str, keep_revision: str = "") -> None:
    if kind not in CUSTOM_ARTWORK_KINDS:
        return
    directory = _custom_artwork_directory(user_id, media_id)
    if not directory.exists():
        return
    try:
        with _file_lock(f"custom:{user_id}:{media_id}:{kind}"):
            for path in directory.glob(f"{kind}-*.*"):
                if not path.is_file() or path.suffix not in VALID_EXTENSIONS:
                    continue
                if keep_revision and path.stem == f"{kind}-{keep_revision}":
                    continue
                path.unlink(missing_ok=True)
            try:
                directory.rmdir()
            except OSError:
                pass
    except OSError:
        logger.warning("Could not prune custom %s image for user %s media %s", kind, user_id, media_id)


def _get_custom_artwork(user_id: int, media_id: int, kind: str, revision: str) -> StoredImage:
    if kind not in CUSTOM_ARTWORK_KINDS:
        raise ImageSourceError("Invalid custom artwork kind")
    files = _matching_files(_custom_artwork_directory(user_id, media_id), f"{kind}-{revision}")
    if not files:
        raise ImageSourceError("Custom artwork was not found")
    return StoredImage(files[0], _content_type_for_path(files[0]))


def store_list_cover(user_id: int, list_id: int, content: bytes) -> str:
    image = _normalize_custom_artwork(content, "poster", target_size=(2400, 2400), preserve_aspect=True)
    revision = hashlib.sha256(image.content).hexdigest()[:20]
    directory = _list_cover_directory(user_id, list_id)
    with _file_lock(f"list-cover:{user_id}:{list_id}"):
        if not _matching_files(directory, f"cover-{revision}"):
            _atomic_write(directory, f"cover-{revision}", image)
    return revision


def prune_list_cover(user_id: int, list_id: int) -> None:
    from django.db import transaction

    directory = _list_cover_directory(user_id, list_id)
    if not directory.exists():
        return
    try:
        with transaction.atomic():
            media_list = MediaList.objects.select_for_update().filter(id=list_id, user_id=user_id).first()
            current = media_list.cover_revision if media_list else ""
            with _file_lock(f"list-cover:{user_id}:{list_id}"):
                for path in directory.glob("cover-*.*"):
                    if not path.is_file() or path.suffix not in VALID_EXTENSIONS:
                        continue
                    if current and path.stem == f"cover-{current}":
                        continue
                    path.unlink(missing_ok=True)
                try:
                    directory.rmdir()
                except OSError:
                    pass
    except OSError:
        logger.warning("Could not prune list cover for user %s list %s", user_id, list_id)


def _get_list_cover(user_id: int, list_id: int, revision: str) -> StoredImage:
    files = _matching_files(_list_cover_directory(user_id, list_id), f"cover-{revision}")
    if not files:
        raise ImageSourceError("List cover was not found")
    return StoredImage(files[0], _content_type_for_path(files[0]))


def _normalize_home_background(content: bytes) -> DownloadedImage:
    if not content:
        raise ImageSourceError("Image is empty")
    if len(content) > settings.PLOT_IMAGE_DOWNLOAD_MAX_BYTES:
        raise ImageSourceError("Image must be 15 MB or smaller")

    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            with Image.open(io.BytesIO(content)) as candidate:
                if (candidate.format or "").upper() not in CUSTOM_ARTWORK_FORMATS:
                    raise ImageSourceError("Image must be a PNG, JPEG, or WebP file")
                width, height = candidate.size
                if width <= 0 or height <= 0 or width * height > settings.PLOT_IMAGE_DOWNLOAD_MAX_PIXELS:
                    raise ImageSourceError("Image dimensions are too large")
                candidate.verify()

            with Image.open(io.BytesIO(content)) as source:
                source.seek(0)
                source.load()
                normalized = ImageOps.exif_transpose(source)
                if normalized.mode in {"RGBA", "LA"} or "transparency" in normalized.info:
                    rgba = normalized.convert("RGBA")
                    flattened = Image.new("RGB", rgba.size, (248, 248, 247))
                    flattened.paste(rgba, mask=rgba.getchannel("A"))
                    normalized = flattened
                else:
                    normalized = normalized.convert("RGB")

                target_width, target_height = HOME_BACKGROUND_SIZE
                target_aspect = target_width / target_height
                width, height = normalized.size
                source_aspect = width / height
                if source_aspect > target_aspect:
                    crop_width = height * target_aspect
                    left = (width - crop_width) / 2
                    background = normalized.crop((left, 0, left + crop_width, height))
                elif source_aspect < target_aspect:
                    crop_height = width / target_aspect
                    top = (height - crop_height) / 2
                    background = normalized.crop((0, top, width, top + crop_height))
                else:
                    background = normalized.copy()
                background.thumbnail(HOME_BACKGROUND_SIZE, resample=Image.Resampling.LANCZOS, reducing_gap=3.0)

                dithered = dither_home_background(background)
                output = io.BytesIO()
                dithered.save(output, format="WEBP", lossless=True, method=6)
    except ImageSourceError:
        raise
    except (Image.DecompressionBombError, Image.DecompressionBombWarning, UnidentifiedImageError, OSError, ValueError) as exc:
        raise ImageSourceError("Image could not be decoded") from exc

    return DownloadedImage(output.getvalue(), "image/webp", ".webp")


def store_home_background(user_id: int, content: bytes) -> str:
    image = _normalize_home_background(content)
    revision = hashlib.sha256(image.content).hexdigest()[:20]
    directory = _home_background_directory(user_id)
    with _file_lock(f"home-background:{user_id}"):
        if not _matching_files(directory, f"background-{revision}"):
            _atomic_write(directory, f"background-{revision}", image)
    return revision


def prune_home_background(user_id: int) -> None:
    from django.db import transaction
    from apps.core.models import UserPreferences

    directory = _home_background_directory(user_id)
    if not directory.exists():
        return
    try:
        # A newer upload may have committed before this callback runs. Read the
        # current revision under the same row lock used by uploads/deletions.
        with transaction.atomic():
            preferences = UserPreferences.objects.select_for_update().filter(user_id=user_id).first()
            keep_revision = preferences.home_background_revision if preferences else ""
            with _file_lock(f"home-background:{user_id}"):
                for path in directory.glob("background-*.*"):
                    if not path.is_file() or path.suffix not in VALID_EXTENSIONS:
                        continue
                    if keep_revision and path.stem == f"background-{keep_revision}":
                        continue
                    path.unlink(missing_ok=True)
                try:
                    directory.rmdir()
                except OSError:
                    pass
    except OSError:
        logger.warning("Could not prune home background for user %s", user_id)


def _get_home_background(user_id: int, revision: str) -> StoredImage:
    files = _matching_files(_home_background_directory(user_id), f"background-{revision}")
    if not files:
        raise ImageSourceError("Home background was not found")
    return StoredImage(files[0], _content_type_for_path(files[0]))


def _get_persistent_image(media_id: int, kind: str, source_url: str) -> StoredImage:
    source = normalize_remote_image_url(source_url)
    directory = _persistent_directory(media_id)
    stem = _persistent_stem(kind, source)
    existing = _matching_files(directory, stem)
    if existing:
        return StoredImage(existing[0], _content_type_for_path(existing[0]))

    with _file_lock(f"permanent:{media_id}:{kind}"):
        existing = _matching_files(directory, stem)
        if existing:
            return StoredImage(existing[0], _content_type_for_path(existing[0]))
        cached = _proxy_cache_file(source)
        if cached is not None:
            path = _atomic_copy(cached, directory, stem)
            return StoredImage(path, _content_type_for_path(path))
        try:
            downloaded = _download_remote_image(source)
            path = _atomic_write(directory, stem, downloaded)
            return StoredImage(path, downloaded.content_type)
        except (ImageFetchError, OSError):
            fallback = sorted(
                (
                    path
                    for path in directory.glob(f"{kind}-*.*")
                    if path.is_file() and path.suffix in VALID_EXTENSIONS
                ),
                key=lambda path: path.stat().st_mtime,
                reverse=True,
            )
            if fallback:
                return StoredImage(
                    fallback[0],
                    _content_type_for_path(fallback[0]),
                    matches_source=False,
                    stale=True,
                )
            raise


def _get_auth_poster_image(poster_path: str) -> StoredImage:
    source = auth_poster_source_url(poster_path)
    revision = source_revision(source)
    directory = _auth_poster_directory()
    existing = _matching_files(directory, revision)
    if existing:
        return StoredImage(existing[0], _content_type_for_path(existing[0]))

    with _file_lock(f"auth-poster:{revision}"):
        existing = _matching_files(directory, revision)
        if existing:
            return StoredImage(existing[0], _content_type_for_path(existing[0]))
        cached = _proxy_cache_file(source)
        if cached is not None:
            path = _atomic_copy(cached, directory, revision)
            return StoredImage(path, _content_type_for_path(path))
        downloaded = _download_remote_image(source)
        path = _atomic_write(directory, revision, downloaded)
        return StoredImage(path, downloaded.content_type)


def cache_auth_poster(poster_path: str) -> None:
    _get_auth_poster_image(poster_path)


def prune_auth_poster_cache(active_poster_paths: list[str]) -> None:
    active_revisions = {
        source_revision(auth_poster_source_url(poster_path))
        for poster_path in active_poster_paths
    }
    directory = _auth_poster_directory()
    if not directory.exists():
        return
    try:
        with _file_lock("auth-poster-prune"):
            for path in directory.iterdir():
                if path.is_file() and path.suffix in VALID_EXTENSIONS and path.stem not in active_revisions:
                    path.unlink(missing_ok=True)
    except OSError as exc:
        logger.warning("Could not prune authentication poster cache: %s", exc.__class__.__name__)


def _proxy_cache_files() -> list[Path]:
    cache_directory = _image_root() / "cache"
    if not cache_directory.exists():
        return []
    return [path for path in cache_directory.rglob("*") if path.is_file() and path.suffix in VALID_EXTENSIONS]


def _maybe_prune_proxy_cache() -> None:
    cache_directory = _image_root() / "cache"
    marker = cache_directory / ".last-prune"
    if marker.exists() and time.time() - marker.stat().st_mtime < 600:
        return
    with _file_lock("proxy-cache-prune"):
        if marker.exists() and time.time() - marker.stat().st_mtime < 600:
            return
        cache_directory.mkdir(parents=True, exist_ok=True)
        marker.touch()
        expiry = time.time() - settings.PLOT_IMAGE_PROXY_CACHE_SECONDS
        retained: list[tuple[Path, os.stat_result]] = []
        for path in _proxy_cache_files():
            try:
                stat = path.stat()
            except FileNotFoundError:
                continue
            if stat.st_mtime < expiry:
                path.unlink(missing_ok=True)
            else:
                retained.append((path, stat))
        total = sum(stat.st_size for _, stat in retained)
        if total <= settings.PLOT_IMAGE_PROXY_CACHE_MAX_BYTES:
            return
        retained.sort(key=lambda item: item[1].st_mtime)
        target = int(settings.PLOT_IMAGE_PROXY_CACHE_MAX_BYTES * 0.9)
        for path, stat in retained:
            path.unlink(missing_ok=True)
            total -= stat.st_size
            if total <= target:
                break


def clear_proxy_image_cache() -> None:
    cache_directory = _image_root() / "cache"
    try:
        with _file_lock("proxy-cache-clear"):
            if cache_directory.exists():
                shutil.rmtree(cache_directory)
            cache_directory.mkdir(parents=True, exist_ok=True)
    except OSError as exc:
        raise ImageCacheError("Could not clear image cache") from exc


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
    return normalize_metadata(media.primary_provider, media.media_type, raw, normalized)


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
