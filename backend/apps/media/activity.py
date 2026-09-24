from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta
from typing import Any

from django.db.models import Exists, OuterRef
from django.utils import timezone

from apps.providers.normalization import clean_localized_title, normalize_metadata

from .image_sources import custom_artwork_image_url, media_image_url, season_image_url
from .models import EpisodeWatch, MediaStructureSnapshot, TrackingEntry, TrackingEvent, UserMediaArtwork
from .tracking import first_int


STATS_ACTIVITY_DAYS = 371
AUTOMATED_ACTIVITY_SOURCES = {"metadata_sync", "metadata_refresh"}
TV_EPISODE_SOURCES = {
    "episode_watch",
    "episode_watch_update",
    "episode_watch_delete",
    "progress_adjustment",
    "progress_patch",
}

SOURCE_RANKS = {"completion": 1, "event": 2, "episode": 3}


@dataclass(frozen=True)
class ActivityCandidate:
    source: str
    source_id: int
    occurred_at: datetime
    entry: TrackingEntry
    value: EpisodeWatch | TrackingEvent | None = None

    @property
    def source_rank(self) -> int:
        return SOURCE_RANKS[self.source]

    @property
    def sort_key(self) -> tuple[datetime, int, int]:
        return self.occurred_at, self.source_rank, self.source_id

    @property
    def activity_key(self) -> str:
        if self.source == "episode":
            return f"episode:{self.entry_id}:{self.occurred_at.isoformat()}:{self.entry.playthrough}"
        return f"{self.source}:{self.source_id}"

    @property
    def entry_id(self) -> int:
        return self.entry.id


def _metadata_from_media(entry: TrackingEntry) -> dict[str, Any]:
    stored = entry.media.metadata or {}
    raw = stored.get("raw") if isinstance(stored.get("raw"), dict) else {}
    normalized = stored.get("normalized") if isinstance(stored.get("normalized"), dict) else {}
    return normalize_metadata(entry.media.primary_provider, entry.media.media_type, raw, normalized)


def _number(value: Any) -> float | None:
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def _completion_entries(user, *, start_date: date | None = None, end_date: date | None = None):
    season_entries = TrackingEntry.objects.filter(parent_entry_id=OuterRef("pk"))
    dated_watches = EpisodeWatch.objects.filter(
        entry_id=OuterRef("pk"),
        watched_at__isnull=False,
        watched_at_unknown=False,
    )
    entries = (
        TrackingEntry.objects.filter(
            user=user,
            finished_on__isnull=False,
            finished_on_unknown=False,
        )
        .select_related("media")
        .defer("notes")
        .annotate(
            has_season_entries=Exists(season_entries),
            has_dated_watches=Exists(dated_watches),
        )
        .filter(has_season_entries=False, has_dated_watches=False)
    )
    if start_date is not None:
        entries = entries.filter(finished_on__gte=start_date)
    if end_date is not None:
        entries = entries.filter(finished_on__lte=end_date)
    return entries


def _is_visible_tracking_event_fields(
    *,
    entry_id: int,
    kind: str,
    media_type: str,
    payload: Any,
    season_number: int | None,
    completion_entry_ids: set[int],
) -> bool:
    payload = payload if isinstance(payload, dict) else {}
    source = str(payload.get("source") or "")
    if source in AUTOMATED_ACTIVITY_SOURCES or source.startswith("season_"):
        return False
    if (
        entry_id in completion_entry_ids
        and kind == "status_changed"
        and payload.get("to") == TrackingEntry.Status.COMPLETED
    ):
        return False
    if media_type != "tv" or season_number is None:
        return True
    if source in TV_EPISODE_SOURCES:
        if kind != "progress_changed":
            return False
        previous = _number(payload.get("from"))
        current = _number(payload.get("to"))
        return previous is not None and current is not None and current < previous
    if kind == "progress_changed":
        previous = _number(payload.get("from"))
        current = _number(payload.get("to"))
        return previous is not None and current is not None and current < previous
    return True


def _is_visible_tracking_event(event: TrackingEvent, completion_entry_ids: set[int]) -> bool:
    return _is_visible_tracking_event_fields(
        entry_id=event.entry_id,
        kind=event.kind,
        media_type=event.entry.media.media_type,
        payload=event.payload,
        season_number=event.entry.season_number,
        completion_entry_ids=completion_entry_ids,
    )


def _episode_candidates(
    user,
    *,
    start_at: datetime | None = None,
    end_at: datetime | None = None,
) -> list[ActivityCandidate]:
    watches = EpisodeWatch.objects.filter(
        entry__user=user,
        watched_at__isnull=False,
        watched_at_unknown=False,
    ).select_related("entry__media").defer("entry__notes")
    if start_at is not None:
        watches = watches.filter(watched_at__gte=start_at)
    if end_at is not None:
        watches = watches.filter(watched_at__lt=end_at)
    return [
        ActivityCandidate("episode", watch.id, watch.watched_at, watch.entry, watch)
        for watch in watches.order_by("-watched_at", "-id")
        if watch.watched_at is not None
    ]


def _event_candidates(
    user,
    completion_entry_ids: set[int],
    *,
    start_at: datetime | None = None,
    end_at: datetime | None = None,
) -> list[ActivityCandidate]:
    events = (
        TrackingEvent.objects.filter(entry__user=user)
        .exclude(payload__source__in=AUTOMATED_ACTIVITY_SOURCES)
        .exclude(payload__source__startswith="season_")
        .select_related("entry__media")
        .defer("entry__notes")
    )
    if start_at is not None:
        events = events.filter(occurred_at__gte=start_at)
    if end_at is not None:
        events = events.filter(occurred_at__lt=end_at)
    return [
        ActivityCandidate("event", event.id, event.occurred_at, event.entry, event)
        for event in events.order_by("-occurred_at", "-id")
        if _is_visible_tracking_event(event, completion_entry_ids)
    ]


def _completion_candidates(entries: list[TrackingEntry]) -> list[ActivityCandidate]:
    current_timezone = timezone.get_current_timezone()
    return [
        ActivityCandidate(
            "completion",
            entry.id,
            timezone.make_aware(datetime.combine(entry.finished_on, time.min), current_timezone),
            entry,
        )
        for entry in sorted(entries, key=lambda entry: (entry.finished_on, entry.id), reverse=True)
        if entry.finished_on is not None
    ]


def _episode_metadata(
    snapshots: dict[tuple[int, str], dict[str, Any]],
    *,
    media_id: int,
    season_number: int,
    provider_episode_id: str,
    episode_number: int,
) -> dict[str, Any]:
    season_key = str(season_number)
    payloads = [snapshots.get((media_id, season_key), {})]
    base_payload = snapshots.get((media_id, ""), {})
    if isinstance(base_payload, dict) and str(base_payload.get("selected_group") or "") == season_key:
        payloads.append(base_payload)

    for matcher in (
        lambda item: provider_episode_id and str(item.get("id") or "") == provider_episode_id,
        lambda item: first_int(item.get("number")) == episode_number,
    ):
        for payload in payloads:
            items = payload.get("items") if isinstance(payload, dict) else []
            if not isinstance(items, list):
                continue
            for item in items:
                if isinstance(item, dict) and matcher(item):
                    return item
    return {}


def _structure_snapshots(candidates: list[ActivityCandidate]) -> dict[tuple[int, str], dict[str, Any]]:
    season_keys = {
        (candidate.entry.media_id, str(candidate.entry.season_number))
        for candidate in candidates
        if candidate.source == "episode" and candidate.entry.season_number is not None
    }
    if not season_keys:
        return {}
    return {
        (snapshot.media_id, snapshot.group_key): snapshot.payload
        for snapshot in MediaStructureSnapshot.objects.filter(
            media_id__in={media_id for media_id, _ in season_keys},
            group_key__in={"", *(group_key for _, group_key in season_keys)},
        )
        if isinstance(snapshot.payload, dict)
    }


def _entry_summaries(user_id: int, candidates: list[ActivityCandidate]) -> dict[int, dict[str, Any]]:
    entries = {candidate.entry_id: candidate.entry for candidate in candidates}
    media_ids = {entry.media_id for entry in entries.values()}
    artworks = {
        artwork.media_id: artwork
        for artwork in UserMediaArtwork.objects.filter(user_id=user_id, media_id__in=media_ids)
    }
    metadata_by_media: dict[int, dict[str, Any]] = {}
    summaries: dict[int, dict[str, Any]] = {}
    for entry in entries.values():
        metadata = metadata_by_media.get(entry.media_id)
        if metadata is None:
            metadata = _metadata_from_media(entry)
            metadata_by_media[entry.media_id] = metadata
        artwork = artworks.get(entry.media_id)
        poster_url = media_image_url(entry.media_id, "poster", entry.media.poster_url)
        if artwork is not None and artwork.poster_revision:
            poster_url = custom_artwork_image_url(entry.media_id, "poster", artwork.poster_revision) or poster_url
        summaries[entry.id] = {
            "title": (
                clean_localized_title(entry.media.title, entry.media.original_title)
                if entry.media.primary_provider == "tmdb"
                else entry.media.title
            ),
            "media_type": entry.media.media_type,
            "library_category": entry.library_category or metadata.get("library_category") or entry.media.media_type,
            "poster_url": season_image_url(entry.media_id, entry.season_number, entry.season_poster_url) or poster_url,
            "progress_unit": str(metadata.get("progress_unit") or "item"),
        }
    return summaries


def _event_display_payload(event: TrackingEvent) -> dict[str, Any]:
    if event.kind == "created":
        return {}
    payload = event.payload if isinstance(event.payload, dict) else {}
    if event.kind == "notes_changed":
        return {"from": bool(payload.get("from")), "to": bool(payload.get("to"))}
    return {"from": payload.get("from"), "to": payload.get("to")}


def _record(candidate: ActivityCandidate, summary: dict[str, Any], snapshots) -> dict[str, Any]:
    local_occurred_at = timezone.localtime(candidate.occurred_at)
    common = {
        "activity_key": candidate.activity_key,
        "entry_id": candidate.entry_id,
        "media_id": candidate.entry.media_id,
        "title": summary["title"],
        "media_type": summary["media_type"],
        "library_category": summary["library_category"],
        "poster_url": summary["poster_url"],
        "playthrough": candidate.entry.playthrough,
        "season_number": candidate.entry.season_number,
        "progress_unit": summary["progress_unit"],
    }
    if candidate.source == "episode":
        watch = candidate.value
        assert isinstance(watch, EpisodeWatch)
        metadata = _episode_metadata(
            snapshots,
            media_id=candidate.entry.media_id,
            season_number=candidate.entry.season_number or 0,
            provider_episode_id=watch.provider_episode_id,
            episode_number=watch.episode_number,
        )
        return {
            **common,
            "id": f"episode-{watch.id}",
            "kind": "episode",
            "episode_number": watch.episode_number,
            "episode_title": str(metadata.get("title") or ""),
            "payload": {},
            "occurred_on": local_occurred_at.date(),
            "occurred_at": watch.watched_at,
        }
    if candidate.source == "event":
        event = candidate.value
        assert isinstance(event, TrackingEvent)
        payload = event.payload if isinstance(event.payload, dict) else {}
        episode_number = None
        if event.kind == "progress_changed" and summary["progress_unit"] == "episode":
            episode_number = first_int(payload.get("to"))
        return {
            **common,
            "id": f"activity-{event.id}",
            "kind": event.kind,
            "episode_number": episode_number,
            "episode_title": "",
            "payload": _event_display_payload(event),
            "occurred_on": local_occurred_at.date(),
            "occurred_at": event.occurred_at,
        }
    return {
        **common,
        "id": f"completion-{candidate.entry_id}",
        "kind": "completed",
        "episode_number": None,
        "episode_title": "",
        "payload": {},
        "occurred_on": candidate.entry.finished_on,
        "occurred_at": None,
    }


def timeline_records(user) -> dict[str, Any]:
    completion_entries = list(_completion_entries(user))
    completion_entry_ids = {entry.id for entry in completion_entries}
    candidates = [
        *_episode_candidates(user),
        *_event_candidates(user, completion_entry_ids),
        *_completion_candidates(completion_entries),
    ]
    candidates.sort(key=lambda candidate: candidate.sort_key, reverse=True)
    summaries = _entry_summaries(user.id, candidates)
    snapshots = _structure_snapshots(candidates)
    return {
        "records": [_record(candidate, summaries[candidate.entry_id], snapshots) for candidate in candidates],
    }


def activity_counts_by_day(user, *, start_date: date, end_date: date) -> dict[date, int]:
    current_timezone = timezone.get_current_timezone()
    start_at = timezone.make_aware(datetime.combine(start_date, time.min), current_timezone)
    end_at = timezone.make_aware(datetime.combine(end_date + timedelta(days=1), time.min), current_timezone)
    completion_entries = list(
        _completion_entries(user, start_date=start_date, end_date=end_date)
        .values_list("id", "finished_on")
        .order_by()
    )
    completion_entry_ids = {entry_id for entry_id, _finished_on in completion_entries}
    keys_by_day: dict[date, set[str]] = defaultdict(set)

    episode_watches = (
        EpisodeWatch.objects.filter(
            entry__user=user,
            watched_at__gte=start_at,
            watched_at__lt=end_at,
            watched_at_unknown=False,
        )
        .values_list("entry_id", "entry__playthrough", "watched_at")
        .order_by()
    )
    for entry_id, playthrough, watched_at in episode_watches.iterator(chunk_size=500):
        occurred_at = timezone.localtime(watched_at, current_timezone)
        key = f"episode:{entry_id}:{watched_at.isoformat()}:{playthrough}"
        keys_by_day[occurred_at.date()].add(key)

    events = (
        TrackingEvent.objects.filter(
            entry__user=user,
            occurred_at__gte=start_at,
            occurred_at__lt=end_at,
        )
        .exclude(payload__source__in=AUTOMATED_ACTIVITY_SOURCES)
        .exclude(payload__source__startswith="season_")
        .values_list(
            "id",
            "occurred_at",
            "entry_id",
            "kind",
            "payload",
            "entry__season_number",
            "entry__media__media_type",
        )
        .order_by()
    )
    for event_id, occurred_at, entry_id, kind, payload, season_number, media_type in events.iterator(chunk_size=500):
        if not _is_visible_tracking_event_fields(
            entry_id=entry_id,
            kind=kind,
            media_type=media_type,
            payload=payload,
            season_number=season_number,
            completion_entry_ids=completion_entry_ids,
        ):
            continue
        local_occurred_at = timezone.localtime(occurred_at, current_timezone)
        keys_by_day[local_occurred_at.date()].add(f"event:{event_id}")

    for entry_id, finished_on in completion_entries:
        keys_by_day[finished_on].add(f"completion:{entry_id}")
    return {day: len(keys) for day, keys in keys_by_day.items()}
