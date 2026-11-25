"""Public response projections for media and tracking records."""

from typing import Any

from django.utils import timezone

from apps.media.artwork_service import ARTWORK_UNSET, entry_artwork, resolved_artwork, user_artwork_map
from apps.media.image_storage import public_structure_payload
from apps.media.image_sources import media_image_url, public_image_payload, public_image_url, season_image_url
from apps.media.media_summary import media_summary
from apps.providers.genres import genre_keys
from apps.media.metadata import metadata_from_media
from apps.media.models import (
    EpisodeWatch,
    MediaItem,
    ReleaseEvent,
    TrackingEntry,
    TrackingEvent,
)
from apps.media.release_dates import release_day, upcoming_release_q
from apps.media.release_events import batch_episode_numbers, release_batches
from apps.media.structures import get_or_refresh_structure
from apps.media.tracking_contract import (
    activity_change, activity_record, classification_payload, series_with_seasons, stored_item_summary,
    tracking_scope_kind,
)
from apps.media.tracking_events import activity_value
from apps.media.tracking_state import first_int
from apps.providers.normalization import PROGRESS_UNITS, canonical_total, normalize_metadata
from apps.providers.classification import classification_out, classify
from apps.providers.contributors import is_creative
from apps.providers.identity import supports_details
from apps.providers.publication import MISSING, PUBLICATION_TYPES, edition_format, publication_year_patch
from apps.providers.ratings import rating_sources
from apps.providers.titles import original_title
from apps.providers.types import ProviderSearchResult, item_summary


def catalog_result_payload(result: ProviderSearchResult) -> dict:
    metadata = normalize_metadata(result.provider_key, result.media_type, result.raw)
    year = result.year
    if result.media_type in PUBLICATION_TYPES:
        publication = metadata["catalog"].get("publication")
        update = publication_year_patch(publication, publication)
        if update is not MISSING:
            year = update
    # The provider's raw response stays on the server; adding a work fetches its details again.
    summary = item_summary(
        provider=result.provider_key,
        provider_id=result.provider_id,
        url=result.external_url,
        title=result.title,
        original_title=original_title(result.provider_key, result.media_type, result.raw),
        media_type=result.media_type,
        release_year=year,
        poster_url=public_image_url(result.poster_url),
    )
    return {
        **summary,
        "images": {**summary["images"], "backdrop": {"url": catalog_backdrop_url(metadata["catalog"])}},
        "classification": classification_out(classify(result.provider_key, result.media_type, result.raw)),
        "total": canonical_total(result.media_type, metadata) if result.media_type in PUBLICATION_TYPES else result.total,
        "preview": catalog_preview(metadata["catalog"]),
        "progress_unit": PROGRESS_UNITS.get(result.media_type, "item"),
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
    batches = release_batches(events.order_by("airs_at", "episode_number", "id"))
    if not batches:
        return None
    return _next_release_event_payload(batches[0])


def _next_release_event_payload(batch: list[ReleaseEvent]) -> dict[str, Any]:
    """The next episodes a work releases together, by the first of them."""
    event = batch[0]
    return {
        "season_number": event.season_number,
        "episode_number": event.episode_number,
        "episode_numbers": batch_episode_numbers(batch),
        "precision": event.precision,
        "airs_at": event.airs_at,
        "release_date": release_day(event),
    }


def _next_release_record(records: list[TrackingEntry], season_number: int | None) -> TrackingEntry:
    """The record of a work its next episode goes on: its season's latest playthrough, or the last regular season's
    when the episode is of a season not recorded. A work or a series without regular seasons takes it itself."""
    latest = {}
    for record in sorted(records, key=lambda record: (record.playthrough, record.id)):
        latest[record.season_number] = record
    regular = [number for number in latest if number is not None and number >= 1]
    if season_number in latest:
        return latest[season_number]
    return latest[max(regular)] if regular else latest[None]


def next_release_payload_map(
    entries: list[TrackingEntry],
    metadata_by_media: dict[int, dict[str, Any]],
) -> dict[int, dict[str, Any]]:
    """Each work's next episode, by the one record of the work that shows it, while that one waits for it."""
    records_by_media: dict[int, list[TrackingEntry]] = {}
    for entry in entries:
        if entry.media.media_type in {MediaItem.MediaType.TV, MediaItem.MediaType.ANIME} and _broadcasting(
            metadata_by_media.get(entry.media_id, {}).get("release_status", "")
        ):
            records_by_media.setdefault(entry.media_id, []).append(entry)
    if not records_by_media:
        return {}

    first_by_media: dict[int, list[ReleaseEvent]] = {}
    events = ReleaseEvent.objects.filter(
        upcoming_release_q(timezone.now()),
        media_id__in=records_by_media,
        kind=ReleaseEvent.Kind.EPISODE,
    ).order_by("airs_at", "episode_number", "id")
    for batch in release_batches(events):
        first_by_media.setdefault(batch[0].media_id, batch)

    payloads = {}
    for media_id, batch in first_by_media.items():
        record = _next_release_record(records_by_media[media_id], batch[0].season_number)
        if record.status in {TrackingEntry.Status.IN_PROGRESS, TrackingEntry.Status.PLANNED}:
            payloads[record.id] = _next_release_event_payload(batch)
    return payloads


def public_catalog(provider_key: str, catalog: dict[str, Any]) -> dict[str, Any]:
    """The stored facts as responses give them: without the server's record of which fields were received,
    the provider backdrop that responses give as the work's image, and with genres as the library's keys."""
    result = dict(catalog)
    for domain in ("screen", "game"):
        if result.get(domain) is not None:
            result[domain] = {key: value for key, value in result[domain].items() if key != "received"}
    edition = (result.get("publication") or {}).get("edition")
    if edition and edition.get("format"):
        # Works saved before the medium was a key hold its Korean name.
        result["publication"] = {**result["publication"], "edition": {**edition, "format": edition_format(edition["format"])}}
    overview = result.get("overview")
    if overview is not None:
        result["overview"] = {
            **{key: value for key, value in overview.items() if key not in {"received", "backdrop_url"}},
            "genres": genre_keys(provider_key, overview["genres"]),
        }
    return public_image_payload(result)


def catalog_facts(provider_key: str, catalog: dict[str, Any], media_type: str) -> dict[str, Any]:
    """The work's facts for a search or catalog response."""
    return {
        "catalog": public_catalog(provider_key, catalog),
        "progress_unit": PROGRESS_UNITS.get(media_type, "item"),
    }


def catalog_preview(catalog: dict[str, Any]) -> dict[str, Any]:
    """What a result's card shows of the facts; opening the result fetches the work's details."""
    edition = (catalog.get("publication") or {}).get("edition") or {}
    game = catalog.get("game") or {}
    people = ((catalog.get("contributors") or {}).get("people") or {}).get("items") or []
    return {
        "edition": edition.get("statement"),
        "volume": edition.get("volume_label"),
        "game_type": game.get("game_type"),
        "version_title": game.get("version_title"),
        "platforms": (game.get("platforms") or [])[:3],
        "creators": [item["person"]["name"] for item in people if is_creative(item)][:3],
    }


def catalog_backdrop_url(catalog: dict[str, Any]) -> str:
    """The provider backdrop a search or catalog response gives as the work's image."""
    return public_image_url((catalog.get("overview") or {}).get("backdrop_url") or "")


def anchor_entry(user, media_id: int) -> TrackingEntry | None:
    """The record a work's user settings are read from: the latest top-level playthrough."""
    return (
        TrackingEntry.objects.select_related("media")
        .filter(user=user, media_id=media_id, season_number__isnull=True)
        .order_by("-playthrough", "-id")
        .first()
    )


def item_payload(entry: TrackingEntry, artwork=ARTWORK_UNSET, *, refreshed: bool = False) -> dict[str, Any]:
    """A work as its user sees it, read through one of their records of it."""
    media = entry.media
    metadata = media.metadata or {}
    source_metadata = metadata_from_media(media)
    artwork = entry_artwork(entry, artwork)
    poster_url, backdrop_url, artwork_point_color = resolved_artwork(entry, source_metadata, artwork)
    default_backdrop_source = str(source_metadata.get("backdrop_url") or "")
    return {
        "id": media.id,
        "slug": media.slug,
        "media_type": media.media_type,
        "title": media.title,
        "original_title": media.original_title or None,
        "release_year": media.release_year,
        "source": {
            "provider": media.primary_provider,
            "id": media.primary_provider_id,
            "url": media.external_url,
            "supports_refresh": supports_details(media.primary_provider, media.primary_provider_id),
            "rating_sources": rating_sources(media.primary_provider, media.media_type),
        },
        "classification": classification_payload(media, entry.library_category),
        "images": {
            "poster": {
                "url": poster_url,
                "default_url": media_image_url(media.id, "poster", media.poster_url),
                "custom": bool(artwork and artwork.poster_revision),
            },
            "backdrop": {
                "url": backdrop_url,
                "default_url": (
                    media_image_url(media.id, "backdrop", default_backdrop_source) if default_backdrop_source else ""
                ),
                "custom": bool(artwork and artwork.backdrop_revision),
                "focus": (
                    {"x": artwork.backdrop_focus_x, "y": artwork.backdrop_focus_y}
                    if artwork and artwork.backdrop_revision
                    else {"x": 0.5, "y": 0.5}
                ),
            },
            "point_color": artwork_point_color,
        },
        "progress_unit": PROGRESS_UNITS.get(media.media_type, "item"),
        "next_release": next_release_payload(entry, media.release_status),
        "catalog": public_catalog(media.primary_provider, source_metadata["catalog"]),
        "refreshed": refreshed,
    }


def _record_date(day, unknown: bool) -> dict[str, Any] | None:
    if unknown:
        return {"date": None, "unknown": True}
    return {"date": day, "unknown": False} if day else None


def last_score_map(entries: list[TrackingEntry]) -> dict[tuple[int, int | None], float]:
    """From an already complete collection of a user's records, each work's last given score: its highest playthrough's
    with one, as the stats count it. A season is a work of its own here, as its screen is."""
    scores = {}
    for entry in sorted(entries, key=lambda entry: (entry.playthrough, entry.id)):
        if entry.score is not None:
            scores[entry.media_id, entry.season_number] = float(entry.score)
    return scores


def _record_progress(entry: TrackingEntry) -> dict[str, Any]:
    return {
        "value": activity_value(entry.progress),
        "total": entry.total,
        "unit": PROGRESS_UNITS.get(entry.media.media_type, "item"),
    }


def tracking_record_payload(
    entry: TrackingEntry,
    grouping: set[int],
    last_scores: dict[tuple[int, int | None], float],
    *,
    notes: bool = True,
) -> dict[str, Any]:
    """One record; the library list reads records without their notes and leaves them out."""
    media = entry.media
    record = {
        "id": entry.id,
        "scope": {
            "kind": tracking_scope_kind(entry, grouping),
            "playthrough": entry.playthrough,
            "season_number": entry.season_number,
            "parent_id": entry.parent_entry_id,
            "season": (
                {
                    "title": entry.season_title,
                    "poster_url": season_image_url(media.id, entry.season_number, entry.season_poster_url),
                }
                if entry.season_number is not None
                else None
            ),
            "counts_seasons": entry.counts_seasons,
        },
        "status": entry.status,
        "progress": _record_progress(entry),
        "score": float(entry.score) if entry.score is not None else None,
        "last_score": last_scores.get((entry.media_id, entry.season_number)),
        "dates": {
            "started": _record_date(entry.started_on, entry.started_on_unknown),
            "finished": _record_date(entry.finished_on, entry.finished_on_unknown),
        },
        "created_at": entry.created_at,
        "updated_at": entry.updated_at,
    }
    return {**record, "notes": entry.notes} if notes else record


def with_work(entries):
    """Records with their work but not its stored provider metadata."""
    return entries.select_related("media").defer("media__metadata")


def work_entries(user, media_id: int) -> list[TrackingEntry]:
    """A user's records of one work."""
    return list(with_work(TrackingEntry.objects.filter(user=user, media_id=media_id)).order_by("playthrough", "id"))


def tracking_records_payload(entries: list[TrackingEntry]) -> list[dict[str, Any]]:
    grouping = series_with_seasons(entries)
    last_scores = last_score_map(entries)
    return [tracking_record_payload(entry, grouping, last_scores) for entry in entries]


def tracking_change_payload(
    user, media_id: int, *, entry_id: int | None = None, synced_season_count: int = 0,
) -> dict[str, Any]:
    entries = work_entries(user, media_id)
    return {
        "media_id": media_id,
        "entry_id": entry_id,
        "trackings": tracking_records_payload(entries),
        "library": library_rows(user, entries),
        "synced_season_count": synced_season_count,
    }


def item_change_payload(entry: TrackingEntry, artwork=ARTWORK_UNSET) -> dict[str, Any]:
    return {
        "item": item_payload(entry, artwork),
        "library": library_records_payload(entry.user, media_id=entry.media_id),
    }


def library_record_payload(
    entry: TrackingEntry,
    metadata: dict[str, Any],
    artwork,
    *,
    next_release: dict[str, Any] | None,
    grouping: set[int],
    last_scores: dict[tuple[int, int | None], float],
) -> dict[str, Any]:
    """A row of the library list: the record, without notes, and its work."""
    media = entry.media
    summary = stored_item_summary(media, resolved_artwork(entry, metadata, entry_artwork(entry, artwork))[0])
    return {
        **tracking_record_payload(entry, grouping, last_scores, notes=False),
        "item": {
            **summary,
            "id": media.id,
            "slug": media.slug,
            "previous_slugs": media.previous_slugs,
            "classification": classification_payload(media, entry.library_category),
            "release_status": metadata.get("release_status") or None,
            "duration_minutes": first_int(metadata.get("duration_minutes")),
            "next_release": next_release,
        },
    }


def library_records_payload(user, *, media_id: int | None = None) -> list[dict[str, Any]]:
    """The user's library list, or the part of it for one work."""
    entries = TrackingEntry.objects.filter(user=user)
    if media_id is not None:
        entries = entries.filter(media_id=media_id)
    entries = list(with_work(entries).defer("notes").order_by("media__title", "playthrough", "id"))
    return library_rows(user, entries)


def library_rows(user, entries: list[TrackingEntry], *, shown: list[int] | None = None) -> list[dict[str, Any]]:
    """Library rows from all of their works' records, which decide a row's last score, its kind and the next episode;
    `shown` names the records to give, in their order, where only some of them are asked for."""
    artworks = user_artwork_map(user.id, (entry.media_id for entry in entries))
    summaries = {entry.media_id: media_summary(entry.media) for entry in entries}
    next_releases = next_release_payload_map(entries, summaries)
    grouping = series_with_seasons(entries)
    last_scores = last_score_map(entries)
    if shown is not None:
        # A record deleted since the page was picked is left out.
        by_id = {entry.id: entry for entry in entries}
        entries = [by_id[entry_id] for entry_id in shown if entry_id in by_id]
    return [
        library_record_payload(
            entry,
            summaries[entry.media_id],
            artworks.get(entry.media_id),
            next_release=next_releases.get(entry.id),
            grouping=grouping,
            last_scores=last_scores,
        )
        for entry in entries
    ]


def release_event_payload(event: ReleaseEvent, entry: TrackingEntry, artwork=ARTWORK_UNSET) -> dict[str, Any]:
    media = event.media
    artwork = entry_artwork(entry, artwork)
    poster_url, _, _ = resolved_artwork(entry, media_summary(media), artwork)
    return {
        "id": event.id,
        "item": {
            **stored_item_summary(media, poster_url),
            "id": media.id,
            "slug": media.slug,
            "classification": classification_payload(media, entry.library_category),
        },
        "provider": event.source,
        "kind": event.kind,
        "season_number": event.season_number,
        "episode_number": event.episode_number,
        "label": event.label,
        "release_type": event.release_type,
        "region": event.region,
        "platforms": event.platforms,
        "precision": event.precision,
        "airs_at": event.airs_at,
    }


def tracking_event_payload(event: TrackingEvent) -> dict[str, Any]:
    return {
        "id": event.id,
        "kind": event.kind,
        "record": activity_record(event.entry),
        "change": activity_change(event.kind, event.payload),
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


def structure_payload(media: MediaItem, group: str = "") -> dict[str, Any]:
    return public_structure_payload(get_or_refresh_structure(media, group))
