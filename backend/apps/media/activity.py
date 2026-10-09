from __future__ import annotations

from dataclasses import dataclass
from datetime import date, datetime, time
from typing import Any

from django.db.models import Case, Exists, F, FloatField, OuterRef, Q, QuerySet, TextField, Value, When
from django.db.models.fields.json import KT
from django.db.models.functions import Cast, Coalesce
from django.utils import timezone

from .image_sources import custom_artwork_image_url, media_image_url
from .media_summary import media_summary
from .tracking_contract import activity_change, activity_record, classification_payload, stored_item_summary
from .models import EpisodeWatch, MediaStructureSnapshot, TrackingEntry, TrackingEvent, UserMediaArtwork
from .tracking import first_int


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
        # The stats count watches by the same (record, moment) pair (`stats._Row`).
        if self.source == "episode":
            return f"episode:{self.entry_id}:{self.occurred_at.isoformat()}:{self.entry.playthrough}"
        return f"{self.source}:{self.source_id}"

    @property
    def entry_id(self) -> int:
        return self.entry.id


# A JSON number, or a string holding one, as a backup may carry it.
NUMERIC_TEXT = r"^\s*[-+]?([0-9]+\.?[0-9]*|\.[0-9]+)([eE][-+]?[0-9]+)?\s*$"


def _completion_q(record: str = "") -> Q:
    """A record whose finishing day stands for its completion: it has a known date, and no seasons or dated
    watches that show the viewing themselves. `record` is the lookup from the filtered rows to the record."""
    record_id = OuterRef(f"{record.removesuffix('__')}_id" if record else "pk")
    return (
        Q(**{f"{record}finished_on__isnull": False, f"{record}finished_on_unknown": False})
        & ~Exists(TrackingEntry.objects.filter(parent_entry_id=record_id))
        & ~Exists(EpisodeWatch.objects.filter(entry_id=record_id, watched_at__isnull=False, watched_at_unknown=False))
    )


def completion_entries(user, *, start_date: date | None = None, end_date: date | None = None) -> QuerySet[TrackingEntry]:
    entries = TrackingEntry.objects.filter(_completion_q(), user=user)
    if start_date is not None:
        entries = entries.filter(finished_on__gte=start_date)
    if end_date is not None:
        entries = entries.filter(finished_on__lte=end_date)
    return entries


def _payload_number(key: str):
    return Case(
        When(**{f"payload__{key}__regex": NUMERIC_TEXT}, then=Cast(KT(f"payload__{key}"), FloatField())),
        default=None,
        output_field=FloatField(),
    )


def activity_events(user) -> QuerySet[TrackingEvent]:
    """The user's tracking events the timeline shows as activities; the heatmap and month headings count these.

    Automatic metadata updates and a series record copying its season are not the user's doing. A finished
    record shows on its finishing day instead of its change to completed. A TV season's progress follows its
    watches, so only going back counts, and the season changes its watches made are left to the watches.
    """
    events = TrackingEvent.objects.filter(entry__user=user).annotate(
        activity_source=Coalesce(KT("payload__source"), Value(""), output_field=TextField()),
        status_to=Coalesce(KT("payload__to"), Value(""), output_field=TextField()),
        progress_from=_payload_number("from"),
        progress_to=_payload_number("to"),
    )
    going_back = Q(
        kind="progress_changed", progress_from__isnull=False, progress_to__isnull=False,
        progress_to__lt=F("progress_from"),
    )
    tv_season = Q(entry__media__media_type="tv", entry__season_number__isnull=False)
    tv_season_activity = going_back | (~Q(kind="progress_changed") & ~Q(activity_source__in=TV_EPISODE_SOURCES))
    finished = Q(kind="status_changed", status_to=TrackingEntry.Status.COMPLETED) & _completion_q("entry__")
    return (
        events.exclude(activity_source__in=AUTOMATED_ACTIVITY_SOURCES)
        .exclude(activity_source__startswith="season_")
        .exclude(finished)
        .filter(~tv_season | tv_season_activity)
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
    ).select_related("entry__media").defer("entry__notes", "entry__media__metadata")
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
    *,
    start_at: datetime | None = None,
    end_at: datetime | None = None,
) -> list[ActivityCandidate]:
    events = activity_events(user).select_related("entry__media").defer("entry__notes", "entry__media__metadata")
    if start_at is not None:
        events = events.filter(occurred_at__gte=start_at)
    if end_at is not None:
        events = events.filter(occurred_at__lt=end_at)
    return [
        ActivityCandidate("event", event.id, event.occurred_at, event.entry, event)
        for event in events.order_by("-occurred_at", "-id")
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


def _items(user_id: int, candidates: list[ActivityCandidate]) -> list[dict[str, Any]]:
    """Each work the activities belong to, once."""
    entries: dict[int, TrackingEntry] = {}
    for candidate in candidates:
        entries.setdefault(candidate.entry.media_id, candidate.entry)
    artworks = {
        artwork.media_id: artwork
        for artwork in UserMediaArtwork.objects.filter(user_id=user_id, media_id__in=entries)
    }
    items = []
    for media_id, entry in entries.items():
        media = entry.media
        poster_url = media_image_url(media_id, "poster", media.poster_url)
        artwork = artworks.get(media_id)
        if artwork is not None and artwork.poster_revision:
            poster_url = custom_artwork_image_url(media_id, "poster", artwork.poster_revision) or poster_url
        items.append({
            **stored_item_summary(media, poster_url),
            "id": media_id,
            "slug": media.slug,
            # The category is the work's, so any of its records gives it.
            "classification": classification_payload(media, entry.library_category),
            "progress_unit": media_summary(media)["progress_unit"],
        })
    return items


def _record(candidate: ActivityCandidate, snapshots) -> dict[str, Any]:
    local_occurred_at = timezone.localtime(candidate.occurred_at)
    common = {
        "activity_key": candidate.activity_key,
        "item_id": candidate.entry.media_id,
        "record": activity_record(candidate.entry),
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
            "episode": {"number": watch.episode_number, "title": str(metadata.get("title") or "")},
            "change": None,
            "occurred_on": local_occurred_at.date(),
            "occurred_at": watch.watched_at,
        }
    if candidate.source == "event":
        event = candidate.value
        assert isinstance(event, TrackingEvent)
        return {
            **common,
            "id": f"activity-{event.id}",
            "kind": event.kind,
            "episode": None,
            "change": activity_change(event.kind, event.payload),
            "occurred_on": local_occurred_at.date(),
            "occurred_at": event.occurred_at,
        }
    return {
        **common,
        "id": f"completion-{candidate.entry_id}",
        "kind": "completed",
        "episode": None,
        "change": None,
        "occurred_on": candidate.entry.finished_on,
        "occurred_at": None,
    }


def timeline_records(user) -> dict[str, Any]:
    finished = completion_entries(user).select_related("media").defer("notes", "media__metadata")
    candidates = [
        *_episode_candidates(user),
        *_event_candidates(user),
        *_completion_candidates(list(finished)),
    ]
    candidates.sort(key=lambda candidate: candidate.sort_key, reverse=True)
    snapshots = _structure_snapshots(candidates)
    return {
        "items": _items(user.id, candidates),
        "records": [_record(candidate, snapshots) for candidate in candidates],
    }
