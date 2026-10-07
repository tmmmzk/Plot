"""Provider metadata enrichment for persisted media."""

import logging
from datetime import datetime
from typing import Any

import httpx
from django.db import transaction
from django.utils import timezone

from apps.media.character_collection import queue_after_refresh
from apps.media.contributors import ingest_contributors
from apps.media.details import backdrop_source, ingest_details, released_year, unowned_normalized
from apps.media.credits import ingest_credits
from apps.media.media_summary import detail_refresh_due_at, normalized_metadata
from apps.media.models import MediaItem, TrackingEntry
from apps.media.titles import ingest_titles, migrate_titles
from apps.media.publication import ingest_publication, should_keep_selected_edition
from apps.providers.publication import PUBLICATION_TYPES
from apps.media.tracking_totals import provider_total, reconcile_entry_totals
from apps.providers import search as provider_search
from apps.providers.models import ProviderConfig
from apps.providers.normalization import first_int, normalize_metadata
from apps.providers.types import ProviderSearchError

logger = logging.getLogger(__name__)


def metadata_from_media(media: MediaItem) -> dict[str, Any]:
    return normalized_metadata(media.primary_provider, media.media_type, media.metadata)


def needs_detail_enrichment(media: MediaItem) -> bool:
    if not media.primary_provider_id:
        return False
    due = detail_refresh_due_at(media.primary_provider, media.primary_provider_id, media.media_type, media.metadata)
    return due is not None and due <= timezone.now()


class MediaDetailConflict(Exception):
    """Another request saved the media while provider data was being fetched."""


def _lock_media_revision(media_id: int, observed_updated_at: datetime) -> MediaItem:
    # The caller owns the transaction. Always lock media before touching its entries.
    stored = MediaItem.objects.select_for_update().get(pk=media_id)
    if stored.updated_at != observed_updated_at:
        raise MediaDetailConflict
    return stored


@transaction.atomic
def update_media_from_detail(media: MediaItem, detail: dict[str, Any]) -> None:
    """Apply fetched details and reconcile all provider-derived totals atomically."""
    if not detail:
        return
    _lock_media_revision(media.pk, media.updated_at)
    previous_total = provider_total(media)
    previous_backdrop_url = backdrop_source(media.primary_provider, media.media_type, media.metadata or {})
    original_title, metadata, _ = migrate_titles(media.primary_provider, media.media_type, media.original_title, media.metadata or {})
    original_title, metadata = ingest_titles(media.primary_provider, media.media_type, original_title, metadata, detail)
    metadata, credits_valid = ingest_credits(metadata, media.primary_provider, media.media_type, detail)
    metadata = ingest_contributors(metadata, media.primary_provider, media.media_type, detail)
    metadata = ingest_details(metadata, media.primary_provider, media.media_type, detail)
    release_year, metadata = ingest_publication(
        metadata, media.primary_provider, media.media_type, detail, media.primary_provider_id,
        release_year=media.release_year,
    )
    raw = metadata.get("raw") if isinstance(metadata.get("raw"), dict) else {}
    accepted_detail = dict(detail)
    if not credits_valid:
        accepted_detail.pop("characters", None)
        accepted_detail.pop("aggregate_credits" if media.media_type == "tv" else "credits", None)
    merged_raw = {**raw, **accepted_detail}
    if media.primary_provider == "open-library":
        previous_edition = raw.get("_edition") if isinstance(raw.get("_edition"), dict) else {}
        next_edition = detail.get("_edition") if isinstance(detail.get("_edition"), dict) else {}
        if should_keep_selected_edition(media.primary_provider, previous_edition.get("key"), next_edition.get("key")):
            merged_raw["_edition"] = previous_edition
    metadata["raw"] = merged_raw
    metadata["detail_refreshed_at"] = timezone.now().isoformat()
    if metadata.get("original_title_pending") or metadata.get("publication_pending"):
        # A partial/malformed title response must not trigger a fetch on every read or worker tick.
        metadata["detail_refresh_failed_at"] = metadata["detail_refreshed_at"]
        metadata["detail_refresh_failures"] = (first_int(metadata.get("detail_refresh_failures")) or 0) + 1
    else:
        metadata.pop("detail_refresh_failed_at", None)
        metadata.pop("detail_refresh_failures", None)
    metadata["external_url"] = metadata.get("external_url") or detail.get("siteUrl") or detail.get("url") or ""
    normalized = normalize_metadata(media.primary_provider, media.media_type, merged_raw, include_credits=False, include_publication=False)
    metadata["normalized"] = unowned_normalized(media.primary_provider, media.media_type, normalized)

    poster_url = ""
    title = ""
    if media.primary_provider == "anilist":
        cover = detail.get("coverImage") if isinstance(detail.get("coverImage"), dict) else {}
        poster_url = str(cover.get("extraLarge") or cover.get("large") or "")
        titles = detail.get("title") if isinstance(detail.get("title"), dict) else {}
        title = str(titles.get("english") or titles.get("userPreferred") or titles.get("romaji") or "")
    elif media.primary_provider == "tmdb":
        poster_path = str(detail.get("poster_path") or "")
        poster_url = f"https://image.tmdb.org/t/p/w780{poster_path}" if poster_path else ""
        title = str(detail.get("title") or detail.get("name") or "")
    elif media.primary_provider == "open-library":
        work = detail.get("_work") if isinstance(detail.get("_work"), dict) else {}
        edition = merged_raw.get("_edition") if isinstance(merged_raw.get("_edition"), dict) else {}
        covers = edition.get("covers") or work.get("covers") or []
        if isinstance(covers, list) and covers:
            poster_url = f"https://covers.openlibrary.org/b/id/{covers[0]}-L.jpg"
        title = str(edition.get("title") or work.get("title") or "")
    elif media.primary_provider == "igdb":
        cover = detail.get("cover") if isinstance(detail.get("cover"), dict) else {}
        image_id = str(cover.get("image_id") or "")
        poster_url = f"https://images.igdb.com/igdb/image/upload/t_cover_big_2x/{image_id}.jpg" if image_id else ""
        title = str(detail.get("name") or "")
    elif media.primary_provider == "yes24":
        poster_url = str(detail.get("cover") or "").strip()
        title = str(detail.get("title") or "").strip()
        metadata["external_url"] = metadata.get("external_url") or str(detail.get("link") or "").strip()
    elif media.primary_provider == "kakao-books":
        title = str(detail.get("title") or "").strip()
        poster_url = str(detail.get("thumbnail") or "").strip()
    elif media.primary_provider == "national-library-korea":
        title = str(detail.get("TITLE") or "").strip()
        candidate = str(detail.get("TITLE_URL") or "").strip()
        poster_url = candidate if candidate.startswith(("http://", "https://")) else ""

    update_fields = ["metadata", "updated_at"]
    if credits_valid:
        update_fields.extend(queue_after_refresh(media, metadata))
    if poster_url:
        if poster_url != media.poster_url:
            media.poster_point_color = ""
            media.poster_point_color_revision = ""
            update_fields.extend(["poster_point_color", "poster_point_color_revision"])
        media.poster_url = poster_url
        update_fields.append("poster_url")
    if backdrop_source(media.primary_provider, media.media_type, metadata) != previous_backdrop_url:
        media.backdrop_point_color = ""
        media.backdrop_point_color_revision = ""
        update_fields.extend(["backdrop_point_color", "backdrop_point_color_revision"])
    if title:
        media.title = title
        update_fields.append("title")
    if original_title != media.original_title:
        media.original_title = original_title
        update_fields.append("original_title")
    if media.media_type not in PUBLICATION_TYPES:
        release_year = released_year(metadata)
    if (release_year is not None or media.media_type in PUBLICATION_TYPES) and media.release_year != release_year:
        media.release_year = release_year
        update_fields.append("release_year")
    media.metadata = metadata
    media.save(update_fields=list(dict.fromkeys(update_fields)))
    reconcile_entry_totals(media, previous_total)


def enrich_media_for_detail(media: MediaItem, *, force: bool = False) -> bool:
    """Fetch provider details when they are due. `force` skips both the due check and the detail cache.

    Returns True when the stored media changed, since entry totals may have moved with it.
    """
    if not force and not needs_detail_enrichment(media):
        return False
    try:
        detail = provider_search.fetch_provider_detail(
            media.primary_provider, media.primary_provider_id, media.media_type, force=force,
        )
    except (ProviderSearchError, httpx.HTTPError, ValueError, TypeError):
        detail = {}
    try:
        if detail:
            update_media_from_detail(media, detail)
        else:
            mark_detail_refresh_failed(media.pk, media.updated_at)
    except MediaDetailConflict:
        media.refresh_from_db()
        return True
    return bool(detail)


@transaction.atomic
def mark_detail_refresh_failed(media_id: int, observed_updated_at: datetime) -> None:
    media = _lock_media_revision(media_id, observed_updated_at)
    metadata = media.metadata or {}
    metadata["detail_refresh_failed_at"] = timezone.now().isoformat()
    metadata["detail_refresh_failures"] = (first_int(metadata.get("detail_refresh_failures")) or 0) + 1
    media.metadata = metadata
    # Leave updated_at alone: a failure changes nothing a concurrent refresh should conflict with.
    media.save(update_fields=["metadata"])


def refresh_due_media_details(limit: int) -> int:
    """Fetch provider details again for library media that are due, most overdue first.

    Media tracked only as dropped and providers that are switched off are skipped. Returns how many
    were tried.
    """
    enabled = ProviderConfig.objects.filter(enabled=True, capabilities__contains=["details"]).values("provider_key")
    library = TrackingEntry.objects.exclude(status=TrackingEntry.Status.DROPPED).values("media_id")
    due = list(
        MediaItem.objects.filter(
            id__in=library,
            primary_provider__in=enabled,
            detail_refresh_due_at__lte=timezone.now(),
        )
        .exclude(primary_provider_id="")
        .order_by("detail_refresh_due_at", "id")[:limit]
    )
    for media in due:
        observed_updated_at = media.updated_at
        try:
            # The stored due time picked this item, so fetch it even if a fresh check disagrees (it
            # would otherwise stay due forever), and skip the cache so an old copy is not re-stamped.
            enrich_media_for_detail(media, force=True)
        except Exception:
            # Push an item that keeps failing back by the retry delay so it cannot hold the queue.
            logger.exception("Detail refresh failed for media %s", media.pk)
            # An atomic detail update may have rolled back after changing the instance.
            # Retain its original revision so a concurrent save still wins.
            try:
                mark_detail_refresh_failed(media.pk, observed_updated_at)
            except (MediaDetailConflict, MediaItem.DoesNotExist):
                pass
    return len(due)
