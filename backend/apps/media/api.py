import json
import math
from datetime import date, datetime, time, timedelta
from decimal import Decimal
from typing import Any

import httpx
from django.conf import settings
from django.core.cache import cache
from django.core.exceptions import ValidationError
from django.core.validators import URLValidator
from django.db import transaction
from django.db.models import Count, F, Max
from django.db.models.functions import TruncDate
from django.http import Http404
from django.shortcuts import get_object_or_404
from django.utils import timezone
from ninja import Router, Schema
from ninja.errors import HttpError
from ninja.security import django_auth

from apps.core.models import get_user_preferences
from apps.providers.cache_policy import metadata_refresh_ttl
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
from .structures import get_or_refresh_structure, refresh_structure_snapshot

router = Router(tags=["media"])
ALLOWED_MEDIA_TYPES = {value for value, _ in MediaItem.MediaType.choices}
MAX_QUERY_LENGTH = 200
MAX_PROGRESS = 10_000_000
MAX_REPEATS = 10_000
MAX_NOTES_LENGTH = 20_000
MAX_RAW_METADATA_BYTES = 500_000
MAX_URL_LENGTH = 2048
MAX_SEASON_EPISODES = 1000
STATS_ACTIVITY_DAYS = 371
AUTOMATED_ACTIVITY_SOURCES = {"metadata_sync", "metadata_refresh"}
ACTIVE_BROADCAST_STATUSES = {
    "AIRING",
    "CURRENTLY_AIRING",
    "ONGOING",
    "RELEASING",
    "RETURNING_SERIES",
}
http_url_validator = URLValidator(schemes=["http", "https"])


class CharacterOut(Schema):
    name: str
    role: str
    image_url: str
    voice_actor_name: str
    voice_actor_image_url: str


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


class ProgressAdjustmentIn(Schema):
    delta: int


class AddLibraryItemIn(Schema):
    provider_key: str
    provider_id: str
    media_type: str
    title: str
    subtitle: str = ""
    year: int | None = None
    poster_url: str = ""
    external_url: str = ""
    total: int | None = None
    raw: dict[str, Any] | None = None
    status: str = TrackingEntry.Status.PLANNED
    progress: float = 0
    score: float | None = None
    repeats: int = 1
    started_on: date | None = None
    finished_on: date | None = None
    started_on_unknown: bool = False
    finished_on_unknown: bool = False
    notes: str = ""


class TrackingEntryCreateIn(Schema):
    status: str = TrackingEntry.Status.PLANNED
    progress: float = 0
    total: int | None = None
    score: float | None = None
    repeats: int = 1
    started_on: date | None = None
    finished_on: date | None = None
    started_on_unknown: bool = False
    finished_on_unknown: bool = False
    notes: str = ""


class TrackingEntryPatchIn(Schema):
    status: str | None = None
    progress: float | None = None
    total: int | None = None
    score: float | None = None
    repeats: int | None = None
    started_on: date | None = None
    finished_on: date | None = None
    started_on_unknown: bool | None = None
    finished_on_unknown: bool | None = None
    notes: str | None = None


TRACKED_ACTIVITY_FIELDS = (
    "status",
    "progress",
    "total",
    "score",
    "repeats",
    "started_on",
    "finished_on",
    "started_on_unknown",
    "finished_on_unknown",
    "notes",
)
ACTIVITY_KIND_BY_FIELD = {field: f"{field}_changed" for field in TRACKED_ACTIVITY_FIELDS}


def first_int(*values: Any) -> int | None:
    for value in values:
        if value in (None, ""):
            continue
        try:
            return int(value)
        except (TypeError, ValueError):
            continue
    return None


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


def activity_value(value: Any) -> Any:
    if isinstance(value, Decimal):
        return float(value)
    if isinstance(value, (date, datetime)):
        return value.isoformat()
    return value


def tracking_snapshot(entry: TrackingEntry) -> dict[str, Any]:
    return {
        "status": entry.status,
        "progress": activity_value(entry.progress),
        "total": entry.total,
        "score": activity_value(entry.score),
        "repeats": entry.repeats,
        "playthrough": entry.playthrough,
        "started_on": activity_value(entry.started_on),
        "finished_on": activity_value(entry.finished_on),
        "started_on_unknown": entry.started_on_unknown,
        "finished_on_unknown": entry.finished_on_unknown,
        "notes": entry.notes,
    }


def record_created_event(entry: TrackingEntry) -> None:
    TrackingEvent.objects.create(
        entry=entry,
        kind="created",
        payload={
            "field": "tracking",
            "from": None,
            "to": tracking_snapshot(entry),
            "source": "create",
        },
    )


def record_change_events(
    entry: TrackingEntry,
    before: dict[str, Any],
    *,
    source: str,
    extra_by_field: dict[str, dict[str, Any]] | None = None,
) -> None:
    after = tracking_snapshot(entry)
    events = []
    for field in TRACKED_ACTIVITY_FIELDS:
        if before[field] == after[field]:
            continue
        payload = {
            "field": field,
            "from": before[field],
            "to": after[field],
            "source": source,
        }
        if extra_by_field and field in extra_by_field:
            payload.update(extra_by_field[field])
        events.append(
            TrackingEvent(
                entry=entry,
                kind=ACTIVITY_KIND_BY_FIELD[field],
                payload=payload,
            )
        )
    if events:
        TrackingEvent.objects.bulk_create(events)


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


def validate_status(status: str) -> str:
    allowed = {choice for choice, _ in TrackingEntry.Status.choices}
    if status not in allowed:
        raise HttpError(400, "Invalid tracking status")
    return status


def normalize_score(score: float | None) -> Decimal | None:
    if score is None:
        return None
    if not math.isfinite(score) or score < 0 or score > 10:
        raise HttpError(400, "Score must be between 0 and 10")
    return Decimal(str(score)).quantize(Decimal("0.1"))


def normalize_progress(progress: float | Decimal, total: int | None) -> Decimal:
    if not math.isfinite(float(progress)):
        raise HttpError(400, "Progress must be a finite number")
    value = Decimal(str(progress)).quantize(Decimal("0.1"))
    value = min(max(value, Decimal("0")), Decimal(MAX_PROGRESS))
    if total is not None:
        return min(value, Decimal(total))
    return value


def normalize_total(total: int | None) -> int | None:
    if total is None:
        return None
    if total < 0 or total > MAX_PROGRESS:
        raise HttpError(400, f"Total must be between 0 and {MAX_PROGRESS}")
    return total


def normalize_notes(notes: str) -> str:
    if len(notes) > MAX_NOTES_LENGTH:
        raise HttpError(400, f"Notes cannot exceed {MAX_NOTES_LENGTH} characters")
    return notes


def normalize_optional_url(value: str, label: str) -> str:
    value = value.strip()
    if not value:
        return ""
    if len(value) > MAX_URL_LENGTH:
        raise HttpError(400, f"{label} is too long")
    try:
        http_url_validator(value)
    except ValidationError as exc:
        raise HttpError(400, f"Invalid {label.lower()}") from exc
    return value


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


def validate_date_range(started_on: date | None, finished_on: date | None) -> None:
    if started_on and finished_on and started_on > finished_on:
        raise HttpError(400, "Start date cannot be after finish date")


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


def fill_completed_episode_watches(entry: TrackingEntry) -> int:
    if (
        entry.season_number is None
        or entry.status != TrackingEntry.Status.COMPLETED
        or entry.total is None
        or entry.total < 1
        or entry.total > MAX_SEASON_EPISODES
    ):
        return 0
    existing_numbers = set(entry.episode_watches.values_list("episode_number", flat=True))
    missing = [
        EpisodeWatch(
            entry=entry,
            episode_number=episode_number,
            watched_at=None,
            watched_at_unknown=True,
        )
        for episode_number in range(1, entry.total + 1)
        if episode_number not in existing_numbers
    ]
    if missing:
        EpisodeWatch.objects.bulk_create(missing, batch_size=250)
    return len(missing)


def fill_progress_episode_watches(entry: TrackingEntry) -> int:
    if (
        entry.media.media_type != MediaItem.MediaType.TV
        or entry.season_number is None
        or entry.status == TrackingEntry.Status.COMPLETED
        or entry.progress < 1
    ):
        return 0
    progress = min(int(entry.progress), MAX_SEASON_EPISODES)
    existing_numbers = set(entry.episode_watches.values_list("episode_number", flat=True))
    missing = [
        EpisodeWatch(
            entry=entry,
            episode_number=episode_number,
            watched_at=None,
            watched_at_unknown=True,
        )
        for episode_number in range(1, progress + 1)
        if episode_number not in existing_numbers
    ]
    if missing:
        EpisodeWatch.objects.bulk_create(missing, batch_size=250)
    return len(missing)


def reconcile_episode_watches_with_progress(
    entry: TrackingEntry,
    previous_progress: Decimal,
    next_progress: Decimal,
) -> None:
    if entry.media.media_type != MediaItem.MediaType.TV or entry.season_number is None:
        return
    previous_episode = max(int(previous_progress), 0)
    next_episode = max(int(next_progress), 0)
    if next_episode > previous_episode:
        watched_at = timezone.now()
        existing_numbers = set(
            entry.episode_watches.filter(
                episode_number__gt=previous_episode,
                episode_number__lte=next_episode,
            ).values_list("episode_number", flat=True)
        )
        unknown_by_number = {
            watch.episode_number: watch
            for watch in entry.episode_watches.select_for_update().filter(
                episode_number__gt=previous_episode,
                episode_number__lte=next_episode,
                watched_at_unknown=True,
            ).order_by("episode_number", "id")
        }
        to_create = []
        for episode_number in range(previous_episode + 1, next_episode + 1):
            unknown = unknown_by_number.get(episode_number)
            if unknown is not None:
                unknown.watched_at = watched_at
                unknown.watched_at_unknown = False
                unknown.save(update_fields=["watched_at", "watched_at_unknown", "updated_at"])
            elif episode_number not in existing_numbers:
                to_create.append(
                    EpisodeWatch(
                        entry=entry,
                        episode_number=episode_number,
                        watched_at=watched_at,
                        watched_at_unknown=False,
                    )
                )
        if to_create:
            EpisodeWatch.objects.bulk_create(to_create, batch_size=250)
    elif next_episode < previous_episode:
        entry.episode_watches.filter(episode_number__gt=next_episode).delete()


def create_tracking_entry(
    user,
    media: MediaItem,
    payload: TrackingEntryCreateIn | AddLibraryItemIn,
    *,
    parent_entry: TrackingEntry | None = None,
    season_number: int | None = None,
    season_title: str = "",
    season_poster_url: str = "",
    season_total: int | None = None,
) -> TrackingEntry:
    # A media-row lock serializes playthrough allocation for every user/media pair.
    # The database uniqueness constraint remains the final invariant.
    media = MediaItem.objects.select_for_update().get(id=media.id)
    playthrough = (
        TrackingEntry.objects.filter(user=user, media=media, season_number=season_number).aggregate(value=Max("playthrough"))["value"] or 0
    ) + 1
    total = normalize_total(season_total if season_number is not None else payload.total)
    status = validate_status(payload.status)
    started_on = payload.started_on
    finished_on = payload.finished_on
    started_on_unknown = payload.started_on_unknown
    finished_on_unknown = payload.finished_on_unknown
    if started_on_unknown:
        started_on = None
    if finished_on_unknown:
        finished_on = None
    preferences = get_user_preferences(user)
    if (
        status == TrackingEntry.Status.IN_PROGRESS
        and preferences.set_started_on_progress
        and started_on is None
        and not started_on_unknown
    ):
        started_on = timezone.localdate()
    if (
        status == TrackingEntry.Status.COMPLETED
        and preferences.set_finished_on_complete
        and finished_on is None
        and not finished_on_unknown
    ):
        finished_on = timezone.localdate()
    validate_date_range(started_on, finished_on)
    progress = normalize_progress(payload.progress, total)
    if status == TrackingEntry.Status.COMPLETED and total is not None:
        progress = total
    entry = TrackingEntry.objects.create(
        user=user,
        media=media,
        parent_entry=parent_entry,
        season_number=season_number,
        season_title=season_title[:255],
        season_poster_url=season_poster_url,
        playthrough=playthrough,
        status=status,
        progress=progress,
        total=total,
        score=normalize_score(payload.score),
        repeats=min(max(payload.repeats, 1), MAX_REPEATS),
        started_on=started_on,
        finished_on=finished_on,
        started_on_unknown=started_on_unknown,
        finished_on_unknown=finished_on_unknown,
        notes=normalize_notes(payload.notes),
    )
    record_created_event(entry)
    fill_completed_episode_watches(entry)
    fill_progress_episode_watches(entry)
    return entry


def tv_season_groups(media: MediaItem) -> list[dict[str, Any]]:
    try:
        structure = get_or_refresh_structure(media)
    except (ProviderSearchError, httpx.HTTPError, ValueError, TypeError):
        return []
    groups = structure.get("groups", [])
    return [group for group in groups if isinstance(group, dict) and (first_int(group.get("number")) or 0) > 0]


def set_synced_status(entry: TrackingEntry, status: str, *, source: str) -> None:
    if entry.status == status:
        return
    before = tracking_snapshot(entry)
    entry.status = status
    preferences = get_user_preferences(entry.user)
    if (
        status == TrackingEntry.Status.IN_PROGRESS
        and preferences.set_started_on_progress
        and entry.started_on is None
        and not entry.started_on_unknown
    ):
        entry.started_on = timezone.localdate()
    if (
        status == TrackingEntry.Status.COMPLETED
        and preferences.set_finished_on_complete
        and entry.finished_on is None
        and not entry.finished_on_unknown
    ):
        entry.finished_on = timezone.localdate()
    if status == TrackingEntry.Status.COMPLETED and entry.total is not None:
        entry.progress = entry.total
    entry.save(update_fields=["status", "progress", "started_on", "finished_on", "updated_at"])
    record_change_events(entry, before, source=source)
    fill_completed_episode_watches(entry)


def create_synced_season_entry(
    parent: TrackingEntry,
    group: dict[str, Any],
    status: str,
    *,
    source: str,
) -> TrackingEntry:
    season_number = first_int(group.get("number"))
    if season_number is None:
        raise ValueError("Season number is required")
    entry = create_tracking_entry(
        parent.user,
        parent.media,
        TrackingEntryCreateIn(status=status),
        parent_entry=parent,
        season_number=season_number,
        season_title=str(group.get("title") or f"시즌 {season_number}"),
        season_poster_url=normalize_optional_url(str(group.get("poster_url") or ""), "Season poster URL"),
        season_total=first_int(group.get("item_count")),
    )
    event = entry.events.filter(kind="created").order_by("-id").first()
    if event is not None:
        event.payload = {**event.payload, "source": source}
        event.save(update_fields=["payload"])
    return entry


def normalize_watched_at(value: datetime | None) -> datetime:
    watched_at = value or timezone.now()
    if timezone.is_naive(watched_at):
        watched_at = timezone.make_aware(watched_at, timezone.get_current_timezone())
    return watched_at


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


def latest_season_entry(parent: TrackingEntry, season_number: int) -> TrackingEntry | None:
    return (
        TrackingEntry.objects.select_for_update()
        .filter(user=parent.user, media=parent.media, season_number=season_number)
        .order_by("-playthrough", "-id")
        .first()
    )


def ensure_episode_season_entry(parent: TrackingEntry, season_number: int) -> TrackingEntry:
    entry = latest_season_entry(parent, season_number)
    if entry is not None:
        return entry
    group = next(
        (item for item in tv_season_groups(parent.media) if first_int(item.get("number")) == season_number),
        None,
    ) or {}
    normalized_group = {
        "number": season_number,
        "title": group.get("title") or f"시즌 {season_number}",
        "poster_url": group.get("poster_url") or "",
        "item_count": group.get("item_count"),
    }
    if parent.season_entries.exists():
        return create_tv_parent_with_season(
            parent,
            normalized_group,
            TrackingEntryCreateIn(status=TrackingEntry.Status.IN_PROGRESS),
            source="episode_watch",
        )
    return create_synced_season_entry(
        parent,
        normalized_group,
        TrackingEntry.Status.IN_PROGRESS,
        source="episode_watch",
    )


def sync_entry_from_episode_watches(entry: TrackingEntry, *, source: str, resume: bool) -> None:
    before = tracking_snapshot(entry)
    progress = entry.episode_watches.aggregate(value=Max("episode_number"))["value"] or 0
    entry.progress = normalize_progress(progress, entry.total)
    if progress == 0:
        if entry.status in {TrackingEntry.Status.IN_PROGRESS, TrackingEntry.Status.COMPLETED}:
            entry.status = TrackingEntry.Status.PLANNED
    elif entry.total is not None and progress >= entry.total:
        entry.status = TrackingEntry.Status.COMPLETED
    elif resume or entry.status == TrackingEntry.Status.COMPLETED:
        entry.status = TrackingEntry.Status.IN_PROGRESS

    preferences = get_user_preferences(entry.user)
    dated_watches = entry.episode_watches.filter(watched_at__isnull=False)
    watched_at = dated_watches.order_by("watched_at").values_list("watched_at", flat=True).first()
    if (
        watched_at
        and preferences.set_started_on_progress
        and entry.started_on is None
        and not entry.started_on_unknown
    ):
        entry.started_on = timezone.localtime(watched_at).date()
    latest_watched_at = dated_watches.order_by("-watched_at").values_list("watched_at", flat=True).first()
    if (
        entry.status == TrackingEntry.Status.COMPLETED
        and latest_watched_at
        and preferences.set_finished_on_complete
        and entry.finished_on is None
        and not entry.finished_on_unknown
    ):
        entry.finished_on = timezone.localtime(latest_watched_at).date()
    entry.save()
    record_change_events(entry, before, source=source)
    fill_completed_episode_watches(entry)
    sync_tv_parent_from_seasons(entry.user, entry.media, source=source)


def latest_tv_season_entries(user, media: MediaItem) -> dict[int, TrackingEntry]:
    latest: dict[int, TrackingEntry] = {}
    entries = (
        TrackingEntry.objects.select_for_update()
        .filter(user=user, media=media, season_number__isnull=False)
        .order_by("season_number", "-playthrough", "-id")
    )
    for entry in entries:
        if entry.season_number not in latest:
            latest[entry.season_number] = entry
    return latest


def tv_season_entries_for_parent(parent: TrackingEntry) -> dict[int, TrackingEntry]:
    return {
        entry.season_number: entry
        for entry in TrackingEntry.objects.select_for_update().filter(
            parent_entry=parent,
            season_number__isnull=False,
        )
    }


def released_tv_season_numbers(media: MediaItem) -> set[int]:
    today = timezone.localdate().isoformat()
    return {
        season_number
        for group in tv_season_groups(media)
        if (season_number := first_int(group.get("number"))) is not None
        and (
            (group.get("release_date") and str(group["release_date"]) <= today)
            or (not group.get("release_date") and (first_int(group.get("item_count")) or 0) > 0)
        )
    }


TV_PARENT_MIRRORED_FIELDS = (
    "status",
    "progress",
    "total",
    "score",
    "repeats",
    "started_on",
    "finished_on",
    "started_on_unknown",
    "finished_on_unknown",
    "notes",
)


def mirror_tv_season_to_parent(season: TrackingEntry, *, source: str) -> None:
    parent = season.parent_entry
    if parent is None:
        return
    before = tracking_snapshot(parent)
    changed_fields = []
    for field in TV_PARENT_MIRRORED_FIELDS:
        value = getattr(season, field)
        if getattr(parent, field) == value:
            continue
        setattr(parent, field, value)
        changed_fields.append(field)
    if not changed_fields:
        return
    parent.save(update_fields=[*changed_fields, "updated_at"])
    record_change_events(parent, before, source=f"season_{source}")


def sync_tv_parent_from_seasons(user, media: MediaItem, *, source: str) -> None:
    if media.media_type != MediaItem.MediaType.TV:
        return
    season_entries = (
        TrackingEntry.objects.select_for_update()
        .select_related("parent_entry")
        .filter(
            user=user,
            media=media,
            season_number__isnull=False,
            parent_entry__isnull=False,
        )
    )
    for entry in season_entries:
        mirror_tv_season_to_parent(entry, source=source)


def sync_parent_status_to_active_season(parent: TrackingEntry, status: str) -> None:
    if parent.media.media_type != MediaItem.MediaType.TV or parent.season_number is not None:
        return
    seasons = tv_season_entries_for_parent(parent)
    if not seasons:
        groups = tv_season_groups(parent.media)
        group = next((group for group in groups if first_int(group.get("number")) == 1), None)
        if group is None:
            return
        active = create_synced_season_entry(parent, group, status, source="parent_status_sync")
    else:
        active = seasons[min(seasons)]
    set_synced_status(active, status, source="parent_status_sync")


def active_tv_season_for_progress(parent: TrackingEntry, delta: int) -> TrackingEntry | None:
    """Return the season that a TV parent's quick progress control should update."""
    seasons = tv_season_entries_for_parent(parent)
    ordered = [seasons[number] for number in sorted(seasons)]
    eligible = [
        entry
        for entry in ordered
        if entry.status not in {TrackingEntry.Status.COMPLETED, TrackingEntry.Status.DROPPED}
    ]
    if delta < 0:
        eligible = [entry for entry in eligible if entry.progress > 0]

    for status in (
        TrackingEntry.Status.IN_PROGRESS,
        TrackingEntry.Status.PAUSED,
        TrackingEntry.Status.PLANNED,
    ):
        active = next((entry for entry in eligible if entry.status == status), None)
        if active is not None:
            return active

    if delta < 0 or seasons:
        return None

    released_numbers = released_tv_season_numbers(parent.media)
    next_group = next(
        (
            group
            for group in sorted(tv_season_groups(parent.media), key=lambda item: first_int(item.get("number")) or 0)
            if first_int(group.get("number")) in released_numbers
        ),
        None,
    )
    if next_group is None:
        return None
    return create_synced_season_entry(
        parent,
        next_group,
        TrackingEntry.Status.IN_PROGRESS,
        source="parent_progress_adjustment",
    )


def apply_parent_tv_completion(parent: TrackingEntry, status: str) -> int:
    if parent.media.media_type != MediaItem.MediaType.TV or parent.season_number is not None:
        return 0
    preferences = get_user_preferences(parent.user)
    if status != TrackingEntry.Status.COMPLETED or not preferences.complete_all_tv_seasons:
        return 0

    groups = tv_season_groups(parent.media)
    today = timezone.localdate().isoformat()
    targets = [
        group
        for group in groups
        if (
            (group.get("release_date") and str(group["release_date"]) <= today)
            or (not group.get("release_date") and (first_int(group.get("item_count")) or 0) > 0)
        )
    ]

    synced_count = 0
    latest = latest_tv_season_entries(parent.user, parent.media)
    for group in targets:
        season_number = first_int(group.get("number"))
        existing = latest.get(season_number)
        if existing is None:
            if parent.season_entries.exists():
                create_tv_parent_with_season(
                    parent,
                    group,
                    TrackingEntryCreateIn(status=status),
                    source="parent_status_sync",
                )
            else:
                create_synced_season_entry(parent, group, status, source="parent_status_sync")
            synced_count += 1
        elif existing.status != status:
            set_synced_status(existing, status, source="parent_status_sync")
            synced_count += 1
    sync_tv_parent_from_seasons(parent.user, parent.media, source="parent_status_sync")
    return synced_count


def create_initial_tv_season(
    parent: TrackingEntry,
    payload: AddLibraryItemIn,
    groups: list[dict[str, Any]] | None = None,
) -> None:
    if parent.media.media_type != MediaItem.MediaType.TV:
        return
    season_groups = groups if groups is not None else tv_season_groups(parent.media)
    group = next((item for item in season_groups if first_int(item.get("number")) == 1), None)
    if group is None:
        return
    create_tracking_entry(
        parent.user,
        parent.media,
        payload,
        parent_entry=parent,
        season_number=1,
        season_title=str(group.get("title") or "시즌 1"),
        season_poster_url=normalize_optional_url(str(group.get("poster_url") or ""), "Season poster URL"),
        season_total=first_int(group.get("item_count")),
    )
    sync_tv_parent_from_seasons(parent.user, parent.media, source="initial_season_created")


def create_tv_parent_with_season(
    template: TrackingEntry,
    group: dict[str, Any],
    payload: TrackingEntryCreateIn,
    *,
    source: str,
) -> TrackingEntry:
    season_number = first_int(group.get("number"))
    if season_number is None:
        raise ValueError("Season number is required")
    parent = create_tracking_entry(
        template.user,
        template.media,
        payload,
    )
    season = create_tracking_entry(
        template.user,
        template.media,
        payload,
        parent_entry=parent,
        season_number=season_number,
        season_title=str(group.get("title") or f"시즌 {season_number}"),
        season_poster_url=normalize_optional_url(str(group.get("poster_url") or ""), "Season poster URL"),
        season_total=first_int(group.get("item_count")),
    )
    event = parent.events.filter(kind="created").order_by("-id").first()
    if event is not None:
        event.payload = {**event.payload, "source": source}
        event.save(update_fields=["payload"])
    sync_tv_parent_from_seasons(template.user, template.media, source=source)
    return season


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
@transaction.atomic
def create_library_tracking(request, entry_id: int, payload: TrackingEntryCreateIn):
    source_entry = get_object_or_404(
        TrackingEntry.objects.select_for_update().select_related("media"),
        id=entry_id,
        user=request.user,
    )
    if source_entry.media.media_type == MediaItem.MediaType.TV and source_entry.season_number is None:
        raise HttpError(400, "TV 시청 기록은 시즌을 선택해서 추가해 주세요")
    if source_entry.media.media_type == MediaItem.MediaType.TV:
        template = source_entry.parent_entry or (
            TrackingEntry.objects.select_for_update()
            .filter(
                user=request.user,
                media=source_entry.media,
                season_number__isnull=True,
            )
            .order_by("-playthrough", "-id")
            .first()
        )
        if template is None:
            raise HttpError(409, "시즌 기록을 연결할 상위 기록이 없습니다")
        return entry_payload(
            create_tv_parent_with_season(
                template,
                {
                    "number": source_entry.season_number,
                    "title": source_entry.season_title,
                    "poster_url": source_entry.season_poster_url,
                    "item_count": source_entry.total,
                },
                payload,
                source="season_tracking_created",
            )
        )
    entry = create_tracking_entry(
        request.user,
        source_entry.media,
        payload,
        season_number=source_entry.season_number,
        season_title=source_entry.season_title,
        season_poster_url=source_entry.season_poster_url,
        season_total=source_entry.total,
    )
    sync_entry_total(entry)
    return entry_payload(entry)


@router.post("/library/{entry_id}/seasons/{season_number}/trackings", response=LibraryItemOut, auth=django_auth)
@transaction.atomic
def create_tv_season_tracking(request, entry_id: int, season_number: int, payload: TrackingEntryCreateIn):
    parent_entry = get_object_or_404(
        TrackingEntry.objects.select_for_update().select_related("media"),
        id=entry_id,
        user=request.user,
        season_number__isnull=True,
        media__media_type=MediaItem.MediaType.TV,
    )
    if season_number < 0:
        raise HttpError(400, "Invalid season number")
    try:
        structure = get_or_refresh_structure(parent_entry.media)
    except (ProviderSearchError, httpx.HTTPError, ValueError, TypeError) as exc:
        raise HttpError(502, "시즌 정보를 불러오지 못했습니다") from exc
    group = next(
        (item for item in structure.get("groups", []) if str(item.get("id")) == str(season_number)),
        None,
    )
    if group is None:
        raise HttpError(404, "시즌을 찾지 못했습니다")
    entry = create_tv_parent_with_season(
        parent_entry,
        group,
        payload,
        source="season_tracking_created",
    )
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
@transaction.atomic
def adjust_library_progress(request, entry_id: int, payload: ProgressAdjustmentIn):
    if payload.delta not in {-1, 1}:
        raise HttpError(400, "Progress delta must be either -1 or 1")
    entry = get_object_or_404(
        TrackingEntry.objects.select_for_update().select_related("media"),
        id=entry_id,
        user=request.user,
    )
    target = entry
    is_tv_parent = entry.media.media_type == MediaItem.MediaType.TV and entry.season_number is None
    if is_tv_parent:
        target = active_tv_season_for_progress(entry, payload.delta)
        if target is None:
            return entry_payload(entry)

    before = tracking_snapshot(target)
    next_progress = normalize_progress(target.progress + payload.delta, target.total)
    if target.status == TrackingEntry.Status.COMPLETED and target.total is not None:
        next_progress = target.total
    if next_progress != target.progress:
        target.progress = next_progress
        target.save(update_fields=["progress", "updated_at"])
        reconcile_episode_watches_with_progress(target, before["progress"], next_progress)
        record_change_events(
            target,
            before,
            source="progress_adjustment",
            extra_by_field={
                "progress": {
                    "requested_delta": payload.delta,
                    "applied_delta": float(next_progress) - float(before["progress"]),
                }
            },
        )
        if target.media.media_type == MediaItem.MediaType.TV and target.season_number is not None:
            sync_entry_from_episode_watches(target, source="progress_adjustment", resume=True)
    if is_tv_parent:
        entry.refresh_from_db()
    return entry_payload(entry)


@router.patch("/library/{entry_id}", response=LibraryItemOut, auth=django_auth)
@transaction.atomic
def update_library_item(request, entry_id: int, payload: TrackingEntryPatchIn):
    requested_entry = get_object_or_404(
        TrackingEntry.objects.select_for_update().select_related("media"),
        id=entry_id,
        user=request.user,
    )
    entry = requested_entry
    if (
        requested_entry.media.media_type == MediaItem.MediaType.TV
        and requested_entry.season_number is None
    ):
        attached_season = (
            TrackingEntry.objects.select_for_update()
            .select_related("media")
            .filter(parent_entry=requested_entry, season_number__isnull=False)
            .first()
        )
        if attached_season is not None:
            entry = attached_season
    before = tracking_snapshot(entry)
    payload_data = payload.dict(exclude_unset=True)
    for field in ("progress", "repeats", "started_on_unknown", "finished_on_unknown", "notes"):
        if field in payload_data and payload_data[field] is None:
            raise HttpError(400, f"{field} cannot be null")
    previous_status = entry.status
    if "status" in payload_data:
        entry.status = validate_status(payload_data["status"])
    if "progress" in payload_data:
        entry.progress = normalize_progress(payload_data["progress"], entry.total)
    if "total" in payload_data:
        entry.total = normalize_total(payload_data["total"])
    if "score" in payload_data:
        entry.score = normalize_score(payload_data["score"])
    if "repeats" in payload_data:
        entry.repeats = min(max(payload_data["repeats"], 1), MAX_REPEATS)
    if "started_on" in payload_data:
        entry.started_on = payload_data["started_on"]
        if entry.started_on is not None:
            entry.started_on_unknown = False
    if "finished_on" in payload_data:
        entry.finished_on = payload_data["finished_on"]
        if entry.finished_on is not None:
            entry.finished_on_unknown = False
    if "started_on_unknown" in payload_data:
        entry.started_on_unknown = payload_data["started_on_unknown"]
        if entry.started_on_unknown:
            entry.started_on = None
    if "finished_on_unknown" in payload_data:
        entry.finished_on_unknown = payload_data["finished_on_unknown"]
        if entry.finished_on_unknown:
            entry.finished_on = None
    if "notes" in payload_data:
        entry.notes = normalize_notes(payload_data["notes"])
    if entry.status != previous_status:
        preferences = get_user_preferences(request.user)
        if (
            entry.status == TrackingEntry.Status.IN_PROGRESS
            and preferences.set_started_on_progress
            and entry.started_on is None
            and not entry.started_on_unknown
        ):
            entry.started_on = timezone.localdate()
        if (
            entry.status == TrackingEntry.Status.COMPLETED
            and preferences.set_finished_on_complete
            and entry.finished_on is None
            and not entry.finished_on_unknown
        ):
            entry.finished_on = timezone.localdate()
    if entry.status == TrackingEntry.Status.COMPLETED and entry.total is not None:
        entry.progress = entry.total
    entry.progress = normalize_progress(entry.progress, entry.total)
    validate_date_range(entry.started_on, entry.finished_on)
    entry.save()
    record_change_events(entry, before, source="patch")
    if "progress" in payload_data and payload_data.get("status") != TrackingEntry.Status.COMPLETED:
        requested_progress = normalize_progress(payload_data["progress"], entry.total)
        reconcile_episode_watches_with_progress(entry, before["progress"], requested_progress)
        if entry.media.media_type == MediaItem.MediaType.TV and entry.season_number is not None:
            sync_entry_from_episode_watches(entry, source="progress_patch", resume=False)
    fill_completed_episode_watches(entry)
    synced_season_count = 0
    if entry.status != previous_status and requested_entry.season_number is None:
        preferences = get_user_preferences(request.user)
        if entry.status == TrackingEntry.Status.COMPLETED and preferences.complete_all_tv_seasons:
            synced_season_count = apply_parent_tv_completion(requested_entry, entry.status)
        else:
            sync_parent_status_to_active_season(requested_entry, entry.status)
    elif entry.status != previous_status:
        synced_season_count = apply_parent_tv_completion(entry, entry.status)
    if entry.season_number is not None:
        sync_tv_parent_from_seasons(entry.user, entry.media, source="status_patch")
    response_entry = requested_entry if requested_entry.id != entry.id else entry
    response_entry.refresh_from_db()
    return {**entry_payload(response_entry), "synced_season_count": synced_season_count}


@router.delete("/library/{entry_id}", response=DeleteResponseOut, auth=django_auth)
@transaction.atomic
def delete_library_item(request, entry_id: int):
    entry = get_object_or_404(
        TrackingEntry.objects.select_for_update().select_related("media"),
        id=entry_id,
        user=request.user,
    )
    user = entry.user
    media = entry.media
    was_season = entry.season_number is not None
    parent_entry_id = entry.parent_entry_id
    if media.media_type == MediaItem.MediaType.TV and entry.season_number is None:
        entry.delete()
        return {"ok": True}
    entry.delete()
    if was_season and parent_entry_id is not None:
        TrackingEntry.objects.filter(
            id=parent_entry_id,
            user=user,
            media=media,
            season_number__isnull=True,
        ).delete()
    return {"ok": True}
