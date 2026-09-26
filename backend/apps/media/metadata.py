"""Provider metadata enrichment for persisted media."""

import logging
from typing import Any

import httpx
from django.db import transaction
from django.utils import timezone

from apps.media.media_summary import detail_refresh_due_at, normalized_metadata
from apps.media.models import MediaItem, TrackingEntry
from apps.media.tracking import first_int, normalize_progress, record_change_events, tracking_snapshot
from apps.providers import search as provider_search
from apps.providers.models import ProviderConfig
from apps.providers.normalization import (
    canonical_total,
    clean_localized_title,
    national_library_creators,
    normalize_metadata,
)
from apps.providers.types import ProviderSearchError

logger = logging.getLogger(__name__)


def metadata_from_media(media: MediaItem) -> dict[str, Any]:
    return normalized_metadata(media.primary_provider, media.media_type, media.metadata)


def needs_detail_enrichment(media: MediaItem) -> bool:
    if not media.primary_provider_id:
        return False
    due = detail_refresh_due_at(media.primary_provider, media.media_type, media.metadata)
    return due is not None and due <= timezone.now()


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
    metadata.pop("detail_refresh_failures", None)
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


def enrich_media_for_detail(media: MediaItem, *, force: bool = False) -> bool:
    """Fetch provider details when they are due. `force` skips both the due check and the detail cache.

    Returns True when the stored media changed, since entry totals may have moved with it.
    """
    if not force and not needs_detail_enrichment(media):
        return False
    observed_updated_at = media.updated_at
    try:
        detail = provider_search.fetch_provider_detail(
            media.primary_provider, media.primary_provider_id, media.media_type, force=force,
        )
    except (ProviderSearchError, httpx.HTTPError, ValueError, TypeError):
        detail = {}
    with transaction.atomic():
        stored = MediaItem.objects.select_for_update().filter(pk=media.pk).values_list("updated_at", flat=True)
        if stored.get() != observed_updated_at:
            # Saved elsewhere (e.g. a manual refresh) during the fetch: keep that version, not this stale copy.
            media.refresh_from_db()
            return True
        if not detail:
            mark_detail_refresh_failed(media)
            return False
        previous_total = canonical_total(media.media_type, metadata_from_media(media))
        update_media_from_detail(media, detail)
        reconcile_entry_totals(media, previous_total)
    return True


def reconcile_entry_totals(media: MediaItem, previous_total: int | None, *, user=None) -> None:
    """After a detail refresh, move entries that followed the provider total to the new one.

    Totals a user set themselves (different from the previous provider total) are kept, as are
    season entries. Without `user`, every user's entries for the media are reconciled.
    """
    next_total = canonical_total(media.media_type, metadata_from_media(media))
    if next_total is None:
        return
    with transaction.atomic():
        entries = TrackingEntry.objects.select_for_update().filter(media=media, season_number__isnull=True)
        if user is not None:
            entries = entries.filter(user=user)
        for entry in entries:
            if entry.total is not None and entry.total != previous_total:
                continue
            if entry.total == next_total:
                continue
            before = tracking_snapshot(entry)
            entry.total = next_total
            entry.progress = (
                next_total
                if entry.status == TrackingEntry.Status.COMPLETED
                else normalize_progress(entry.progress, next_total)
            )
            entry.save(update_fields=["total", "progress", "updated_at"])
            record_change_events(entry, before, source="metadata_refresh")


def mark_detail_refresh_failed(media: MediaItem) -> None:
    metadata = media.metadata or {}
    metadata["detail_refresh_failed_at"] = timezone.now().isoformat()
    metadata["detail_refresh_failures"] = (first_int(metadata.get("detail_refresh_failures")) or 0) + 1
    media.metadata = metadata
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
        try:
            # The stored due time picked this item, so fetch it even if a fresh check disagrees (it
            # would otherwise stay due forever), and skip the cache so an old copy is not re-stamped.
            enrich_media_for_detail(media, force=True)
        except Exception:
            # Push an item that keeps failing back by the retry delay so it cannot hold the queue.
            logger.exception("Detail refresh failed for media %s", media.pk)
            # The failed attempt may have changed this copy in memory; mark the stored row instead.
            media.refresh_from_db()
            mark_detail_refresh_failed(media)
    return len(due)
