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
from ninja import Router, Schema
from ninja.errors import HttpError
from ninja.security import django_auth

from apps.core.models import get_user_preferences
from apps.providers.cache_policy import metadata_refresh_ttl
from apps.providers.characters import CharacterDetailNotFound, fetch_character_detail
from apps.providers.models import ProviderConfig
from apps.providers.normalization import canonical_total, clean_localized_title, normalize_metadata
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

from .images import (
    ImageCacheError,
    ImageSourceError,
    clear_proxy_image_cache,
    is_proxy_image_url,
    media_image_url,
    normalize_remote_image_url,
    promote_media_images,
    public_image_payload,
    public_image_url,
    season_image_url,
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


class CharacterOut(Schema):
    provider_id: str = ""
    name: str
    role: str
    image_url: str
    voice_actor_id: str = ""
    voice_actor_name: str
    voice_actor_image_url: str
    voice_actor_language: str = ""
    credit_id: str = ""
    episode_count: int | None = None


class CharacterPersonOut(Schema):
    name: str
    native_name: str
    image_url: str
    description: str
    language: str
    gender: str
    birth_date: str
    death_date: str
    age: str
    home_town: str
    blood_type: str
    occupations: list[str]
    years_active: str
    external_url: str


class CharacterAppearanceOut(Schema):
    provider_id: str
    title: str
    subtitle: str
    media_type: str
    role: str
    image_url: str
    release_year: int | None
    external_url: str


class CharacterAlternativeNameOut(Schema):
    text: str
    spoiler: bool


class CharacterDetailOut(Schema):
    provider_key: str
    entity_type: str
    name: str
    native_name: str
    alternative_names: list[CharacterAlternativeNameOut]
    role: str
    image_url: str
    description: str
    gender: str
    birth_date: str
    age: str
    height: str
    blood_type: str
    episode_count: int | None
    external_url: str
    performer: CharacterPersonOut | None
    appearances: list[CharacterAppearanceOut]


class NextReleaseOut(Schema):
    season_number: int | None
    episode_number: int
    precision: str
    airs_at: datetime


class LibraryItemOut(Schema):
    id: int
    media_id: int
    slug: str
    title: str
    original_title: str
    media_type: str
    status: str
    progress: float
    total: int | None
    score: float | None
    repeats: int
    playthrough: int
    started_on: date | None
    finished_on: date | None
    started_on_unknown: bool
    finished_on_unknown: bool
    notes: str
    created_at: datetime
    updated_at: datetime
    release_year: int | None
    poster_url: str
    external_url: str
    provider: str
    provider_id: str
    parent_entry_id: int | None
    season_number: int | None
    season_title: str
    season_poster_url: str
    description: str
    backdrop_url: str
    genres: list[str]
    media_format: str
    media_status: str
    source: str
    studios: list[str]
    average_score: float | None
    duration_minutes: int | None
    season: str
    season_year: int | None
    characters: list[CharacterOut]
    release_date: str
    end_date: str
    creators: list[str]
    publishers: list[str]
    platforms: list[str]
    language: str
    isbn: str
    episode_count: int | None
    chapter_count: int | None
    volume_count: int | None
    page_count: int | None
    time_to_beat_hastily_hours: float | None
    time_to_beat_normally_hours: float | None
    time_to_beat_completely_hours: float | None
    time_to_beat_count: int | None
    next_release: NextReleaseOut | None
    progress_unit: str
    synced_season_count: int = 0


class LibrarySummaryOut(Schema):
    id: int
    media_id: int
    slug: str
    title: str
    media_type: str
    status: str
    progress: float
    total: int | None
    score: float | None
    repeats: int
    playthrough: int
    started_on: date | None
    finished_on: date | None
    started_on_unknown: bool
    finished_on_unknown: bool
    created_at: datetime
    updated_at: datetime
    release_year: int | None
    poster_url: str
    provider: str
    provider_id: str
    parent_entry_id: int | None
    season_number: int | None
    season_title: str
    season_poster_url: str
    duration_minutes: int | None
    media_status: str
    release_date: str
    progress_unit: str


class SearchResultOut(Schema):
    provider_key: str
    provider_name: str
    provider_id: str
    media_type: str
    title: str
    subtitle: str
    year: int | None
    poster_url: str
    external_url: str
    total: int | None
    raw: dict[str, Any]
    metadata: dict[str, Any]


class SearchProblemOut(Schema):
    provider_key: str
    provider_name: str
    message: str


class SearchResponseOut(Schema):
    results: list[SearchResultOut]
    problems: list[SearchProblemOut]


class CatalogDetailOut(Schema):
    raw: dict[str, Any]
    metadata: dict[str, Any]


class StructureGroupOut(Schema):
    id: str
    title: str
    number: int | None
    item_count: int | None
    release_date: str
    poster_url: str
    description: str = ""
    end_date: str = ""
    media_status: str = ""
    average_score: float | None = None
    duration_minutes: int | None = None


class StructureItemOut(Schema):
    id: str
    number: int | None
    title: str
    subtitle: str
    description: str
    release_date: str
    image_url: str
    external_url: str
    duration_minutes: int | None


class RelatedMediaOut(Schema):
    id: str
    title: str
    subtitle: str
    relation: str
    media_type: str
    poster_url: str
    external_url: str
    release_year: int | None


class MediaStructureOut(Schema):
    kind: str
    provider: str
    selected_group: str
    groups: list[StructureGroupOut]
    items: list[StructureItemOut]
    related: list[RelatedMediaOut]


class LibraryStructureBatchItemOut(Schema):
    entry_id: int
    structure: MediaStructureOut | None = None
    error: str = ""


class LibraryStructuresOut(Schema):
    results: list[LibraryStructureBatchItemOut]


class DeleteResponseOut(Schema):
    ok: bool


class LibraryDeleteOut(DeleteResponseOut):
    deleted_entry_ids: list[int]


class ReleaseCalendarEventOut(Schema):
    id: int
    entry_id: int
    media_id: int
    slug: str
    title: str
    media_type: str
    status: str
    poster_url: str
    source: str
    kind: str
    season_number: int | None
    episode_number: int | None
    label: str
    precision: str
    airs_at: datetime


class ReleaseCalendarOut(Schema):
    events: list[ReleaseCalendarEventOut]
    stale: bool
    refreshed_at: datetime | None
    eligible_media_count: int


class ReleaseCalendarRefreshOut(Schema):
    media_count: int
    event_count: int
    removed_event_count: int
    refreshed_at: datetime


class TrackingEventOut(Schema):
    id: int
    entry_id: int
    media_id: int
    playthrough: int
    kind: str
    payload: dict[str, Any]
    occurred_at: datetime


class StatsActivityDayOut(Schema):
    date: date
    count: int


class StatsActivityOut(Schema):
    start_date: date
    end_date: date
    total_count: int
    active_days: int
    max_count: int
    days: list[StatsActivityDayOut]


class EpisodeWatchOut(Schema):
    id: int
    entry_id: int
    playthrough: int
    season_number: int
    episode_number: int
    provider_episode_id: str
    watched_at: datetime | None
    watched_at_unknown: bool
    created_at: datetime


class EpisodeWatchCreateIn(Schema):
    episode_number: int
    provider_episode_id: str = ""
    watched_at: datetime | None = None


class EpisodeWatchPatchIn(Schema):
    watched_at: datetime | None
    watched_at_unknown: bool = False


def metadata_from_media(media: MediaItem) -> dict[str, Any]:
    metadata = media.metadata or {}
    raw = metadata.get("raw") if isinstance(metadata.get("raw"), dict) else {}
    normalized = metadata.get("normalized") if isinstance(metadata.get("normalized"), dict) else {}
    return normalize_metadata(media.primary_provider, media.media_type, raw, normalized)


def summary_metadata_from_media(media: MediaItem) -> dict[str, Any]:
    metadata = media.metadata or {}
    normalized = metadata.get("normalized")
    if isinstance(normalized, dict):
        return normalized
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
    if media.primary_provider not in {"anilist", "tmdb", "open-library", "igdb"}:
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
    metadata = media.metadata or {}
    raw = metadata.get("raw") if isinstance(metadata.get("raw"), dict) else {}
    merged_raw = {**raw, **detail}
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
        edition = detail.get("_edition") if isinstance(detail.get("_edition"), dict) else {}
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

    update_fields = ["metadata", "updated_at"]
    if poster_url:
        media.poster_url = poster_url
        update_fields.append("poster_url")
    if title:
        media.title = title
        update_fields.append("title")
    if original_title:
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


def next_release_payload(entry: TrackingEntry, metadata: dict[str, Any]) -> dict[str, Any] | None:
    if entry.media.media_type not in {MediaItem.MediaType.TV, MediaItem.MediaType.ANIME}:
        return None
    status = str(metadata.get("media_status") or "").strip().upper().replace(" ", "_").replace("-", "_")
    if status not in ACTIVE_BROADCAST_STATUSES:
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
    return {
        "season_number": event.season_number,
        "episode_number": event.episode_number,
        "precision": event.precision,
        "airs_at": event.airs_at,
    }


def entry_payload(entry: TrackingEntry) -> dict:
    media = entry.media
    metadata = media.metadata or {}
    source_metadata = metadata_from_media(media)
    media_metadata = public_image_payload(source_metadata)
    next_release = next_release_payload(entry, source_metadata)
    if source_metadata.get("backdrop_url"):
        media_metadata["backdrop_url"] = media_image_url(
            media.id,
            "backdrop",
            str(source_metadata["backdrop_url"]),
        )
    return {
        "id": entry.id,
        "media_id": entry.media_id,
        "slug": media.slug,
        "title": clean_localized_title(media.title, media.original_title) if media.primary_provider == "tmdb" else media.title,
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
        "poster_url": media_image_url(media.id, "poster", media.poster_url),
        "external_url": str(metadata.get("external_url") or ""),
        "provider": media.primary_provider,
        "provider_id": media.primary_provider_id,
        "parent_entry_id": entry.parent_entry_id,
        "season_number": entry.season_number,
        "season_title": entry.season_title,
        "season_poster_url": season_image_url(media.id, entry.season_number, entry.season_poster_url),
        "next_release": next_release,
        **media_metadata,
    }


def library_summary_payload(entry: TrackingEntry, source_metadata: dict[str, Any] | None = None) -> dict[str, Any]:
    media = entry.media
    metadata = source_metadata if source_metadata is not None else metadata_from_media(media)
    return {
        "id": entry.id,
        "media_id": entry.media_id,
        "slug": media.slug,
        "title": clean_localized_title(media.title, media.original_title) if media.primary_provider == "tmdb" else media.title,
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
        "poster_url": media_image_url(media.id, "poster", media.poster_url),
        "provider": media.primary_provider,
        "provider_id": media.primary_provider_id,
        "parent_entry_id": entry.parent_entry_id,
        "season_number": entry.season_number,
        "season_title": entry.season_title,
        "season_poster_url": season_image_url(media.id, entry.season_number, entry.season_poster_url),
        "duration_minutes": first_int(metadata.get("duration_minutes")),
        "media_status": str(metadata.get("media_status") or ""),
        "release_date": str(metadata.get("release_date") or ""),
        "progress_unit": str(metadata.get("progress_unit") or "item"),
    }


def release_calendar_event_payload(event: ReleaseEvent, entry: TrackingEntry) -> dict[str, Any]:
    media = event.media
    return {
        "id": event.id,
        "entry_id": entry.id,
        "media_id": media.id,
        "slug": media.slug,
        "title": media.title,
        "media_type": media.media_type,
        "status": entry.status,
        "poster_url": media_image_url(media.id, "poster", media.poster_url),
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


def enforce_search_rate_limit(user_id: int) -> None:
    key = f"media-search-rate:{user_id}"
    try:
        if cache.add(key, 1, timeout=60):
            return
        requests = cache.incr(key)
        if requests > settings.PLOT_SEARCH_REQUESTS_PER_MINUTE:
            raise HttpError(429, "Search rate limit exceeded")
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


@router.get("/calendar", response=ReleaseCalendarOut, auth=django_auth)
def release_calendar(request, start: date, end: date):
    if start >= end:
        raise HttpError(400, "캘린더 종료일은 시작일보다 뒤여야 합니다")
    if end - start > timedelta(days=370):
        raise HttpError(400, "캘린더는 최대 370일 범위로 조회할 수 있습니다")

    entries = latest_calendar_entries(request.user)
    stale, refreshed_at = release_schedule_freshness(entries)
    if not entries:
        return {
            "events": [],
            "stale": False,
            "refreshed_at": None,
            "eligible_media_count": 0,
        }

    start_at = timezone.make_aware(datetime.combine(start, time.min))
    end_at = timezone.make_aware(datetime.combine(end, time.min))
    events = list(
        ReleaseEvent.objects.filter(
            media_id__in=entries,
            airs_at__gte=start_at,
            airs_at__lt=end_at,
        )
        .select_related("media")
    )
    events = _deduplicate_release_calendar_events(events)
    return {
        "events": [release_calendar_event_payload(event, entries[event.media_id]) for event in events],
        "stale": stale,
        "refreshed_at": refreshed_at,
        "eligible_media_count": len(entries),
    }


@router.post("/calendar/refresh", response=ReleaseCalendarRefreshOut, auth=django_auth)
def refresh_release_calendar(request):
    try:
        result = refresh_release_events_for_user(request.user)
    except ReleaseScheduleError as exc:
        raise HttpError(502, str(exc)) from exc
    return {
        "media_count": result.media_count,
        "event_count": result.event_count,
        "removed_event_count": result.removed_event_count,
        "refreshed_at": result.refreshed_at,
    }


@router.get("/library", response=list[LibrarySummaryOut], auth=django_auth)
def library(request):
    entries = (
        TrackingEntry.objects.filter(user=request.user)
        .select_related("media")
        .order_by("media__title", "playthrough", "id")
    )
    metadata_by_media: dict[int, dict[str, Any]] = {}
    payloads = []
    for entry in entries:
        if entry.media_id not in metadata_by_media:
            metadata_by_media[entry.media_id] = summary_metadata_from_media(entry.media)
        source_metadata = metadata_by_media[entry.media_id]
        payloads.append(library_summary_payload(entry, source_metadata))
    return payloads


@router.get("/library/structures", response=LibraryStructuresOut, auth=django_auth)
def library_structures(request, entry_ids: str):
    try:
        requested_ids = list(dict.fromkeys(int(value) for value in entry_ids.split(",") if value.strip()))
    except ValueError as exc:
        raise HttpError(400, "Invalid library entry IDs") from exc
    if not requested_ids or len(requested_ids) > 100 or any(entry_id < 1 for entry_id in requested_ids):
        raise HttpError(400, "Between 1 and 100 library entry IDs are required")

    entries = {
        entry.id: entry
        for entry in TrackingEntry.objects.filter(id__in=requested_ids, user=request.user).select_related("media")
    }
    snapshots_by_media_id = {
        snapshot.media_id: snapshot.payload
        for snapshot in MediaStructureSnapshot.objects.filter(
            media_id__in={entry.media_id for entry in entries.values()},
            group_key="",
        )
    }
    results = []
    for entry_id in requested_ids:
        entry = entries.get(entry_id)
        if entry is None:
            results.append({"entry_id": entry_id, "error": "작품을 찾지 못했습니다"})
            continue
        structure = snapshots_by_media_id.get(entry.media_id)
        if not isinstance(structure, dict):
            structure = empty_structure(entry.media.primary_provider)
        summary = {**structure, "items": [], "related": []}
        results.append({"entry_id": entry_id, "structure": public_image_payload(summary)})
    return {"results": results}


@router.get("/library/by-slug/{media_type}/{slug}", response=LibraryItemOut, auth=django_auth)
def library_detail_by_slug(request, media_type: str, slug: str):
    if media_type not in ALLOWED_MEDIA_TYPES:
        raise HttpError(404, "Library item not found")
    entry = (
        TrackingEntry.objects.select_related("media")
        .filter(
            media__media_type=media_type,
            media__slug=slug[:280],
            user=request.user,
            season_number__isnull=True,
        )
        .order_by("-playthrough", "-id")
        .first()
    )
    if entry is None:
        raise Http404("Library item not found")
    enrich_media_for_detail(entry.media)
    sync_entry_total(entry)
    return entry_payload(entry)


@router.get("/library/{entry_id}", response=LibraryItemOut, auth=django_auth)
def library_detail(request, entry_id: int):
    entry = get_object_or_404(
        TrackingEntry.objects.select_related("media"),
        id=entry_id,
        user=request.user,
    )
    enrich_media_for_detail(entry.media)
    sync_entry_total(entry)
    return entry_payload(entry)


@router.get("/library/{entry_id}/structure", response=MediaStructureOut, auth=django_auth)
def library_structure(request, entry_id: int, group: str = ""):
    entry = get_object_or_404(
        TrackingEntry.objects.select_related("media"),
        id=entry_id,
        user=request.user,
    )
    try:
        return structure_payload(entry, group)
    except (ProviderSearchError, httpx.HTTPError, ValueError, TypeError) as exc:
        raise HttpError(502, "작품의 시리즈 정보를 불러오지 못했습니다") from exc


@router.post("/library/{entry_id}/refresh", response=LibraryItemOut, auth=django_auth)
@transaction.atomic
def refresh_library_item(request, entry_id: int):
    entry = get_object_or_404(
        TrackingEntry.objects.select_for_update().select_related("media"),
        id=entry_id,
        user=request.user,
    )
    media = entry.media
    previous_total = canonical_total(media.media_type, metadata_from_media(media))
    try:
        detail = fetch_provider_detail(
            media.primary_provider,
            media.primary_provider_id,
            media.media_type,
            force=True,
        )
    except (ProviderSearchError, httpx.HTTPError, ValueError, TypeError) as exc:
        raise HttpError(502, "작품 정보를 새로 받아오지 못했습니다") from exc
    if not detail:
        raise HttpError(400, "이 제공자는 작품 정보 새로 고침을 지원하지 않습니다")
    update_media_from_detail(media, detail)
    try:
        refresh_structure_snapshot(media, clear_group_snapshots=True)
    except (ProviderSearchError, httpx.HTTPError, ValueError, TypeError) as exc:
        raise HttpError(502, "작품 구조 정보를 새로 받아오지 못했습니다") from exc
    next_total = canonical_total(media.media_type, metadata_from_media(media))
    if next_total is not None:
        user_entries = TrackingEntry.objects.select_for_update().filter(
            user=request.user,
            media=media,
            season_number__isnull=True,
        )
        for user_entry in user_entries:
            if user_entry.total is not None and user_entry.total != previous_total:
                continue
            before = tracking_snapshot(user_entry)
            user_entry.total = next_total
            user_entry.progress = (
                next_total
                if user_entry.status == TrackingEntry.Status.COMPLETED
                else normalize_progress(user_entry.progress, next_total)
            )
            user_entry.save(update_fields=["total", "progress", "updated_at"])
            record_change_events(user_entry, before, source="metadata_refresh")
        entry.refresh_from_db()
    sync_entry_total(entry)
    return entry_payload(entry)


@router.get("/search", response=SearchResponseOut, auth=django_auth)
def search(request, query: str, media_type: str | None = None):
    query = normalize_search_query(query)
    if not query or len(query) > MAX_QUERY_LENGTH:
        raise HttpError(400, f"Query must be between 1 and {MAX_QUERY_LENGTH} characters")
    if media_type is not None and media_type not in ALLOWED_MEDIA_TYPES:
        raise HttpError(400, "Invalid media type")
    enforce_search_rate_limit(request.user.id)
    results, problems = search_enabled_providers(
        query,
        media_type,
        cache_namespace=search_cache_namespace(request.user.id),
        search_sources=get_user_preferences(request.user).search_sources,
    )
    return {
        "results": [
            {
                **result.__dict__,
                "poster_url": public_image_url(result.poster_url),
                "metadata": public_image_payload(
                    normalize_metadata(result.provider_key, result.media_type, result.raw)
                ),
            }
            for result in results
        ],
        "problems": [problem.__dict__ for problem in problems],
    }


@router.delete("/search/cache", response=DeleteResponseOut, auth=django_auth)
def clear_search_cache(request):
    try:
        invalidate_search_cache(request.user.id)
        if request.user.is_staff:
            clear_proxy_image_cache()
    except SearchCacheRateLimitError as exc:
        raise HttpError(429, "검색 캐시는 60초에 한 번만 삭제할 수 있습니다") from exc
    except SearchCacheError as exc:
        raise HttpError(503, "검색 캐시를 삭제하지 못했습니다") from exc
    except ImageCacheError as exc:
        raise HttpError(503, "이미지 캐시를 삭제하지 못했습니다") from exc
    return {"ok": True}


@router.get("/characters/detail", response=CharacterDetailOut, auth=django_auth)
def character_detail(
    request,
    provider_key: str,
    media_id: str,
    media_type: str,
    character_name: str,
    entity_id: str = "",
    role: str = "",
    credit_id: str = "",
    episode_count: int | None = None,
):
    if media_type not in ALLOWED_MEDIA_TYPES:
        raise HttpError(400, "Invalid media type")
    if not character_name.strip() or len(character_name) > 200:
        raise HttpError(400, "Invalid character name")
    if len(media_id) > 120 or any(len(value) > 120 for value in (entity_id, credit_id)):
        raise HttpError(400, "Invalid character identifier")
    try:
        detail = fetch_character_detail(
            provider_key,
            entity_id=entity_id,
            media_id=media_id,
            media_type=media_type,
            character_name=character_name.strip(),
            role=role[:40],
            credit_id=credit_id,
            episode_count=episode_count,
        )
    except CharacterDetailNotFound as exc:
        raise HttpError(404, "캐릭터 상세 정보를 찾지 못했습니다") from exc
    except (ProviderSearchError, httpx.HTTPError, ValueError, TypeError) as exc:
        raise HttpError(502, "캐릭터 상세 정보를 불러오지 못했습니다") from exc
    return public_image_payload(detail)


@router.get("/catalog/detail", response=CatalogDetailOut, auth=django_auth)
def catalog_detail(request, provider_key: str, provider_id: str, media_type: str):
    if media_type not in ALLOWED_MEDIA_TYPES:
        raise HttpError(400, "Invalid media type")
    provider = ProviderConfig.objects.filter(provider_key=provider_key, enabled=True).first()
    if not provider or media_type not in provider.media_types:
        raise HttpError(404, "Provider item not found")
    try:
        raw = fetch_provider_detail(provider_key, provider_id[:120], media_type)
    except (ProviderSearchError, httpx.HTTPError, ValueError, TypeError) as exc:
        raise HttpError(502, "작품 상세 정보를 불러오지 못했습니다") from exc
    return {
        "raw": raw,
        "metadata": public_image_payload(normalize_metadata(provider_key, media_type, raw)),
    }


@router.get("/catalog/structure", response=MediaStructureOut, auth=django_auth)
def catalog_structure(request, provider_key: str, provider_id: str, media_type: str, group: str = ""):
    if media_type not in ALLOWED_MEDIA_TYPES:
        raise HttpError(400, "Invalid media type")
    provider = ProviderConfig.objects.filter(provider_key=provider_key, enabled=True).first()
    if not provider or media_type not in provider.media_types:
        raise HttpError(404, "Provider item not found")
    try:
        structure = fetch_provider_structure(
            provider_key,
            provider_id[:120],
            media_type,
            group=group[:40],
        )
    except (ProviderSearchError, httpx.HTTPError, ValueError, TypeError) as exc:
        raise HttpError(502, "작품 구성 정보를 불러오지 못했습니다") from exc
    return public_image_payload(structure)


@router.post("/library", response=LibraryItemOut, auth=django_auth)
@transaction.atomic
def add_to_library(request, payload: AddLibraryItemIn):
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
    initial_tv_groups: list[dict[str, Any]] | None = None
    if media.media_type == MediaItem.MediaType.TV:
        try:
            structure = get_or_refresh_structure(media)
            initial_tv_groups = [item for item in structure.get("groups", []) if isinstance(item, dict)]
        except (ProviderSearchError, httpx.HTTPError, ValueError, TypeError):
            initial_tv_groups = []
    entry = create_tracking_entry(request.user, media, payload)
    sync_entry_total(entry)
    create_initial_tv_season(entry, payload, initial_tv_groups)
    poster_source = media.poster_url
    backdrop_source = str(metadata_from_media(media).get("backdrop_url") or "")
    transaction.on_commit(
        lambda media_id=media.id, poster=poster_source, backdrop=backdrop_source: promote_media_images(
            media_id,
            poster,
            backdrop,
        )
    )
    return entry_payload(entry)


@router.post("/library/{entry_id}/trackings", response=LibraryItemOut, auth=django_auth)
def create_library_tracking(request, entry_id: int, payload: TrackingEntryCreateIn):
    entry = tracking.create_library_tracking(request.user, entry_id, payload)
    sync_entry_total(entry)
    return entry_payload(entry)


@router.post("/library/{entry_id}/seasons/{season_number}/trackings", response=LibraryItemOut, auth=django_auth)
def create_tv_season_tracking(request, entry_id: int, season_number: int, payload: TrackingEntryCreateIn):
    entry = tracking.create_tv_season_tracking(request.user, entry_id, season_number, payload)
    return entry_payload(entry)


@router.get(
    "/library/{entry_id}/seasons/{season_number}/episode-watches",
    response=list[EpisodeWatchOut],
    auth=django_auth,
)
def episode_watches(request, entry_id: int, season_number: int):
    parent = get_object_or_404(
        TrackingEntry,
        id=entry_id,
        user=request.user,
        season_number__isnull=True,
        media__media_type=MediaItem.MediaType.TV,
    )
    if season_number < 1:
        raise HttpError(400, "Invalid season number")
    watches = EpisodeWatch.objects.filter(
        entry__user=request.user,
        entry__media=parent.media,
        entry__season_number=season_number,
    ).select_related("entry").order_by(F("watched_at").desc(nulls_last=True), "-id")
    return [episode_watch_payload(watch) for watch in watches]


@router.post(
    "/library/{entry_id}/seasons/{season_number}/episode-watches",
    response=EpisodeWatchOut,
    auth=django_auth,
)
@transaction.atomic
def create_episode_watch(request, entry_id: int, season_number: int, payload: EpisodeWatchCreateIn):
    parent = get_object_or_404(
        TrackingEntry.objects.select_for_update().select_related("media"),
        id=entry_id,
        user=request.user,
        season_number__isnull=True,
        media__media_type=MediaItem.MediaType.TV,
    )
    if season_number < 1 or payload.episode_number < 1:
        raise HttpError(400, "Invalid episode number")
    provider_episode_id = payload.provider_episode_id.strip()
    if len(provider_episode_id) > 120:
        raise HttpError(400, "Episode provider ID is too long")
    entry = ensure_episode_season_entry(parent, season_number)
    watch = (
        EpisodeWatch.objects.select_for_update()
        .filter(entry=entry, episode_number=payload.episode_number, watched_at_unknown=True)
        .order_by("id")
        .first()
    )
    if watch is None:
        watch = EpisodeWatch.objects.create(
            entry=entry,
            episode_number=payload.episode_number,
            provider_episode_id=provider_episode_id,
            watched_at=normalize_watched_at(payload.watched_at),
            watched_at_unknown=False,
        )
    else:
        watch.provider_episode_id = provider_episode_id or watch.provider_episode_id
        watch.watched_at = normalize_watched_at(payload.watched_at)
        watch.watched_at_unknown = False
        watch.save(update_fields=["provider_episode_id", "watched_at", "watched_at_unknown", "updated_at"])
    sync_entry_from_episode_watches(entry, source="episode_watch", resume=True)
    return episode_watch_payload(watch)


@router.patch("/episode-watches/{watch_id}", response=EpisodeWatchOut, auth=django_auth)
@transaction.atomic
def update_episode_watch(request, watch_id: int, payload: EpisodeWatchPatchIn):
    watch = get_object_or_404(
        EpisodeWatch.objects.select_for_update().select_related("entry__media"),
        id=watch_id,
        entry__user=request.user,
    )
    entry = TrackingEntry.objects.select_for_update().select_related("media").get(id=watch.entry_id)
    watch.watched_at_unknown = payload.watched_at_unknown or payload.watched_at is None
    watch.watched_at = None if watch.watched_at_unknown else normalize_watched_at(payload.watched_at)
    watch.save(update_fields=["watched_at", "watched_at_unknown", "updated_at"])
    sync_entry_from_episode_watches(entry, source="episode_watch_update", resume=False)
    return episode_watch_payload(watch)


@router.delete("/episode-watches/{watch_id}", response=DeleteResponseOut, auth=django_auth)
@transaction.atomic
def delete_episode_watch(request, watch_id: int):
    watch = get_object_or_404(
        EpisodeWatch.objects.select_for_update().select_related("entry"),
        id=watch_id,
        entry__user=request.user,
    )
    entry = TrackingEntry.objects.select_for_update().get(id=watch.entry_id)
    watch.delete()
    sync_entry_from_episode_watches(entry, source="episode_watch_delete", resume=False)
    return {"ok": True}


@router.post("/items/{media_id}/trackings", response=LibraryItemOut, auth=django_auth)
@transaction.atomic
def create_media_tracking(request, media_id: int, payload: TrackingEntryCreateIn):
    media = get_object_or_404(MediaItem.objects.select_for_update(), id=media_id)
    if media.media_type == MediaItem.MediaType.TV:
        raise HttpError(400, "TV 시청 기록은 시즌을 선택해서 추가해 주세요")
    entry = create_tracking_entry(request.user, media, payload)
    sync_entry_total(entry)
    return entry_payload(entry)


@router.get("/items/{media_id}/trackings", response=list[LibraryItemOut], auth=django_auth)
def media_trackings(request, media_id: int):
    get_object_or_404(MediaItem, id=media_id)
    entries = (
        TrackingEntry.objects.filter(user=request.user, media_id=media_id)
        .select_related("media")
        .order_by("playthrough", "id")
    )
    return [entry_payload(entry) for entry in entries]


@router.get("/library/{entry_id}/events", response=list[TrackingEventOut], auth=django_auth)
def library_events(request, entry_id: int, limit: int = 100):
    entry = get_object_or_404(TrackingEntry, id=entry_id, user=request.user)
    if limit < 1 or limit > 200:
        raise HttpError(400, "Limit must be between 1 and 200")
    events = TrackingEvent.objects.filter(entry=entry).select_related("entry")[:limit]
    return [tracking_event_payload(event) for event in events]


@router.get("/items/{media_id}/events", response=list[TrackingEventOut], auth=django_auth)
def media_events(request, media_id: int, limit: int = 100):
    get_object_or_404(MediaItem, id=media_id)
    if limit < 1 or limit > 200:
        raise HttpError(400, "Limit must be between 1 and 200")
    events = (
        TrackingEvent.objects.filter(entry__user=request.user, entry__media_id=media_id)
        .select_related("entry")[:limit]
    )
    return [tracking_event_payload(event) for event in events]


@router.get("/stats/activity", response=StatsActivityOut, auth=django_auth)
def stats_activity(request):
    current_timezone = timezone.get_current_timezone()
    end_date = timezone.localdate()
    start_date = end_date - timedelta(days=STATS_ACTIVITY_DAYS - 1)
    start_at = timezone.make_aware(datetime.combine(start_date, time.min), current_timezone)
    end_at = timezone.make_aware(datetime.combine(end_date + timedelta(days=1), time.min), current_timezone)
    rows = (
        TrackingEvent.objects.filter(
            entry__user=request.user,
            occurred_at__gte=start_at,
            occurred_at__lt=end_at,
        )
        .exclude(payload__source__in=AUTOMATED_ACTIVITY_SOURCES)
        .annotate(day=TruncDate("occurred_at", tzinfo=current_timezone))
        .values("day")
        .annotate(count=Count("id"))
        .order_by("day")
    )
    counts = {row["day"]: row["count"] for row in rows}
    days = [
        {"date": start_date + timedelta(days=offset), "count": counts.get(start_date + timedelta(days=offset), 0)}
        for offset in range(STATS_ACTIVITY_DAYS)
    ]
    nonzero_counts = [day["count"] for day in days if day["count"] > 0]
    return {
        "start_date": start_date,
        "end_date": end_date,
        "total_count": sum(nonzero_counts),
        "active_days": len(nonzero_counts),
        "max_count": max(nonzero_counts, default=0),
        "days": days,
    }


@router.delete("/events/{event_id}", response=DeleteResponseOut, auth=django_auth)
@transaction.atomic
def delete_tracking_event(request, event_id: int):
    event = get_object_or_404(
        TrackingEvent.objects.select_for_update(),
        id=event_id,
        entry__user=request.user,
    )
    event.delete()
    return {"ok": True}


@router.post("/library/{entry_id}/progress", response=LibraryItemOut, auth=django_auth)
def adjust_library_progress(request, entry_id: int, payload: ProgressAdjustmentIn):
    entry = tracking.adjust_library_progress(request.user, entry_id, payload)
    return entry_payload(entry)


@router.patch("/library/{entry_id}", response=LibraryItemOut, auth=django_auth)
def update_library_item(request, entry_id: int, payload: TrackingEntryPatchIn):
    entry, synced_count = tracking.update_library_item(request.user, entry_id, payload)
    return {**entry_payload(entry), "synced_season_count": synced_count}


@router.delete("/library/{entry_id}", response=LibraryDeleteOut, auth=django_auth)
def delete_library_item(request, entry_id: int):
    return {"ok": True, "deleted_entry_ids": tracking.delete_library_item(request.user, entry_id)}
