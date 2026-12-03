from __future__ import annotations

from dataclasses import dataclass
from datetime import UTC, date, datetime, time, timedelta
from typing import Any

from django.core import signing
from django.db.models import Case, Exists, F, FloatField, OuterRef, Q, QuerySet, TextField, Value, When
from django.db.models.fields.json import KT
from django.db.models.functions import Cast, Coalesce, TruncDate
from django.utils import timezone

from .image_sources import custom_artwork_image_url, media_image_url
from .media_summary import media_summary
from .tracking_contract import activity_change, activity_record, classification_payload, stored_item_summary
from .models import EpisodeWatch, MediaStructureSnapshot, TrackingEntry, TrackingEvent, UserMediaArtwork
from .tracking_state import first_int


TV_EPISODE_SOURCES = {
    "episode_watch",
    "episode_watch_update",
    "episode_watch_delete",
    "progress_adjustment",
    "progress_patch",
}

SOURCE_RANKS = {"completion": 1, "event": 2, "episode": 3}
TIMELINE_PAGE_SIZE = 100
TIMELINE_CURSOR_SALT = "media.timeline-page.v1"
MAX_TIMELINE_CURSOR_LENGTH = 512
TIMELINE_EPOCH = datetime(1970, 1, 1, tzinfo=UTC)


class TimelineCursorError(ValueError):
    """The cursor is not one the timeline gave."""


@dataclass(frozen=True)
class TimelinePosition:
    """An activity's place in the timeline (`ActivityCandidate.sort_key`); a page goes on from the activities after it.
    A completion has no moment of its own: it comes last on its finishing day."""

    day: date
    moment: datetime | None
    source_rank: int
    source_id: int

    @classmethod
    def of(cls, candidate: ActivityCandidate) -> TimelinePosition:
        moment = None if candidate.source == "completion" else candidate.occurred_at
        return cls(candidate.day, moment, candidate.source_rank, candidate.source_id)

    def encode(self) -> str:
        moment = None if self.moment is None else self.moment.isoformat()
        return signing.Signer(salt=TIMELINE_CURSOR_SALT).sign_object(
            [self.day.isoformat(), moment, self.source_rank, self.source_id],
        )

    @classmethod
    def decode(cls, cursor: str) -> TimelinePosition:
        if len(cursor) > MAX_TIMELINE_CURSOR_LENGTH:
            raise TimelineCursorError("Invalid cursor")
        try:
            day, moment, source_rank, source_id = signing.Signer(salt=TIMELINE_CURSOR_SALT).unsign_object(cursor)
            position = cls(
                date.fromisoformat(day), None if moment is None else datetime.fromisoformat(moment), source_rank, source_id,
            )
        except (signing.BadSignature, ValueError, TypeError) as exc:
            raise TimelineCursorError("Invalid cursor") from exc
        completion = position.source_rank == SOURCE_RANKS["completion"]
        if (
            type(position.source_rank) is not int or type(position.source_id) is not int
            or position.source_rank not in SOURCE_RANKS.values()
            or completion != (position.moment is None)
            or (position.moment is not None and position.moment.tzinfo is None)
        ):
            raise TimelineCursorError("Invalid cursor")
        return position


def _after(position: TimelinePosition | None, source: str, time_field: str) -> Q:
    """The watches or events after a position, on a query annotated with their `local_day`: an earlier day, or the
    same day earlier, or at the same moment after it by source and number. A completion comes last on its day."""
    if position is None:
        return Q()
    earlier_day = Q(local_day__lt=position.day)
    if position.moment is None:
        return earlier_day
    later_in_day = Q(**{f"{time_field}__lt": position.moment})
    rank = SOURCE_RANKS[source]
    if rank < position.source_rank:
        later_in_day |= Q(**{time_field: position.moment})
    elif rank == position.source_rank:
        later_in_day |= Q(**{time_field: position.moment, "id__lt": position.source_id})
    return earlier_day | (Q(local_day=position.day) & later_in_day)


def _completion_after(position: TimelinePosition | None) -> Q:
    """The completions after a position: an earlier finishing day, or the same day after it by number."""
    if position is None:
        return Q()
    same_day = Q(finished_on=position.day)
    if position.moment is None:
        same_day &= Q(id__lt=position.source_id)
    return Q(finished_on__lt=position.day) | same_day


@dataclass(frozen=True)
class ActivityCandidate:
    source: str
    source_id: int
    occurred_at: datetime
    entry: TrackingEntry
    value: EpisodeWatch | TrackingEvent | None = None
    # The day the database puts a watch or event on in the server's zone, which its pages are cut by.
    local_day: date | None = None

    @property
    def source_rank(self) -> int:
        return SOURCE_RANKS[self.source]

    @property
    def day(self) -> date:
        """The day the timeline shows it on, in the server's zone."""
        if self.source == "completion":
            assert self.entry.finished_on is not None
            return self.entry.finished_on
        return self.local_day or timezone.localdate(self.occurred_at)

    @property
    def sort_key(self) -> tuple[date, int, timedelta, int, int]:
        """Newest last: by day, then within a day by moment, a completion before all of the day's moments. Moments
        compare as their distance from a fixed instant, which a clock change does not make unequal to itself."""
        if self.source == "completion":
            return self.day, 0, timedelta(0), self.source_rank, self.source_id
        return self.day, 1, self.occurred_at - TIMELINE_EPOCH, self.source_rank, self.source_id

    @property
    def activity_key(self) -> str:
        # The stats count watches by the same (record, moment) pair (`stats._Row`).
        if self.source == "episode":
            return f"episode:{self.entry_id}:{self.occurred_at.isoformat()}:{self.entry.playthrough}"
        return f"{self.source}:{self.source_id}"

    @property
    def entry_id(self) -> int:
        return self.entry.id


def has_seasons() -> Exists:
    """Whether a series record has seasons."""
    return Exists(TrackingEntry.objects.filter(parent_entry_id=OuterRef("pk")))


def completion_entries(user) -> QuerySet[TrackingEntry]:
    """Records whose finishing day stands for their completion: a known date, and no seasons or dated watches that
    show the viewing themselves."""
    return (
        TrackingEntry.objects.filter(user=user, finished_on__isnull=False)
        .exclude(has_seasons())
        .exclude(Exists(EpisodeWatch.objects.filter(entry_id=OuterRef("pk"), watched_at__isnull=False)))
    )


def _progress_value(key: str):
    # A progress change holds numbers or null, as a database CHECK keeps it; other changes hold text and are not cast.
    return Case(When(kind="progress_changed", then=Cast(KT(f"payload__{key}"), FloatField())))


def user_events(user) -> QuerySet[TrackingEvent]:
    """The tracking events the user made (`TrackingEvent.Origin`): a series record following its season and the
    provider's data are not the user's doing. Each carries its `activity_source`, empty when it has none."""
    return (
        TrackingEvent.objects.filter(entry__user=user, origin=TrackingEvent.Origin.USER)
        .annotate(activity_source=Coalesce(KT("payload__source"), Value(""), output_field=TextField()))
    )


def activity_events(user) -> QuerySet[TrackingEvent]:
    """The user's events (`user_events`) the timeline shows as activities; the heatmap and month headings count these.

    A finished record shows on its finishing day instead of its change to completed. A TV season's progress follows
    its watches, so only going back counts, and the season changes its watches made are left to the watches.
    """
    events = user_events(user).annotate(progress_from=_progress_value("from"), progress_to=_progress_value("to"))
    going_back = Q(kind="progress_changed", progress_to__lt=F("progress_from"))
    tv_season = Q(entry__media__media_type="tv", entry__season_number__isnull=False)
    tv_season_activity = going_back | (~Q(kind="progress_changed") & ~Q(activity_source__in=TV_EPISODE_SOURCES))
    finished = Q(
        kind="status_changed",
        payload__contains={"to": TrackingEntry.Status.COMPLETED},
        entry__in=completion_entries(user),
    )
    return events.exclude(finished).filter(~tv_season | tv_season_activity)


def _episode_candidates(
    user,
    *,
    start_at: datetime | None = None,
    end_at: datetime | None = None,
    after: TimelinePosition | None = None,
    limit: int | None = None,
) -> list[ActivityCandidate]:
    watches = EpisodeWatch.objects.filter(
        entry__user=user,
        watched_at__isnull=False,
    ).select_related("entry__media").defer("entry__notes", "entry__media__metadata")
    if start_at is not None:
        watches = watches.filter(watched_at__gte=start_at)
    if end_at is not None:
        watches = watches.filter(watched_at__lt=end_at)
    watches = (
        watches.annotate(local_day=TruncDate("watched_at"))
        .filter(_after(after, "episode", "watched_at"))
        .order_by("-local_day", "-watched_at", "-id")
    )
    return [
        ActivityCandidate("episode", watch.id, watch.watched_at, watch.entry, watch, watch.local_day)
        for watch in (watches if limit is None else watches[:limit])
        if watch.watched_at is not None
    ]


def _event_candidates(
    user,
    *,
    start_at: datetime | None = None,
    end_at: datetime | None = None,
    after: TimelinePosition | None = None,
    limit: int | None = None,
) -> list[ActivityCandidate]:
    events = activity_events(user).select_related("entry__media").defer("entry__notes", "entry__media__metadata")
    if start_at is not None:
        events = events.filter(occurred_at__gte=start_at)
    if end_at is not None:
        events = events.filter(occurred_at__lt=end_at)
    events = (
        events.annotate(local_day=TruncDate("occurred_at"))
        .filter(_after(after, "event", "occurred_at"))
        .order_by("-local_day", "-occurred_at", "-id")
    )
    return [
        ActivityCandidate("event", event.id, event.occurred_at, event.entry, event, event.local_day)
        for event in (events if limit is None else events[:limit])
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
            "occurred_on": candidate.day,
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
            "occurred_on": candidate.day,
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


def timeline_records(user, cursor: str = "") -> dict[str, Any]:
    """A page of the timeline, newest first, and the cursor of the page after it when there is one. Each source gives
    its next activities, at most a page and one more, so the page is the newest of them all and the one more tells
    whether anything is left."""
    after = TimelinePosition.decode(cursor) if cursor else None
    fetch = TIMELINE_PAGE_SIZE + 1
    finished = (
        completion_entries(user).filter(_completion_after(after))
        .select_related("media").defer("notes", "media__metadata")
        .order_by("-finished_on", "-id")[:fetch]
    )
    candidates = [
        *_episode_candidates(user, after=after, limit=fetch),
        *_event_candidates(user, after=after, limit=fetch),
        *_completion_candidates(list(finished)),
    ]
    candidates.sort(key=lambda candidate: candidate.sort_key, reverse=True)
    page = candidates[:TIMELINE_PAGE_SIZE]
    next_cursor = TimelinePosition.of(page[-1]).encode() if len(candidates) > TIMELINE_PAGE_SIZE else None
    snapshots = _structure_snapshots(page)
    return {
        "items": _items(user.id, page),
        "records": [_record(candidate, snapshots) for candidate in page],
        "next_cursor": next_cursor,
    }
