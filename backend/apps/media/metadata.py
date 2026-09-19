"""Provider metadata enrichment for persisted media."""

from datetime import datetime
from typing import Any

import httpx
from django.conf import settings
from django.utils import timezone

from apps.media.models import MediaItem
from apps.media.tracking import first_int
from apps.providers import search as provider_search
from apps.providers.cache_policy import metadata_refresh_ttl
from apps.providers.normalization import (
    clean_localized_title,
    national_library_creators,
    normalize_metadata,
)
from apps.providers.types import ProviderSearchError


def metadata_from_media(media: MediaItem) -> dict[str, Any]:
    metadata = media.metadata or {}
    raw = metadata.get("raw") if isinstance(metadata.get("raw"), dict) else {}
    normalized = metadata.get("normalized") if isinstance(metadata.get("normalized"), dict) else {}
    return normalize_metadata(media.primary_provider, media.media_type, raw, normalized)


def summary_metadata_from_media(media: MediaItem) -> dict[str, Any]:
    return metadata_from_media(media)


def metadata_age_seconds(value: Any) -> float | None:
    if not value:
        return None
    try:
        timestamp = datetime.fromisoformat(str(value))
        if timezone.is_naive(timestamp):
            timestamp = timezone.make_aware(timestamp)
    except (TypeError, ValueError):
        return None
    return (timezone.now() - timestamp).total_seconds()


def needs_detail_enrichment(media: MediaItem) -> bool:
    if media.primary_provider not in {"anilist", "tmdb", "open-library", "igdb", "yes24", "kakao-books", "national-library-korea"}:
        return False
    if not media.primary_provider_id:
        return False
    metadata = media.metadata or {}
    failed_age = metadata_age_seconds(metadata.get("detail_refresh_failed_at"))
    retry_after = int(getattr(settings, "PLOT_METADATA_RETRY_SECONDS", 300))
    if failed_age is not None and failed_age < retry_after:
        return False
    refreshed_age = metadata_age_seconds(metadata.get("detail_refreshed_at"))
    if refreshed_age is None:
        return True
    raw = metadata.get("raw") if isinstance(metadata.get("raw"), dict) else {}
    normalized = metadata.get("normalized") if isinstance(metadata.get("normalized"), dict) else {}
    max_age = metadata_refresh_ttl(media.primary_provider, media.media_type, {**raw, **normalized})
    return refreshed_age >= max_age


def update_media_from_detail(media: MediaItem, detail: dict[str, Any]) -> None:
    if not detail:
        return
    previous_backdrop_url = str(metadata_from_media(media).get("backdrop_url") or "")
    metadata = media.metadata or {}
    raw = metadata.get("raw") if isinstance(metadata.get("raw"), dict) else {}
    merged_raw = {**raw, **detail}
    if media.primary_provider == "open-library":
        previous_edition = raw.get("_edition") if isinstance(raw.get("_edition"), dict) else {}
        next_edition = detail.get("_edition") if isinstance(detail.get("_edition"), dict) else {}
        if previous_edition.get("key") and previous_edition.get("key") != next_edition.get("key"):
            # Refreshing a Work must not silently switch an existing record's edition.
            merged_raw["_edition"] = previous_edition
    metadata["raw"] = merged_raw
    metadata["detail_refreshed_at"] = timezone.now().isoformat()
    metadata.pop("detail_refresh_failed_at", None)
    metadata["external_url"] = metadata.get("external_url") or detail.get("siteUrl") or detail.get("url") or ""
    normalized = normalize_metadata(media.primary_provider, media.media_type, merged_raw)
    metadata["normalized"] = normalized

    poster_url = ""
    original_title = ""
    title = ""
    if media.primary_provider == "anilist":
        cover = detail.get("coverImage") if isinstance(detail.get("coverImage"), dict) else {}
        poster_url = str(cover.get("extraLarge") or cover.get("large") or "")
        titles = detail.get("title") if isinstance(detail.get("title"), dict) else {}
        title = str(titles.get("english") or titles.get("userPreferred") or titles.get("romaji") or "")
        original_title = str(titles.get("native") or "")
    elif media.primary_provider == "tmdb":
        poster_path = str(detail.get("poster_path") or "")
        poster_url = f"https://image.tmdb.org/t/p/w780{poster_path}" if poster_path else ""
        original_title = str(detail.get("original_title") or detail.get("original_name") or "")
        title = clean_localized_title(detail.get("title") or detail.get("name"), original_title)
    elif media.primary_provider == "open-library":
        work = detail.get("_work") if isinstance(detail.get("_work"), dict) else {}
        edition = merged_raw.get("_edition") if isinstance(merged_raw.get("_edition"), dict) else {}
        covers = edition.get("covers") or work.get("covers") or []
        if isinstance(covers, list) and covers:
            poster_url = f"https://covers.openlibrary.org/b/id/{covers[0]}-L.jpg"
        title = str(edition.get("title") or work.get("title") or "")
        original_title = str(edition.get("subtitle") or "")
    elif media.primary_provider == "igdb":
        cover = detail.get("cover") if isinstance(detail.get("cover"), dict) else {}
        image_id = str(cover.get("image_id") or "")
        poster_url = f"https://images.igdb.com/igdb/image/upload/t_cover_big_2x/{image_id}.jpg" if image_id else ""
        title = str(detail.get("name") or "")
    elif media.primary_provider == "yes24":
        poster_url = str(detail.get("cover") or "").strip()
        title = str(detail.get("title") or "").strip()
        original_title = str(detail.get("author") or "").strip()
        metadata["external_url"] = metadata.get("external_url") or str(detail.get("link") or "").strip()
    elif media.primary_provider == "kakao-books":
        title = str(detail.get("title") or "").strip()
        poster_url = str(detail.get("thumbnail") or "").strip()
        original_title = ", ".join(str(name) for name in detail.get("authors") or [])
    elif media.primary_provider == "national-library-korea":
        title = str(detail.get("TITLE") or "").strip()
        candidate = str(detail.get("TITLE_URL") or "").strip()
        poster_url = candidate if candidate.startswith(("http://", "https://")) else ""
        original_title = ", ".join(national_library_creators(detail.get("AUTHOR")))

    update_fields = ["metadata", "updated_at"]
    if poster_url:
        if poster_url != media.poster_url:
            media.poster_point_color = ""
            media.poster_point_color_revision = ""
            update_fields.extend(["poster_point_color", "poster_point_color_revision"])
        media.poster_url = poster_url
        update_fields.append("poster_url")
    if str(normalized.get("backdrop_url") or "") != previous_backdrop_url:
        media.backdrop_point_color = ""
        media.backdrop_point_color_revision = ""
        update_fields.extend(["backdrop_point_color", "backdrop_point_color_revision"])
    if title:
        media.title = title
        update_fields.append("title")
    if original_title or (media.primary_provider == "national-library-korea" and "AUTHOR" in detail):
        media.original_title = original_title
        update_fields.append("original_title")
    release_date = str(normalized.get("release_date") or "")
    release_year = first_int(release_date[:4])
    if release_year:
        media.release_year = release_year
        update_fields.append("release_year")
    media.metadata = metadata
    media.save(update_fields=list(dict.fromkeys(update_fields)))


def enrich_media_for_detail(media: MediaItem) -> None:
    if not needs_detail_enrichment(media):
        return
    try:
        detail = provider_search.fetch_provider_detail(media.primary_provider, media.primary_provider_id, media.media_type)
    except (ProviderSearchError, httpx.HTTPError, ValueError, TypeError):
        mark_detail_refresh_failed(media)
        return
    if not detail:
        mark_detail_refresh_failed(media)
        return
    update_media_from_detail(media, detail)


def mark_detail_refresh_failed(media: MediaItem) -> None:
    metadata = media.metadata or {}
    metadata["detail_refresh_failed_at"] = timezone.now().isoformat()
    media.metadata = metadata
    media.save(update_fields=["metadata"])
