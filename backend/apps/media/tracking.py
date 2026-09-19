"""Tracking mutations and TV parent/season synchronization.

Mutation entry points own their transaction; helpers run inside that transaction.
HTTP routes serialize the returned records and do not orchestrate synchronization.
"""
import math
from datetime import date, datetime
from decimal import Decimal
from typing import Any

import httpx
from django.core.exceptions import ValidationError
from django.core.validators import URLValidator
from django.db import transaction
from django.db.models import Max
from django.shortcuts import get_object_or_404
from django.utils import timezone
from ninja.errors import HttpError

from apps.core.models import get_user_preferences
from apps.providers.types import ProviderSearchError

from .models import EpisodeWatch, MediaItem, TrackingEntry, TrackingEvent
from .structures import get_or_refresh_structure
from .tracking_schemas import (
    AddLibraryItemIn,
    ProgressAdjustmentIn,
    TrackingEntryCreateIn,
    TrackingEntryPatchIn,
)

MAX_PROGRESS = 10_000_000
MAX_REPEATS = 10_000
MAX_NOTES_LENGTH = 20_000
MAX_URL_LENGTH = 2048
MAX_SEASON_EPISODES = 1000


http_url_validator = URLValidator(schemes=["http", "https"])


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


def first_int(*values: Any) -> int | None:
    for value in values:
        if value in (None, ""):
            continue
        try:
            return int(value)
        except (TypeError, ValueError):
            continue
    return None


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


def validate_date_range(started_on: date | None, finished_on: date | None) -> None:
    if started_on and finished_on and started_on > finished_on:
        raise HttpError(400, "Start date cannot be after finish date")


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
    category = payload.library_category
    if category and category not in MediaItem.MediaType.values:
        raise HttpError(400, "보관 분류가 올바르지 않습니다")
    if not category:
        category = TrackingEntry.objects.filter(user=user, media=media).exclude(library_category="").values_list("library_category", flat=True).first() or ""
    else:
        TrackingEntry.objects.filter(user=user, media=media).update(library_category=category)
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
        library_category=category,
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


@transaction.atomic
def create_library_tracking(user, entry_id: int, payload: TrackingEntryCreateIn):
    source_entry = get_object_or_404(
        TrackingEntry.objects.select_for_update().select_related("media"),
        id=entry_id,
        user=user,
    )
    if source_entry.media.media_type == MediaItem.MediaType.TV and source_entry.season_number is None:
        raise HttpError(400, "TV 시청 기록은 시즌을 선택해서 추가해 주세요")
    if source_entry.media.media_type == MediaItem.MediaType.TV:
        template = source_entry.parent_entry or (
            TrackingEntry.objects.select_for_update()
            .filter(
                user=user,
                media=source_entry.media,
                season_number__isnull=True,
            )
            .order_by("-playthrough", "-id")
            .first()
        )
        if template is None:
            raise HttpError(409, "시즌 기록을 연결할 상위 기록이 없습니다")
        return create_tv_parent_with_season(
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
    entry = create_tracking_entry(
        user,
        source_entry.media,
        payload,
        season_number=source_entry.season_number,
        season_title=source_entry.season_title,
        season_poster_url=source_entry.season_poster_url,
        season_total=source_entry.total,
    )
    return entry


@transaction.atomic
def create_tv_season_tracking(user, entry_id: int, season_number: int, payload: TrackingEntryCreateIn):
    parent_entry = get_object_or_404(
        TrackingEntry.objects.select_for_update().select_related("media"),
        id=entry_id,
        user=user,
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
    return entry


@transaction.atomic
def adjust_library_progress(user, entry_id: int, payload: ProgressAdjustmentIn):
    if payload.delta not in {-1, 1}:
        raise HttpError(400, "Progress delta must be either -1 or 1")
    entry = get_object_or_404(
        TrackingEntry.objects.select_for_update().select_related("media"),
        id=entry_id,
        user=user,
    )
    target = entry
    is_tv_parent = entry.media.media_type == MediaItem.MediaType.TV and entry.season_number is None
    if is_tv_parent:
        target = active_tv_season_for_progress(entry, payload.delta)
        if target is None:
            return entry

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
    return entry


@transaction.atomic
def update_library_item(user, entry_id: int, payload: TrackingEntryPatchIn):
    requested_entry = get_object_or_404(
        TrackingEntry.objects.select_for_update().select_related("media"),
        id=entry_id,
        user=user,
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
    if "library_category" in payload_data:
        category = payload_data["library_category"]
        if category not in ["", *MediaItem.MediaType.values]:
            raise HttpError(400, "보관 분류가 올바르지 않습니다")
        # Category belongs to this user's title, including all seasons/playthroughs.
        TrackingEntry.objects.filter(user=user, media=entry.media).update(library_category=category)
        entry.library_category = category
        requested_entry.library_category = category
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
        preferences = get_user_preferences(user)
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
        preferences = get_user_preferences(user)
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
    return response_entry, synced_season_count


@transaction.atomic
def delete_library_item(user, entry_id: int):
    entry = get_object_or_404(
        TrackingEntry.objects.select_for_update().select_related("media"),
        id=entry_id,
        user=user,
    )
    root = entry
    if entry.media.media_type == MediaItem.MediaType.TV and entry.parent_entry_id is not None:
        root = get_object_or_404(TrackingEntry.objects.select_for_update(), id=entry.parent_entry_id, user=user)
    deleted_ids = [root.id, *root.season_entries.values_list("id", flat=True)]
    root.delete()
    return deleted_ids
