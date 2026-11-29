from __future__ import annotations

import atexit
import hashlib
import io
import ipaddress
import re
import threading
import warnings
from dataclasses import dataclass
from pathlib import Path
from typing import Any
from urllib.parse import urljoin, urlsplit, urlunsplit

import httpx
from PIL import Image, UnidentifiedImageError
from django.conf import settings
from django.core import signing

IMAGE_SIGNING_SALT = "plot.media.image-proxy.v1"
IMAGE_PROXY_PREFIX = "/images/proxy/"
AUTH_POSTER_PREFIX = "/images/auth-posters/"
HOME_BACKGROUND_PREFIX = "/images/home-background/"
LIST_COVER_PREFIX = "/images/lists/"
TMDB_AUTH_POSTER_BASE_URL = "https://image.tmdb.org/t/p/w342"
TMDB_POSTER_PATH_PATTERN = re.compile(r"^/[A-Za-z0-9._-]+\.(?:jpe?g|png|webp)$", re.IGNORECASE)
IMAGE_URL_FIELDS = {
    "backdrop_url",
    "image_url",
    "poster_url",
    "season_poster_url",
    "voice_actor_image_url",
}
# Image objects in work summaries ({"poster": {"url": ...}}); their url is an image like the fields above.
IMAGE_OBJECT_FIELDS = {"poster", "backdrop"}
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


def source_digest(source_url: str) -> str:
    return hashlib.sha256(source_url.encode("utf-8")).hexdigest()


def source_revision(source_url: str) -> str:
    return source_digest(source_url)[:20] if source_url else ""


def image_signer() -> signing.Signer:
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
    token = image_signer().sign_object(source, compress=True)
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
        elif key in IMAGE_OBJECT_FIELDS and isinstance(item, dict) and isinstance(item.get("url"), str):
            result[key] = {**public_image_payload(item), "url": public_image_url(item["url"])}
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
        decoded = image_signer().unsign_object(token)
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


def _host_allowed(hostname: str, allowed_hosts) -> bool:
    for value in allowed_hosts:
        allowed = str(value).strip().lower().rstrip(".")
        if not allowed:
            continue
        if allowed.startswith("*."):
            if hostname.endswith(f".{allowed.removeprefix('*.')}"):
                return True
        elif hostname == allowed:
            return True
    return False


def normalize_remote_image_url(source_url: str, *, extra_hosts=()) -> str:
    """A remote image's address, as the proxy fetches it, from an allowed host only; `extra_hosts` adds the hosts a
    redirect from one may go to."""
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

    if not _host_allowed(hostname, [*settings.PLOT_IMAGE_ALLOWED_HOSTS, *extra_hosts]):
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


# Redirects followed for one image; each one must stay on a host its first address allows.
MAX_IMAGE_REDIRECTS = 3
REDIRECT_STATUSES = {301, 302, 303, 307, 308}


def _redirect_target(origin_host: str, current: str, location: str) -> str:
    extra_hosts = settings.PLOT_IMAGE_REDIRECT_HOSTS.get(origin_host, ())
    try:
        return normalize_remote_image_url(urljoin(current, location), extra_hosts=extra_hosts)
    except (ImageSourceError, ValueError) as exc:
        raise ImageFetchError("Upstream image redirected to an address that is not allowed") from exc


def _read_image(response: httpx.Response) -> DownloadedImage:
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
    content_type, extension = _validate_downloaded_image(bytes(content), response.headers.get("content-type", ""))
    return DownloadedImage(bytes(content), content_type, extension)


def download_remote_image(source_url: str) -> DownloadedImage:
    source = normalize_remote_image_url(source_url)
    origin_host = urlsplit(source).hostname or ""
    timeout_seconds = settings.PLOT_IMAGE_DOWNLOAD_TIMEOUT_SECONDS
    timeout = httpx.Timeout(timeout_seconds, connect=min(timeout_seconds, 5))
    try:
        client = _get_upstream_client()
        # Redirects are followed here rather than by the client, so every address is checked before it is fetched.
        for _ in range(MAX_IMAGE_REDIRECTS + 1):
            with client.stream("GET", source, timeout=timeout) as response:
                location = response.headers.get("location")
                if response.status_code not in REDIRECT_STATUSES or not location:
                    return _read_image(response)
            source = _redirect_target(origin_host, source, location)
    except ImageFetchError:
        raise
    except httpx.HTTPError as exc:
        raise ImageFetchError("Could not fetch upstream image") from exc
    raise ImageFetchError("Upstream image redirected too many times")
