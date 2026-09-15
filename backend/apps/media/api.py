import json
from datetime import date, datetime, time, timedelta
from typing import Any

import httpx
from django.conf import settings
from django.core.cache import cache
from django.db import transaction
from django.db.models import Count, F
from django.db.models.functions import TruncDate
from django.http import Http404
from django.shortcuts import get_object_or_404
from django.utils import timezone
from ninja import Router
from ninja.errors import HttpError
from ninja.security import django_auth

from apps.core.models import get_user_preferences
from apps.providers.cache_policy import metadata_refresh_ttl
from apps.providers.characters import CharacterDetailNotFound, fetch_character_detail
from apps.providers.models import ProviderConfig
from apps.providers.normalization import canonical_total, clean_localized_title, national_library_creators, normalize_metadata
from apps.providers.search import (
    ProviderSearchError,
    SearchCacheError,
    SearchCacheRateLimitError,
    fetch_provider_detail,
    invalidate_search_cache,
    normalize_search_query,
    search_cache_namespace,
    search_enabled_providers,
)
from apps.providers.structure import empty_structure, fetch_provider_structure

from .api_schemas import (
    CatalogDetailOut,
    CharacterAlternativeNameOut,
    CharacterAppearanceOut,
    CharacterDetailOut,
    CharacterOut,
    CharacterPersonOut,
    DeleteResponseOut,
    EpisodeWatchCreateIn,
    EpisodeWatchOut,
    EpisodeWatchPatchIn,
    LibraryDeleteOut,
    LibraryItemOut,
    LibraryStructureBatchItemOut,
    LibraryStructuresOut,
    LibrarySummaryOut,
    MediaStructureOut,
    NextReleaseOut,
    RelatedMediaOut,
    ReleaseCalendarEventOut,
    ReleaseCalendarOut,
    ReleaseCalendarRefreshOut,
    SearchProblemOut,
    SearchResponseOut,
    SearchResultOut,
    StatsActivityDayOut,
    StatsActivityOut,
    StructureGroupOut,
    StructureItemOut,
    TimelineOut,
    TrackingEventOut,
)
from .images import (
    ImageCacheError,
    ImageSourceError,
    clear_proxy_image_cache,
    custom_artwork_image_url,
    ensure_custom_artwork_point_color,
    ensure_media_point_color,
    is_proxy_image_url,
    media_image_url,
    normalize_remote_image_url,
    promote_media_images,
    public_image_payload,
    public_image_url,
    season_image_url,
    source_revision,
    unwrap_proxy_image_url,
)
from .models import (
    EpisodeWatch,
    MediaExternalId,
    MediaItem,
    MediaStructureSnapshot,
    ReleaseEvent,
    TrackingEntry,
    TrackingEvent,
    UserMediaArtwork,
)
from .releases import (
    ReleaseScheduleError,
    latest_calendar_entries,
    refresh_release_events_for_user,
    release_schedule_freshness,
)
from . import tracking
from .tracking_schemas import AddLibraryItemIn, TrackingEntryCreateIn, TrackingEntryPatchIn, ProgressAdjustmentIn
from .tracking import (
    first_int,
    activity_value,
    tracking_snapshot,
    record_change_events,
    normalize_progress,
    normalize_optional_url,
    create_tracking_entry,
    normalize_watched_at,
    ensure_episode_season_entry,
    sync_entry_from_episode_watches,
    create_initial_tv_season,
)
from .structures import get_or_refresh_structure, refresh_structure_snapshot

router = Router(tags=["media"])
ALLOWED_MEDIA_TYPES = {value for value, _ in MediaItem.MediaType.choices}
MAX_QUERY_LENGTH = 200
MAX_RAW_METADATA_BYTES = 500_000
STATS_ACTIVITY_DAYS = 371
AUTOMATED_ACTIVITY_SOURCES = {"metadata_sync", "metadata_refresh"}
ACTIVE_BROADCAST_STATUSES = {
    "AIRING",
    "CURRENTLY_AIRING",
    "ONGOING",
    "RELEASING",
    "RETURNING_SERIES",
}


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
        detail = fetch_provider_detail(media.primary_provider, media.primary_provider_id, media.media_type)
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


def _has_active_broadcast_status(metadata: dict[str, Any]) -> bool:
    status = str(metadata.get("media_status") or "").strip().upper().replace(" ", "_").replace("-", "_")
    return status in ACTIVE_BROADCAST_STATUSES


def next_release_payload(entry: TrackingEntry, metadata: dict[str, Any]) -> dict[str, Any] | None:
    if entry.media.media_type not in {MediaItem.MediaType.TV, MediaItem.MediaType.ANIME}:
        return None
    if not _has_active_broadcast_status(metadata):
        return None

    events = ReleaseEvent.objects.filter(
        media_id=entry.media_id,
        kind=ReleaseEvent.Kind.EPISODE,
        airs_at__gte=timezone.now(),
    )
    if entry.season_number is not None:
        events = events.filter(season_number=entry.season_number)
    event = events.order_by("airs_at", "id").first()
    if event is None:
        return None
    return _next_release_event_payload(event)


def _next_release_event_payload(event: ReleaseEvent) -> dict[str, Any]:
    return {
        "season_number": event.season_number,
        "episode_number": event.episode_number,
        "precision": event.precision,
        "airs_at": event.airs_at,
    }


def next_release_payload_map(
    entries: list[TrackingEntry],
    metadata_by_media: dict[int, dict[str, Any]],
) -> dict[int, dict[str, Any]]:
    eligible = [
        entry
        for entry in entries
        if entry.status == TrackingEntry.Status.IN_PROGRESS
        and entry.season_number is None
        and entry.media.media_type in {MediaItem.MediaType.TV, MediaItem.MediaType.ANIME}
        and _has_active_broadcast_status(metadata_by_media.get(entry.media_id, {}))
    ]
    if not eligible:
        return {}

    first_by_media: dict[int, ReleaseEvent] = {}
    events = ReleaseEvent.objects.filter(
        media_id__in={entry.media_id for entry in eligible},
        kind=ReleaseEvent.Kind.EPISODE,
        airs_at__gte=timezone.now(),
    ).order_by("airs_at", "id")
    for event in events:
        first_by_media.setdefault(event.media_id, event)

    return {
        entry.id: _next_release_event_payload(first_by_media[entry.media_id])
        for entry in eligible
        if entry.media_id in first_by_media
    }


_ARTWORK_UNSET = object()


def user_artwork_map(user_id: int, media_ids) -> dict[int, UserMediaArtwork]:
    return {
        artwork.media_id: artwork
        for artwork in UserMediaArtwork.objects.filter(user_id=user_id, media_id__in=set(media_ids))
    }


def _entry_artwork(entry: TrackingEntry, artwork):
    if artwork is not _ARTWORK_UNSET:
        return artwork
    return UserMediaArtwork.objects.filter(user_id=entry.user_id, media_id=entry.media_id).first()


def _stored_media_point_color(media: MediaItem, kind: str, source_url: str) -> str:
    try:
        source = unwrap_proxy_image_url(source_url)
    except ImageSourceError:
        return ""
    revision_field = f"{kind}_point_color_revision"
    if getattr(media, revision_field) != source_revision(source):
        return ""
    return getattr(media, f"{kind}_point_color")


def _resolved_artwork(
    entry: TrackingEntry,
    source_metadata: dict[str, Any],
    artwork,
) -> tuple[str, str, str]:
    media = entry.media
    poster_url = media_image_url(media.id, "poster", media.poster_url)
    backdrop_source = str(source_metadata.get("backdrop_url") or "")
    backdrop_url = media_image_url(media.id, "backdrop", backdrop_source) if backdrop_source else ""
    poster_point_color = _stored_media_point_color(media, "poster", media.poster_url)
    backdrop_point_color = _stored_media_point_color(media, "backdrop", backdrop_source)
    custom_poster = False
    custom_backdrop = False
    if artwork is not None:
        if artwork.poster_revision:
            poster_url = custom_artwork_image_url(media.id, "poster", artwork.poster_revision)
            custom_poster = bool(poster_url)
        if artwork.backdrop_revision:
            backdrop_url = custom_artwork_image_url(media.id, "backdrop", artwork.backdrop_revision)
            custom_backdrop = bool(backdrop_url)
    if poster_url:
        if custom_poster:
            point_color = artwork.poster_point_color
        else:
            point_color = poster_point_color
    elif backdrop_url:
        if custom_backdrop:
            point_color = artwork.backdrop_point_color
        else:
            point_color = backdrop_point_color
    else:
        point_color = ""
    return poster_url, backdrop_url, point_color


def ensure_entry_artwork_point_color(entry: TrackingEntry, artwork=_ARTWORK_UNSET):
    artwork = _entry_artwork(entry, artwork)
    if artwork is not None and artwork.poster_revision:
        ensure_custom_artwork_point_color(artwork, "poster")
    elif entry.media.poster_url:
        ensure_media_point_color(entry.media, "poster", entry.media.poster_url)
    else:
        backdrop_source = str(metadata_from_media(entry.media).get("backdrop_url") or "")
        if artwork is not None and artwork.backdrop_revision:
            ensure_custom_artwork_point_color(artwork, "backdrop")
        elif backdrop_source:
            ensure_media_point_color(entry.media, "backdrop", backdrop_source)
    return artwork


def entry_payload(entry: TrackingEntry, artwork=_ARTWORK_UNSET) -> dict:
    media = entry.media
    metadata = media.metadata or {}
    source_metadata = metadata_from_media(media)
    media_metadata = public_image_payload(source_metadata)
    artwork = _entry_artwork(entry, artwork)
    poster_url, backdrop_url, artwork_point_color = _resolved_artwork(
        entry,
        source_metadata,
        artwork,
    )
    default_poster_url = media_image_url(media.id, "poster", media.poster_url)
    default_backdrop_source = str(source_metadata.get("backdrop_url") or "")
    default_backdrop_url = (
        media_image_url(media.id, "backdrop", default_backdrop_source)
        if default_backdrop_source
        else ""
    )
    next_release = next_release_payload(entry, source_metadata)
    media_metadata["backdrop_url"] = backdrop_url
    return {
        "id": entry.id,
        "media_id": entry.media_id,
        "slug": media.slug,
        "title": (
            clean_localized_title(media.title, media.original_title)
            if media.primary_provider == "tmdb"
            else media.title
        ),
        "original_title": media.original_title,
        "media_type": media.media_type,
        "status": entry.status,
        "progress": activity_value(entry.progress),
        "total": entry.total,
        "score": float(entry.score) if entry.score is not None else None,
        "repeats": max(entry.repeats, 1),
        "playthrough": entry.playthrough,
        "started_on": entry.started_on,
        "finished_on": entry.finished_on,
        "started_on_unknown": entry.started_on_unknown,
        "finished_on_unknown": entry.finished_on_unknown,
        "notes": entry.notes,
        "created_at": entry.created_at,
        "updated_at": entry.updated_at,
        "release_year": media.release_year,
        "poster_url": poster_url,
        "default_poster_url": default_poster_url,
        "artwork_point_color": artwork_point_color,
        "external_url": str(metadata.get("external_url") or ""),
        "provider": media.primary_provider,
        "provider_id": media.primary_provider_id,
        "parent_entry_id": entry.parent_entry_id,
        "season_number": entry.season_number,
        "season_title": entry.season_title,
        "season_poster_url": season_image_url(media.id, entry.season_number, entry.season_poster_url),
        "has_custom_poster": bool(artwork and artwork.poster_revision),
        "has_custom_backdrop": bool(artwork and artwork.backdrop_revision),
        "default_backdrop_url": default_backdrop_url,
        "backdrop_focus_x": artwork.backdrop_focus_x if artwork and artwork.backdrop_revision else 0.5,
        "backdrop_focus_y": artwork.backdrop_focus_y if artwork and artwork.backdrop_revision else 0.5,
        "next_release": next_release,
        **media_metadata,
        "library_category": entry.library_category or media_metadata["library_category"],
        "classification_basis": "user" if entry.library_category else media_metadata["classification_basis"],
    }


def library_summary_payload(
    entry: TrackingEntry,
    source_metadata: dict[str, Any] | None = None,
    artwork=_ARTWORK_UNSET,
    *,
    next_release: dict[str, Any] | None = None,
) -> dict[str, Any]:
    media = entry.media
    metadata = source_metadata if source_metadata is not None else metadata_from_media(media)
    artwork = _entry_artwork(entry, artwork)
    poster_url, _, _ = _resolved_artwork(entry, metadata, artwork)
    return {
        "id": entry.id,
        "media_id": entry.media_id,
        "slug": media.slug,
        "title": (
            clean_localized_title(media.title, media.original_title)
            if media.primary_provider == "tmdb"
            else media.title
        ),
        "media_type": media.media_type,
        "status": entry.status,
        "progress": activity_value(entry.progress),
        "total": entry.total,
        "score": float(entry.score) if entry.score is not None else None,
        "repeats": max(entry.repeats, 1),
        "playthrough": entry.playthrough,
        "started_on": entry.started_on,
        "finished_on": entry.finished_on,
        "started_on_unknown": entry.started_on_unknown,
        "finished_on_unknown": entry.finished_on_unknown,
        "created_at": entry.created_at,
        "updated_at": entry.updated_at,
        "release_year": media.release_year,
        "poster_url": poster_url,
        "provider": media.primary_provider,
        "provider_id": media.primary_provider_id,
        "parent_entry_id": entry.parent_entry_id,
        "season_number": entry.season_number,
        "season_title": entry.season_title,
        "season_poster_url": season_image_url(media.id, entry.season_number, entry.season_poster_url),
        "duration_minutes": first_int(metadata.get("duration_minutes")),
        "media_status": str(metadata.get("media_status") or ""),
        "release_date": str(metadata.get("release_date") or ""),
        "next_release": next_release,
        "progress_unit": str(metadata.get("progress_unit") or "item"),
        "library_category": entry.library_category or metadata.get("library_category") or metadata_from_media(media)["library_category"],
    }


def release_calendar_event_payload(event: ReleaseEvent, entry: TrackingEntry, artwork=_ARTWORK_UNSET) -> dict[str, Any]:
    media = event.media
    artwork = _entry_artwork(entry, artwork)
    poster_url, _, _ = _resolved_artwork(entry, summary_metadata_from_media(media), artwork)
    return {
        "id": event.id,
        "entry_id": entry.id,
        "media_id": media.id,
        "slug": media.slug,
        "title": media.title,
        "media_type": media.media_type,
        "status": entry.status,
        "poster_url": poster_url,
        "source": event.source,
        "kind": event.kind,
        "season_number": event.season_number,
        "episode_number": event.episode_number,
        "label": event.label,
        "precision": event.precision,
        "airs_at": event.airs_at,
    }


def _deduplicate_release_calendar_events(events: list[ReleaseEvent]) -> list[ReleaseEvent]:
    selected: dict[tuple[Any, ...], ReleaseEvent] = {}
    for event in events:
        if event.kind == ReleaseEvent.Kind.EPISODE:
            key = (
                event.media_id,
                event.source,
                event.kind,
                event.season_number,
                event.episode_number,
            )
        else:
            key = ("event", event.id)
        previous = selected.get(key)
        if previous is None or (event.updated_at, event.id) > (previous.updated_at, previous.id):
            selected[key] = event

    return sorted(
        selected.values(),
        key=lambda event: (
            event.airs_at,
            event.media.title,
            event.season_number if event.season_number is not None else -1,
            event.episode_number if event.episode_number is not None else -1,
            event.id,
        ),
    )


def tracking_event_payload(event: TrackingEvent) -> dict[str, Any]:
    return {
        "id": event.id,
        "entry_id": event.entry_id,
        "media_id": event.entry.media_id,
        "playthrough": event.entry.playthrough,
        "kind": event.kind,
        "payload": event.payload,
        "occurred_at": event.occurred_at,
    }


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


def enforce_search_rate_limit(user_id: int) -> None:
    # The time window is part of the key: a missing Redis TTL must never leave
    # an account blocked indefinitely. Keep keys longer than their active window
    # so add/incr cannot race with normal expiry within that window.
    now = int(timezone.now().timestamp())
    key = f"media-search-rate:v2:{user_id}:{now // 60}"
    try:
        if cache.add(key, 1, timeout=120):
            return
        requests = cache.incr(key)
        if requests > settings.PLOT_SEARCH_REQUESTS_PER_MINUTE:
            raise HttpError(429, f"검색 요청이 많습니다. {60 - now % 60}초 후 다시 시도해 주세요.")
    except HttpError:
        raise
    except Exception:
        return


def episode_watch_payload(watch: EpisodeWatch) -> dict[str, Any]:
    return {
        "id": watch.id,
        "entry_id": watch.entry_id,
        "playthrough": watch.entry.playthrough,
        "season_number": watch.entry.season_number,
        "episode_number": watch.episode_number,
        "provider_episode_id": watch.provider_episode_id,
        "watched_at": watch.watched_at,
        "watched_at_unknown": watch.watched_at_unknown,
        "created_at": watch.created_at,
    }


def structure_payload(entry: TrackingEntry, group: str = "") -> dict[str, Any]:
    structure = get_or_refresh_structure(entry.media, group)
    return public_image_payload(structure)


from .api_routes import router as routes_router
from .api_routes.artwork import (
    delete_library_artwork,
    update_library_backdrop_focus,
    upload_library_artwork,
)
from .api_routes.calendar import (
    refresh_release_calendar,
    release_calendar,
)
from .api_routes.catalog import (
    catalog_detail,
    catalog_structure,
    character_detail,
    clear_search_cache,
    search,
)
from .api_routes.library import (
    add_to_library,
    library,
    library_detail,
    library_detail_by_slug,
    library_structure,
    library_structures,
    refresh_library_item,
)
from .api_routes.lists import (
    create_media_list,
    delete_media_list,
    media_list_detail,
    media_lists,
    update_media_list,
)
from .api_routes.stats import stats_activity
from .api_routes.timeline import timeline
from .api_routes.tracking import (
    adjust_library_progress,
    create_episode_watch,
    create_library_tracking,
    create_media_tracking,
    create_tv_season_tracking,
    delete_episode_watch,
    delete_library_item,
    delete_tracking_event,
    episode_watches,
    library_events,
    media_events,
    media_trackings,
    update_episode_watch,
    update_library_item,
)

router.add_router("", routes_router)
