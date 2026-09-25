"""List-facing media fields derived from stored provider metadata."""

from typing import Any

from apps.providers.normalization import PROGRESS_UNITS, first_int, normalize_metadata

SUMMARY_FIELDS = ("library_category", "media_status", "release_date", "duration_minutes")


def normalized_metadata(provider_key: str, media_type: str, stored: Any) -> dict[str, Any]:
    stored = stored if isinstance(stored, dict) else {}
    raw = stored.get("raw") if isinstance(stored.get("raw"), dict) else {}
    normalized = stored.get("normalized") if isinstance(stored.get("normalized"), dict) else {}
    return normalize_metadata(provider_key, media_type, raw, normalized)


def summary_values(provider_key: str, media_type: str, stored: Any) -> dict[str, Any]:
    metadata = normalized_metadata(provider_key, media_type, stored)
    duration = first_int(metadata.get("duration_minutes"))
    return {
        "library_category": str(metadata.get("library_category") or "")[:20],
        "media_status": str(metadata.get("media_status") or "")[:80],
        "release_date": str(metadata.get("release_date") or "")[:80],
        "duration_minutes": duration if duration and duration > 0 else None,
    }


def media_summary(media) -> dict[str, Any]:
    """Read list metadata from summary columns so callers can defer the JSON payload."""
    return {
        "library_category": media.library_category or media.media_type,
        "media_status": media.media_status,
        "release_date": media.release_date,
        "duration_minutes": media.duration_minutes,
        "progress_unit": PROGRESS_UNITS.get(media.media_type, "item"),
    }


def sync_summary_fields(model, *, batch_size: int = 200) -> int:
    """Recompute summary columns for every row of ``model`` and return the changed count."""
    changed = []
    updated = 0
    rows = model.objects.only("id", "primary_provider", "media_type", "metadata", *SUMMARY_FIELDS)
    for media in rows.iterator(chunk_size=batch_size):
        values = summary_values(media.primary_provider, media.media_type, media.metadata)
        if all(getattr(media, field) == value for field, value in values.items()):
            continue
        for field, value in values.items():
            setattr(media, field, value)
        changed.append(media)
        if len(changed) >= batch_size:
            model.objects.bulk_update(changed, SUMMARY_FIELDS)
            updated += len(changed)
            changed = []
    if changed:
        model.objects.bulk_update(changed, SUMMARY_FIELDS)
        updated += len(changed)
    return updated
