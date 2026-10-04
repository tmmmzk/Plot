"""Validate library additions and persist their provider search metadata."""

import json
from datetime import datetime
from typing import Any

import httpx
from ninja.errors import HttpError

from apps.media.contributors import contributors_collected, ingest_contributors, migrate_contributors, set_contributors
from apps.media.credits import credits_collected, ingest_credits, set_credits
from apps.media.details import ingest_details, migrate_details, set_details, unowned_normalized
from apps.media.image_sources import (
    ImageSourceError,
    is_proxy_image_url,
    normalize_remote_image_url,
    unwrap_proxy_image_url,
)
from apps.media.models import MediaExternalId, MediaItem
from apps.media.titles import TITLES_VERSION, ingest_titles, migrate_titles
from apps.media.publication import PUBLICATION_VERSION, ingest_publication, should_keep_selected_edition, stored_publication
from apps.providers.publication import PUBLICATION_PROVIDERS, PUBLICATION_TYPES
from apps.media.tracking import normalize_optional_url
from apps.media.tracking_totals import provider_total, reconcile_entry_totals
from apps.media.tracking_schemas import AddLibraryItemIn
from apps.providers.identity import MAX_PROVIDER_ID_LENGTH, supports_details
from apps.providers.models import ProviderConfig
from apps.providers.normalization import normalize_metadata
from apps.providers.search import fetch_provider_detail
from apps.providers.types import ProviderSearchError

MAX_RAW_METADATA_BYTES = 500_000
# Screen and game fields contributors are converted from. TMDB film crew arrives with the credits key,
# and book details are merged into raw whole by the publication step.
CONTRIBUTOR_RAW_KEYS = ("created_by", "production_companies", "networks", "studios", "involved_companies")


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
    if payload.media_type not in MediaItem.MediaType.values:
        raise HttpError(400, "Invalid media type")
    provider = ProviderConfig.objects.filter(provider_key=payload.provider_key, enabled=True).first()
    if not provider or payload.media_type not in provider.media_types:
        raise HttpError(400, "Provider does not support this media type")
    provider_id = payload.provider_id.strip()
    title = payload.title.strip()
    subtitle = payload.subtitle.strip()
    if not provider_id or len(provider_id) > MAX_PROVIDER_ID_LENGTH:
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


def fetch_add_detail(payload: AddLibraryItemIn) -> tuple[dict, datetime | None]:
    """Resolve trusted provider facts outside the write transaction."""
    validate_add_payload(payload)
    media = MediaItem.objects.filter(primary_provider=payload.provider_key, primary_provider_id=payload.provider_id.strip(), media_type=payload.media_type).first()
    observed = media.updated_at if media else None
    if not supports_details(payload.provider_key, payload.provider_id.strip()):
        # Nothing to fetch. The client's search result stays untrusted, so those facts stay unknown.
        return {}, observed
    metadata = (media.metadata or {}) if media else {}
    titles_ready = metadata.get("contract_versions", {}).get("titles") == TITLES_VERSION and not metadata.get("original_title_pending")
    needs_screen = payload.provider_key in {"anilist", "tmdb"} and not (credits_collected(metadata) and titles_ready)
    # Use the same cached provider detail as the catalog preview, even for an existing work.
    # Otherwise the preview's automatic total becomes a user override of stale stored facts.
    needs_publication = payload.media_type in PUBLICATION_TYPES and payload.provider_key in PUBLICATION_PROVIDERS
    # Client search results never supply contributor facts, so a new game needs its server details too.
    needs_contributors = payload.provider_key in {"anilist", "tmdb", "igdb"} and not contributors_collected(metadata)
    if not needs_screen and not needs_publication and not needs_contributors:
        return {}, observed
    try:
        return fetch_provider_detail(payload.provider_key, payload.provider_id.strip(), payload.media_type), observed
    except (ProviderSearchError, httpx.HTTPError, ValueError, TypeError):
        return {}, observed


def upsert_media_from_add_payload(payload: AddLibraryItemIn, *, trusted_detail: dict | None = None, observed_updated_at: datetime | None = None) -> MediaItem:
    """Called in the addition transaction, before any tracking entries are locked."""
    _, values = validate_add_payload(payload)
    raw = dict(payload.raw or {})
    if payload.provider_key == "anilist":
        raw.pop("characters", None)
    elif payload.provider_key == "tmdb":
        raw.pop("aggregate_credits", None)
        raw.pop("credits", None)
    normalized = unowned_normalized(payload.provider_key, payload.media_type, normalize_metadata(
        payload.provider_key, payload.media_type, raw, include_credits=False, include_publication=False,
    ))
    media, created = MediaItem.objects.select_for_update().get_or_create(
        primary_provider=payload.provider_key,
        primary_provider_id=values["provider_id"],
        media_type=payload.media_type,
        defaults={
            "title": values["title"],
            "release_year": payload.year,
            "poster_url": values["poster_url"],
            "metadata": {
                "contract_versions": {"titles": TITLES_VERSION},
                "display_subtitle": values["subtitle"],
                "original_title_pending": payload.provider_key in {"anilist", "tmdb"},
                "external_url": values["external_url"],
                "raw": raw,
                "normalized": normalized,
            },
        },
    )
    previous_total = provider_total(media) if not created and payload.media_type in PUBLICATION_TYPES else None
    # The creation defaults seed a display/filter year. It is never promoted to
    # a work or edition date, and subsequent adds cannot reseed a cleared year.
    next_release_year = media.release_year
    existing_metadata = media.metadata or {}
    next_original_title, existing_metadata, _ = migrate_titles(payload.provider_key, payload.media_type, media.original_title, existing_metadata)
    if not created:
        # Convert a stored work's old fields before normalized is rebuilt without them.
        existing_metadata, _ = migrate_contributors(payload.provider_key, payload.media_type, existing_metadata)
        existing_metadata, _ = migrate_details(payload.provider_key, payload.media_type, existing_metadata)
    existing_raw = existing_metadata.get("raw") if isinstance(existing_metadata.get("raw"), dict) else {}
    existing_normalized = (
        existing_metadata.get("normalized") if isinstance(existing_metadata.get("normalized"), dict) else {}
    )
    effective_raw = raw if created or not existing_raw else existing_raw
    normalized = unowned_normalized(payload.provider_key, payload.media_type, normalize_metadata(
        payload.provider_key, payload.media_type, effective_raw, existing_normalized, include_credits=False, include_publication=False,
    ))
    next_metadata = {
        **existing_metadata,
        "external_url": existing_metadata.get("external_url") or values["external_url"],
        "raw": effective_raw,
        "normalized": normalized,
    }
    if not next_metadata.get("display_subtitle"):
        next_metadata["display_subtitle"] = values["subtitle"]
    if created or media.updated_at == observed_updated_at:
        next_original_title, next_metadata = ingest_titles(payload.provider_key, payload.media_type, next_original_title, next_metadata, trusted_detail or {})
        # Keep trusted title evidence in raw too; client-supplied lookalikes never set a title fact.
        if trusted_detail:
            title_key = "title" if payload.provider_key == "anilist" else "original_name" if payload.media_type == "tv" else "original_title"
            if title_key in trusted_detail:
                next_metadata["raw"] = {**effective_raw, title_key: trusted_detail[title_key]}
        next_metadata, valid = ingest_credits(next_metadata, payload.provider_key, payload.media_type, trusted_detail or {})
        if valid and trusted_detail:
            key = "characters" if payload.provider_key == "anilist" else "aggregate_credits" if payload.media_type == "tv" else "credits"
            if key in trusted_detail:
                next_metadata["raw"] = {**next_metadata["raw"], key: trusted_detail[key]}
        if created:
            # The new work's raw is the client's, so these facts wait for server details.
            next_metadata = set_contributors(next_metadata, None)
            next_metadata = set_details(next_metadata, {})
        next_metadata = ingest_contributors(next_metadata, payload.provider_key, payload.media_type, trusted_detail or {})
        next_metadata = ingest_details(next_metadata, payload.provider_key, payload.media_type, trusted_detail or {})
        # Keep the server's contributor fields in raw too, as credits do, so raw stays the fetched source.
        accepted = {key: trusted_detail[key] for key in CONTRIBUTOR_RAW_KEYS if key in (trusted_detail or {})}
        if accepted:
            next_metadata["raw"] = {**next_metadata["raw"], **accepted}
        next_release_year, next_metadata = ingest_publication(
            next_metadata, payload.provider_key, payload.media_type, trusted_detail or {}, values["provider_id"],
            release_year=next_release_year,
        )
        if trusted_detail and payload.media_type in PUBLICATION_TYPES:
            previous_edition = (stored_publication(existing_metadata) or {}).get("edition") or {}
            accepted = dict(trusted_detail)
            next_edition = accepted.get("_edition") if isinstance(accepted.get("_edition"), dict) else {}
            if should_keep_selected_edition(payload.provider_key, previous_edition.get("id"), next_edition.get("key")):
                accepted.pop("_edition", None)
            next_metadata["raw"] = {**next_metadata["raw"], **accepted}
    if next_metadata.get("contract_versions", {}).get("publication") != PUBLICATION_VERSION:
        next_release_year, next_metadata = ingest_publication(
            next_metadata, payload.provider_key, payload.media_type, {}, values["provider_id"],
            release_year=next_release_year,
        )
    if not next_metadata.get("contract_versions", {}).get("credits"):
        next_metadata = set_credits(next_metadata, None)
    update_fields: list[str] = []
    if media.metadata != next_metadata:
        media.metadata = next_metadata
        update_fields.append("metadata")
    if not media.title:
        media.title = values["title"]
        update_fields.append("title")
    if media.original_title != next_original_title:
        media.original_title = next_original_title
        update_fields.append("original_title")
    if payload.media_type in PUBLICATION_TYPES:
        if media.release_year != next_release_year:
            media.release_year = next_release_year
            update_fields.append("release_year")
    elif media.release_year is None and payload.year is not None:
        media.release_year = payload.year
        update_fields.append("release_year")
    if not media.poster_url and values["poster_url"]:
        media.poster_url = values["poster_url"]
        update_fields.append("poster_url")
    if update_fields:
        media.save(update_fields=[*update_fields, "updated_at"])
        if not created and payload.media_type in PUBLICATION_TYPES:
            reconcile_entry_totals(media, previous_total)
    MediaExternalId.claim_primary(media)
    return media
