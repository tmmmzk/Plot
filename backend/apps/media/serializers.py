"""Public response projections for media and tracking records."""

from typing import Any

from django.utils import timezone

from apps.media.artwork_service import _ARTWORK_UNSET, _entry_artwork, _resolved_artwork, user_artwork_map
from apps.media.image_sources import media_image_url, public_image_payload, public_image_url, season_image_url
from apps.media.media_summary import media_summary
from apps.media.metadata import metadata_from_media
from apps.media.models import (
    EpisodeWatch,
    MediaItem,
    ReleaseEvent,
    TrackingEntry,
    TrackingEvent,
)
from apps.media.release_dates import release_day, upcoming_release_q
from apps.media.structures import get_or_refresh_structure
from apps.media.tracking_contract import classification_payload, season_scope_map, tracking_scope_payload
from apps.media.tracking import activity_value, first_int
from apps.providers.normalization import PROGRESS_UNITS, canonical_total, clean_localized_title, normalize_metadata, national_library_creators
from apps.providers.classification import classify
from apps.providers.identity import supports_details
from apps.providers.publication import MISSING, PUBLICATION_TYPES, publication_year_patch
from apps.providers.titles import original_title
from apps.providers.types import ProviderSearchResult


def catalog_result_payload(result: ProviderSearchResult) -> dict:
    metadata = normalize_metadata(result.provider_key, result.media_type, result.raw)
    year = result.year
    if result.media_type in PUBLICATION_TYPES:
        publication = metadata["catalog"].get("publication")
        update = publication_year_patch(publication, publication)
        if update is not MISSING:
            year = update
    # The provider's raw response stays on the server; adding a work fetches its details again.
    fields = {key: value for key, value in result.__dict__.items() if key != "raw"}
    return {
        **fields,
        **classify(result.provider_key, result.media_type, result.raw),
        "original_title": original_title(result.provider_key, result.media_type, result.raw),
        "subtitle": ", ".join(national_library_creators(result.raw.get("AUTHOR") or result.raw.get("author") or result.subtitle)) if result.provider_key == "national-library-korea" else result.subtitle,
        "year": year,
        "total": canonical_total(result.media_type, metadata) if result.media_type in PUBLICATION_TYPES else result.total,
        "poster_url": public_image_url(result.poster_url),
        **catalog_facts(metadata["catalog"], result.media_type),
    }


def _broadcasting(release_status: str) -> bool:
    """A series that is airing or still to air has episodes to show; one that ended or paused does not."""
    return release_status in {"ongoing", "upcoming"}


def next_release_payload(entry: TrackingEntry, release_status: str) -> dict[str, Any] | None:
    if entry.media.media_type not in {MediaItem.MediaType.TV, MediaItem.MediaType.ANIME}:
        return None
    if not _broadcasting(release_status):
        return None

    events = ReleaseEvent.objects.filter(
        upcoming_release_q(timezone.now()),
        media_id=entry.media_id,
        kind=ReleaseEvent.Kind.EPISODE,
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
        "release_date": release_day(event),
    }


def next_release_payload_map(
    entries: list[TrackingEntry],
    metadata_by_media: dict[int, dict[str, Any]],
) -> dict[int, dict[str, Any]]:
    eligible = [
        entry
        for entry in entries
        if entry.status in {TrackingEntry.Status.IN_PROGRESS, TrackingEntry.Status.PLANNED}
        and entry.season_number is None
        and entry.media.media_type in {MediaItem.MediaType.TV, MediaItem.MediaType.ANIME}
        and _broadcasting(metadata_by_media.get(entry.media_id, {}).get("release_status", ""))
    ]
    if not eligible:
        return {}

    first_by_media: dict[int, ReleaseEvent] = {}
    events = ReleaseEvent.objects.filter(
        upcoming_release_q(timezone.now()),
        media_id__in={entry.media_id for entry in eligible},
        kind=ReleaseEvent.Kind.EPISODE,
    ).order_by("airs_at", "id")
    for event in events:
        first_by_media.setdefault(event.media_id, event)

    return {
        entry.id: _next_release_event_payload(first_by_media[entry.media_id])
        for entry in eligible
        if entry.media_id in first_by_media
    }


def catalog_facts(catalog: dict[str, Any], media_type: str) -> dict[str, Any]:
    """The work's facts for a response: images go through the proxy, and the backdrop is also on top."""
    overview = catalog.get("overview") or {}
    return {
        "catalog": public_image_payload(catalog),
        "backdrop_url": public_image_url(overview.get("backdrop_url") or ""),
        "progress_unit": PROGRESS_UNITS.get(media_type, "item"),
    }


def entry_payload(entry: TrackingEntry, artwork=_ARTWORK_UNSET, *, seasons: dict[int, dict] | None = None) -> dict:
    media = entry.media
    metadata = media.metadata or {}
    source_metadata = metadata_from_media(media)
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
    next_release = next_release_payload(entry, media.release_status)
    return {
        "id": entry.id,
        "media_id": entry.media_id,
        "slug": media.slug,
        "title": (
            clean_localized_title(media.title, media.original_title)
            if media.primary_provider == "tmdb"
            else media.title
        ),
        "original_title": media.original_title or None,
        "media_type": media.media_type,
        "status": entry.status,
        "progress": activity_value(entry.progress),
        "total": entry.total,
        "score": float(entry.score) if entry.score is not None else None,
        "playthrough": entry.playthrough,
        "tracking_scope": tracking_scope_payload(entry, seasons),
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
        "supports_details": supports_details(media.primary_provider, media.primary_provider_id),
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
        "backdrop_url": backdrop_url,
        "duration_minutes": first_int(source_metadata.get("duration_minutes")),
        "release_status": media.release_status or None,
        "catalog": public_image_payload(source_metadata["catalog"]),
        "progress_unit": PROGRESS_UNITS.get(media.media_type, "item"),
        "classification": classification_payload(media, entry.library_category),
    }


def library_summary_payload(
    entry: TrackingEntry,
    source_metadata: dict[str, Any] | None = None,
    artwork=_ARTWORK_UNSET,
    *,
    next_release: dict[str, Any] | None = None,
    seasons: dict[int, dict] | None = None,
) -> dict[str, Any]:
    media = entry.media
    metadata = source_metadata if source_metadata is not None else media_summary(media)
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
        "playthrough": entry.playthrough,
        "tracking_scope": tracking_scope_payload(entry, seasons),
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
        "release_status": metadata.get("release_status") or None,
        "next_release": next_release,
        "progress_unit": str(metadata.get("progress_unit") or "item"),
        "classification": classification_payload(media, entry.library_category),
    }


def library_summary_payloads(user) -> list[dict[str, Any]]:
    entries = list(
        TrackingEntry.objects.filter(user=user)
        .select_related("media")
        .defer("notes", "media__metadata")
        .order_by("media__title", "playthrough", "id")
    )
    artworks = user_artwork_map(user.id, (entry.media_id for entry in entries))
    summaries = {entry.media_id: media_summary(entry.media) for entry in entries}
    next_releases = next_release_payload_map(entries, summaries)
    seasons = season_scope_map(entries)
    return [
        library_summary_payload(
            entry,
            summaries[entry.media_id],
            artworks.get(entry.media_id),
            next_release=next_releases.get(entry.id),
            seasons=seasons,
        )
        for entry in entries
    ]


def release_event_payload(event: ReleaseEvent, entry: TrackingEntry, artwork=_ARTWORK_UNSET) -> dict[str, Any]:
    media = event.media
    artwork = _entry_artwork(entry, artwork)
    poster_url, _, _ = _resolved_artwork(entry, media_summary(media), artwork)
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


def _deduplicate_release_events(events: list[ReleaseEvent]) -> list[ReleaseEvent]:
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
