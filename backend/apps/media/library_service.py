"""Library creation and metadata-derived tracking totals."""

import json
from typing import Any

from ninja.errors import HttpError

from apps.media.constants import ALLOWED_MEDIA_TYPES
from apps.media.images import (
    ImageSourceError,
    is_proxy_image_url,
    normalize_remote_image_url,
    unwrap_proxy_image_url,
)
from apps.media.metadata import metadata_from_media
from apps.media.models import MediaExternalId, MediaItem, TrackingEntry
from apps.media.tracking import (
    normalize_optional_url,
    normalize_progress,
    record_change_events,
    tracking_snapshot,
)
from apps.media.tracking_schemas import AddLibraryItemIn
from apps.providers.models import ProviderConfig
from apps.providers.normalization import canonical_total, normalize_metadata

MAX_RAW_METADATA_BYTES = 500_000


def sync_entry_total(entry: TrackingEntry) -> None:
    if entry.season_number is not None:
        return
    if entry.total is not None:
        return
    total = canonical_total(entry.media.media_type, metadata_from_media(entry.media))
    if total is not None:
        before = tracking_snapshot(entry)
        entry.total = total
        entry.progress = normalize_progress(entry.progress, total)
        entry.save(update_fields=["total", "progress", "updated_at"])
        record_change_events(entry, before, source="metadata_sync")


def normalize_optional_image_url(value: str, label: str) -> str:
    original = value.strip()
    try:
        proxy_path = is_proxy_image_url(original)
        source = unwrap_proxy_image_url(original)
    except ImageSourceError as exc:
        raise HttpError(400, f"Invalid {label.lower()}") from exc
    if proxy_path and not source:
        raise HttpError(400, f"Invalid {label.lower()}")
    source = normalize_optional_url(source, label)
    if not source:
        return ""
    try:
        return normalize_remote_image_url(source)
    except ImageSourceError as exc:
        raise HttpError(400, f"Invalid {label.lower()}") from exc


def validate_add_payload(payload: AddLibraryItemIn) -> tuple[ProviderConfig, dict[str, Any]]:
    if payload.media_type not in ALLOWED_MEDIA_TYPES:
        raise HttpError(400, "Invalid media type")
    provider = ProviderConfig.objects.filter(provider_key=payload.provider_key, enabled=True).first()
    if not provider or payload.media_type not in provider.media_types:
        raise HttpError(400, "Provider does not support this media type")
    provider_id = payload.provider_id.strip()
    title = payload.title.strip()
    subtitle = payload.subtitle.strip()
    if not provider_id or len(provider_id) > 120:
        raise HttpError(400, "Invalid provider item ID")
    if not title or len(title) > 255 or len(subtitle) > 255:
        raise HttpError(400, "Invalid media title")
    if payload.year is not None and not 1 <= payload.year <= 9999:
        raise HttpError(400, "Invalid release year")
    poster_url = normalize_optional_image_url(payload.poster_url, "Poster URL")
    external_url = normalize_optional_url(payload.external_url, "External URL")
    try:
        raw_size = len(json.dumps(payload.raw or {}, ensure_ascii=False, allow_nan=False).encode("utf-8"))
    except (TypeError, ValueError) as exc:
        raise HttpError(400, "Invalid provider metadata") from exc
    if raw_size > MAX_RAW_METADATA_BYTES:
        raise HttpError(400, "Provider metadata is too large")
    return provider, {
        "provider_id": provider_id,
        "title": title,
        "subtitle": subtitle,
        "poster_url": poster_url,
        "external_url": external_url,
    }


def upsert_media_from_add_payload(payload: AddLibraryItemIn) -> MediaItem:
    _, values = validate_add_payload(payload)
    raw = payload.raw or {}
    normalized = normalize_metadata(payload.provider_key, payload.media_type, raw)
    media, created = MediaItem.objects.get_or_create(
        primary_provider=payload.provider_key,
        primary_provider_id=values["provider_id"],
        media_type=payload.media_type,
        defaults={
            "title": values["title"],
            "original_title": values["subtitle"],
            "release_year": payload.year,
            "poster_url": values["poster_url"],
            "metadata": {
                "external_url": values["external_url"],
                "raw": raw,
                "normalized": normalized,
            },
        },
    )
    existing_metadata = media.metadata or {}
    existing_raw = existing_metadata.get("raw") if isinstance(existing_metadata.get("raw"), dict) else {}
    existing_normalized = (
        existing_metadata.get("normalized") if isinstance(existing_metadata.get("normalized"), dict) else {}
    )
    effective_raw = raw if created or not existing_raw else existing_raw
    normalized = normalize_metadata(payload.provider_key, payload.media_type, effective_raw, existing_normalized)
    next_metadata = {
        **existing_metadata,
        "external_url": existing_metadata.get("external_url") or values["external_url"],
        "raw": effective_raw,
        "normalized": normalized,
    }
    update_fields: list[str] = []
    if media.metadata != next_metadata:
        media.metadata = next_metadata
        update_fields.append("metadata")
    if not media.title:
        media.title = values["title"]
        update_fields.append("title")
    if not media.original_title and values["subtitle"]:
        media.original_title = values["subtitle"]
        update_fields.append("original_title")
    if media.release_year is None and payload.year is not None:
        media.release_year = payload.year
        update_fields.append("release_year")
    if not media.poster_url and values["poster_url"]:
        media.poster_url = values["poster_url"]
        update_fields.append("poster_url")
    if update_fields:
        media.save(update_fields=[*update_fields, "updated_at"])
    MediaExternalId.objects.get_or_create(
        media=media,
        provider=payload.provider_key,
        provider_id=values["provider_id"],
        media_type=payload.media_type,
    )
    return media
