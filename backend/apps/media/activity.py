from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta
from typing import Any

from django.core import signing
from django.db.models import Exists, OuterRef, Q
from django.utils import timezone

from apps.providers.normalization import clean_localized_title, normalize_metadata

from .images import custom_artwork_image_url, media_image_url, season_image_url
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

CURSOR_SALT = "plot.timeline.cursor.v1"
SOURCE_RANKS = {"completion": 1, "event": 2, "episode": 3}
EVENT_BATCH_SIZE = 250


@dataclass(frozen=True)
class ActivityCursor:
    occurred_at: datetime
    source_rank: int
    source_id: int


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


def _completion_entries(user):
    season_entries = TrackingEntry.objects.filter(parent_entry_id=OuterRef("pk"))
    dated_watches = EpisodeWatch.objects.filter(
        entry_id=OuterRef("pk"),
        watched_at__isnull=False,
        watched_at_unknown=False,
    )
    return (
        TrackingEntry.objects.filter(
            user=user,
            status=TrackingEntry.Status.COMPLETED,
            finished_on__isnull=False,
            finished_on_unknown=False,
        )
        .select_related("media")
        .annotate(
            has_season_entries=Exists(season_entries),
            has_dated_watches=Exists(dated_watches),
        )
        .filter(has_season_entries=False, has_dated_watches=False)
    )


def _is_visible_tracking_event(event: TrackingEvent, completion_entry_ids: set[int]) -> bool:
    payload = event.payload if isinstance(event.payload, dict) else {}
    source = str(payload.get("source") or "")
    if source in AUTOMATED_ACTIVITY_SOURCES or source.startswith("season_"):
        return False
    if (
        event.entry_id in completion_entry_ids
        and event.kind == "status_changed"
        and payload.get("to") == TrackingEntry.Status.COMPLETED
    ):
        return False
    if event.entry.media.media_type != "tv" or event.entry.season_number is None:
        return True
    if source in TV_EPISODE_SOURCES:
        if event.kind != "progress_changed":
            return False
        previous = _number(payload.get("from"))
        current = _number(payload.get("to"))
        return previous is not None and current is not None and current < previous
    if event.kind == "progress_changed":
        previous = _number(payload.get("from"))
        current = _number(payload.get("to"))
        return previous is not None and current is not None and current < previous
    return True


def _apply_timestamp_cursor(queryset, field: str, source_rank: int, cursor: ActivityCursor | None):
    if cursor is None:
        return queryset
    condition = Q(**{f"{field}__lt": cursor.occurred_at})
    if source_rank < cursor.source_rank:
        condition |= Q(**{field: cursor.occurred_at})
    elif source_rank == cursor.source_rank:
        condition |= Q(**{field: cursor.occurred_at, "id__lt": cursor.source_id})
    return queryset.filter(condition)


def _episode_candidates(user, cursor: ActivityCursor | None, count: int) -> list[ActivityCandidate]:
    watches = EpisodeWatch.objects.filter(
        entry__user=user,
        watched_at__isnull=False,
        watched_at_unknown=False,
    ).select_related("entry__media")
    watches = _apply_timestamp_cursor(watches, "watched_at", SOURCE_RANKS["episode"], cursor)
    watches = watches.order_by("-watched_at", "-id")[:count]
    return [
        ActivityCandidate("episode", watch.id, watch.watched_at, watch.entry, watch)
        for watch in watches
        if watch.watched_at is not None
    ]


def _event_candidates(
    user,
    completion_entry_ids: set[int],
    cursor: ActivityCursor | None,
    count: int,
) -> list[ActivityCandidate]:
    events = TrackingEvent.objects.filter(entry__user=user).select_related("entry__media")
    events = _apply_timestamp_cursor(events, "occurred_at", SOURCE_RANKS["event"], cursor)
    events = events.order_by("-occurred_at", "-id")
    candidates: list[ActivityCandidate] = []

    while len(candidates) < count:
        batch = list(events[: max(EVENT_BATCH_SIZE, count * 2)])
        if not batch:
            break
        candidates.extend(
            ActivityCandidate("event", event.id, event.occurred_at, event.entry, event)
            for event in batch
            if _is_visible_tracking_event(event, completion_entry_ids)
        )
        if len(batch) < max(EVENT_BATCH_SIZE, count * 2):
            break
        last = batch[-1]
        events = events.filter(
            Q(occurred_at__lt=last.occurred_at)
            | Q(occurred_at=last.occurred_at, id__lt=last.id)
        )
    return candidates[:count]


def _completion_candidates(
    user,
    cursor: ActivityCursor | None,
    count: int,
) -> list[ActivityCandidate]:
    current_timezone = timezone.get_current_timezone()
    entries = _completion_entries(user)
    if cursor is not None:
        local_cursor = timezone.localtime(cursor.occurred_at, current_timezone)
        cursor_date = local_cursor.date()
        if local_cursor.time() > time.min:
            entries = entries.filter(finished_on__lte=cursor_date)
        else:
            condition = Q(finished_on__lt=cursor_date)
            if SOURCE_RANKS["completion"] < cursor.source_rank:
                condition |= Q(finished_on=cursor_date)
            elif SOURCE_RANKS["completion"] == cursor.source_rank:
                condition |= Q(finished_on=cursor_date, id__lt=cursor.source_id)
            entries = entries.filter(condition)
    entries = entries.order_by("-finished_on", "-id")[:count]
    return [
        ActivityCandidate(
            "completion",
            entry.id,
            timezone.make_aware(datetime.combine(entry.finished_on, time.min), current_timezone),
            entry,
        )
        for entry in entries
        if entry.finished_on is not None
    ]


def _encode_cursor(candidate: ActivityCandidate) -> str:
    return signing.dumps(
        {
            "occurred_at": candidate.occurred_at.isoformat(),
            "source_rank": candidate.source_rank,
            "source_id": candidate.source_id,
        },
        salt=CURSOR_SALT,
        compress=True,
    )


def decode_cursor(value: str | None) -> ActivityCursor | None:
    if not value:
        return None
    try:
        payload = signing.loads(value, salt=CURSOR_SALT)
        occurred_at = datetime.fromisoformat(str(payload["occurred_at"]))
        source_rank = int(payload["source_rank"])
        source_id = int(payload["source_id"])
    except (KeyError, TypeError, ValueError, signing.BadSignature) as exc:
        raise ValueError("Invalid timeline cursor") from exc
    if timezone.is_naive(occurred_at) or source_rank not in SOURCE_RANKS.values() or source_id < 1:
        raise ValueError("Invalid timeline cursor")
    return ActivityCursor(occurred_at, source_rank, source_id)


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
            "duration_minutes": first_int(metadata.get("duration_minutes")),
            "progress_unit": str(metadata.get("progress_unit") or "item"),
            "score": float(entry.score) if entry.score is not None else None,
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
        "score": summary["score"],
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
            "duration_minutes": first_int(metadata.get("duration_minutes")) or summary["duration_minutes"],
            "payload": {},
            "occurred_on": local_occurred_at.date(),
            "occurred_at": watch.watched_at,
            "precision": "datetime",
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
            "duration_minutes": None,
            "payload": _event_display_payload(event),
            "occurred_on": local_occurred_at.date(),
            "occurred_at": event.occurred_at,
            "precision": "datetime",
        }
    return {
        **common,
        "id": f"completion-{candidate.entry_id}",
        "kind": "completed",
        "episode_number": None,
        "episode_title": "",
        "duration_minutes": summary["duration_minutes"],
        "payload": {},
        "occurred_on": candidate.entry.finished_on,
        "occurred_at": None,
        "precision": "date",
    }


def timeline_page(user, *, cursor: ActivityCursor | None, limit: int) -> dict[str, Any]:
    completion_entry_ids = set(_completion_entries(user).values_list("id", flat=True))
    candidate_count = limit + 1
    candidates = [
        *_episode_candidates(user, cursor, candidate_count),
        *_event_candidates(user, completion_entry_ids, cursor, candidate_count),
        *_completion_candidates(user, cursor, candidate_count),
    ]
    candidates.sort(key=lambda candidate: candidate.sort_key, reverse=True)
    page = candidates[:limit]
    has_more = len(candidates) > limit
    summaries = _entry_summaries(user.id, page)
    snapshots = _structure_snapshots(page)
    return {
        "records": [_record(candidate, summaries[candidate.entry_id], snapshots) for candidate in page],
        "next_cursor": _encode_cursor(page[-1]) if has_more and page else None,
    }


def activity_counts_by_day(user, *, start_date: date, end_date: date) -> dict[date, int]:
    current_timezone = timezone.get_current_timezone()
    start_at = timezone.make_aware(datetime.combine(start_date, time.min), current_timezone)
    end_at = timezone.make_aware(datetime.combine(end_date + timedelta(days=1), time.min), current_timezone)
    completion_entries = _completion_entries(user)
    completion_entry_ids = set(completion_entries.values_list("id", flat=True))
    keys_by_day: dict[date, set[str]] = defaultdict(set)

    watches = EpisodeWatch.objects.filter(
        entry__user=user,
        watched_at__gte=start_at,
        watched_at__lt=end_at,
        watched_at_unknown=False,
    ).select_related("entry")
    for watch in watches.iterator(chunk_size=500):
        occurred_at = timezone.localtime(watch.watched_at, current_timezone)
        key = f"episode:{watch.entry_id}:{watch.watched_at.isoformat()}:{watch.entry.playthrough}"
        keys_by_day[occurred_at.date()].add(key)

    events = TrackingEvent.objects.filter(
        entry__user=user,
        occurred_at__gte=start_at,
        occurred_at__lt=end_at,
    ).select_related("entry__media")
    for event in events.iterator(chunk_size=500):
        if not _is_visible_tracking_event(event, completion_entry_ids):
            continue
        occurred_at = timezone.localtime(event.occurred_at, current_timezone)
        keys_by_day[occurred_at.date()].add(f"event:{event.id}")

    for entry in completion_entries.filter(finished_on__gte=start_date, finished_on__lte=end_date):
        keys_by_day[entry.finished_on].add(f"completion:{entry.id}")
    return {day: len(keys) for day, keys in keys_by_day.items()}
