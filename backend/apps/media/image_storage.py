from __future__ import annotations

import hashlib
import fcntl
import logging
import os
import re
import shutil
import tempfile
import time
from contextlib import contextmanager
from pathlib import Path
from typing import Any, Iterator

from PIL import Image, UnidentifiedImageError
from django.conf import settings
from django.core.cache import cache

from .image_processing import normalize_custom_artwork, normalize_home_background, artwork_point_color
from .image_sources import (
    CUSTOM_ARTWORK_KINDS, EXTENSION_CONTENT_TYPES, VALID_EXTENSIONS,
    DownloadedImage, ImageCacheError, ImageFetchError, ImageSourceError, StoredImage,
    download_remote_image, source_digest, auth_poster_source_url,
    is_proxy_image_url, normalize_remote_image_url, public_image_payload, source_revision, unwrap_proxy_image_url,
)
from .models import MediaItem, MediaList, UserMediaArtwork

logger = logging.getLogger(__name__)
POINT_COLOR_CACHE_PREFIX = "media-point-color:v1"
POINT_COLOR_FAILURE_CACHE_SECONDS = 300

def image_root() -> Path:
    return Path(settings.PLOT_IMAGE_ROOT)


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
    lock_directory = image_root() / ".locks"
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
    digest = source_digest(source)
    matches = _matching_files(image_root() / "cache" / digest[:2], digest)
    return matches[0] if matches else None


def get_proxy_image(source_url: str) -> StoredImage:
    source = normalize_remote_image_url(source_url)
    digest = source_digest(source)
    directory = image_root() / "cache" / digest[:2]
    existing = _matching_files(directory, digest)
    if existing and time.time() - existing[0].stat().st_mtime < settings.PLOT_IMAGE_PROXY_CACHE_SECONDS:
        return StoredImage(existing[0], _content_type_for_path(existing[0]))

    with _file_lock(f"proxy:{digest}"):
        existing = _matching_files(directory, digest)
        if existing and time.time() - existing[0].stat().st_mtime < settings.PLOT_IMAGE_PROXY_CACHE_SECONDS:
            return StoredImage(existing[0], _content_type_for_path(existing[0]))
        try:
            downloaded = download_remote_image(source)
            path = _atomic_write(directory, digest, downloaded)
            _maybe_prune_proxy_cache()
            return StoredImage(path, downloaded.content_type)
        except (ImageFetchError, OSError):
            if existing:
                return StoredImage(existing[0], _content_type_for_path(existing[0]), stale=True)
            raise


def _persistent_directory(media_id: int) -> Path:
    return image_root() / "permanent" / "media" / str(media_id)


def _custom_artwork_directory(user_id: int, media_id: int) -> Path:
    return image_root() / "permanent" / "users" / str(user_id) / "media" / str(media_id)


def _home_background_directory(user_id: int) -> Path:
    return image_root() / "permanent" / "users" / str(user_id) / "home"


def _list_cover_directory(user_id: int, list_id: int) -> Path:
    return image_root() / "permanent" / "users" / str(user_id) / "lists" / str(list_id)


def _auth_poster_directory() -> Path:
    return image_root() / "permanent" / "auth-posters"


def _persistent_stem(kind: str, source_url: str) -> str:
    return f"{kind}-{source_revision(source_url)}"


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
        image = get_persistent_image(media.id, kind, source)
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
        image = get_custom_artwork(artwork.user_id, artwork.media_id, kind, revision)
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
        image = get_proxy_image(source)
    except (ImageFetchError, ImageCacheError, OSError):
        _cache_point_color(source, "")
        return ""
    point_color = _point_color_from_path(image.path)
    _cache_point_color(source, point_color)
    return point_color


def _unnamed(entry: dict[str, Any], *made_up: str) -> dict[str, Any]:
    return {**entry, "title": ""} if entry.get("title") in made_up else entry


def public_structure_payload(structure: dict[str, Any]) -> dict[str, Any]:
    """A work's structure as a response gives it. The selected group gets the colour of its poster, as it gets the
    other facts that opening it works out, whether it was asked for or is the work's default.

    Structures saved before v17 named what their provider left unnamed in Korean ("시즌 2", "에피소드 3",
    "제목 없음"); those go out unnamed, as new ones do, for the screen to name in its language.
    """
    payload = public_image_payload(structure)
    return {
        **payload,
        "groups": [
            {**group, "point_color": remote_artwork_point_color(group["poster_url"])}
            if group["id"] == payload["selected_group"] and group.get("poster_url") else group
            for group in (_unnamed(group, f"시즌 {group.get('number')}") for group in payload["groups"])
        ],
        "items": [_unnamed(item, f"에피소드 {item.get('number')}", "에피소드", "제목 없음") for item in payload.get("items", [])],
        "related": [_unnamed(item, "제목 없음") for item in payload.get("related", [])],
    }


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


def store_custom_artworks(user_id: int, media_id: int, contents: dict[str, bytes]) -> dict[str, tuple[str, str]]:
    """Stores a work's uploaded images by kind and gives each one's revision and point color. Every image is read
    before any is written, so one that cannot be read leaves no file of the others."""
    images = {kind: normalize_custom_artwork(content, kind, calculate_point_color=True) for kind, content in contents.items()}
    directory = _custom_artwork_directory(user_id, media_id)
    stored = {}
    for kind, image in images.items():
        revision = hashlib.sha256(image.content).hexdigest()[:20]
        with _file_lock(f"custom:{user_id}:{media_id}:{kind}"):
            if not _matching_files(directory, f"{kind}-{revision}"):
                _atomic_write(directory, f"{kind}-{revision}", image)
        stored[kind] = (revision, image.point_color)
    return stored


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


def get_custom_artwork(user_id: int, media_id: int, kind: str, revision: str) -> StoredImage:
    if kind not in CUSTOM_ARTWORK_KINDS:
        raise ImageSourceError("Invalid custom artwork kind")
    files = _matching_files(_custom_artwork_directory(user_id, media_id), f"{kind}-{revision}")
    if not files:
        raise ImageSourceError("Custom artwork was not found")
    return StoredImage(files[0], _content_type_for_path(files[0]))


def store_list_cover(user_id: int, list_id: int, content: bytes) -> str:
    image = normalize_custom_artwork(content, "poster", target_size=(2400, 2400), preserve_aspect=True)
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


def get_list_cover(user_id: int, list_id: int, revision: str) -> StoredImage:
    files = _matching_files(_list_cover_directory(user_id, list_id), f"cover-{revision}")
    if not files:
        raise ImageSourceError("List cover was not found")
    return StoredImage(files[0], _content_type_for_path(files[0]))


def store_home_background(user_id: int, content: bytes) -> str:
    image = normalize_home_background(content)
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


def get_home_background(user_id: int, revision: str) -> StoredImage:
    files = _matching_files(_home_background_directory(user_id), f"background-{revision}")
    if not files:
        raise ImageSourceError("Home background was not found")
    return StoredImage(files[0], _content_type_for_path(files[0]))


def get_persistent_image(media_id: int, kind: str, source_url: str) -> StoredImage:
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
            downloaded = download_remote_image(source)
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


def get_auth_poster_image(poster_path: str) -> StoredImage:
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
        downloaded = download_remote_image(source)
        path = _atomic_write(directory, revision, downloaded)
        return StoredImage(path, downloaded.content_type)


def cache_auth_poster(poster_path: str) -> None:
    get_auth_poster_image(poster_path)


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
    cache_directory = image_root() / "cache"
    if not cache_directory.exists():
        return []
    return [path for path in cache_directory.rglob("*") if path.is_file() and path.suffix in VALID_EXTENSIONS]


def _maybe_prune_proxy_cache() -> None:
    cache_directory = image_root() / "cache"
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
    cache_directory = image_root() / "cache"
    try:
        with _file_lock("proxy-cache-clear"):
            if cache_directory.exists():
                shutil.rmtree(cache_directory)
            cache_directory.mkdir(parents=True, exist_ok=True)
    except OSError as exc:
        raise ImageCacheError("Could not clear image cache") from exc
