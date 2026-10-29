"""Tracking mutations and TV parent/season synchronization.

A TV season's watches are kept in episode_watches; the entry points here, episode watches included, put them
together.
Mutation entry points own their transaction; helpers run inside that transaction.
Acquire the media lock before entries or watches (see locking.py).
HTTP routes serialize the returned records and do not orchestrate synchronization.
"""
from datetime import datetime
from typing import Any

import httpx
from django.db import transaction
from django.db.models import Max
from django.shortcuts import get_object_or_404
from django.utils import timezone
from ninja.errors import HttpError

from apps.core.models import get_user_preferences
from apps.providers.types import ProviderSearchError

from .episode_watches import (
    fill_completed_episode_watches,
    fill_progress_episode_watches,
    normalize_watched_at,
    reconcile_episode_watches_with_progress,
    sync_entry_from_episode_watches,
)
from .locking import lock_episode_watch, lock_tracking_entry
from .models import EpisodeWatch, MediaItem, TrackingEntry
from .structures import get_or_refresh_structure, stored_structure_snapshot
from .tracking_events import record_change_events, record_created_event, tracking_snapshot
from .tracking_schemas import (
    ProgressAdjustmentIn,
    TrackingEntryCreateIn,
    TrackingEntryPatchIn,
)
from .tracking_state import (
    apply_status_invariants,
    first_int,
    normalize_notes,
    normalize_progress,
    normalize_score,
    normalize_total,
    validate_status,
)
from .tv_tracking import released_season_groups, season_groups
from .url_validation import normalize_optional_url

TV_PARENT_MIRRORED_FIELDS = (
    "status",
    "progress",
    "total",
    "score",
    "started_on",
    "finished_on",
    "started_on_unknown",
    "finished_on_unknown",
    "notes",
)


def create_tracking_entry(
    user,
    media: MediaItem,
    payload: TrackingEntryCreateIn,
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
    category = payload.library_category_override or ""
    if "library_category_override" not in payload.model_fields_set:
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
    progress = normalize_progress(payload.progress, total)
    entry = TrackingEntry(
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
        started_on=started_on,
        finished_on=finished_on,
        started_on_unknown=started_on_unknown,
        finished_on_unknown=finished_on_unknown,
        notes=normalize_notes(payload.notes),
    )
    apply_status_invariants(entry, None, get_user_preferences(user))
    entry.save(force_insert=True)
    record_created_event(entry)
    fill_completed_episode_watches(entry)
    fill_progress_episode_watches(entry)
    return entry


def load_tv_season_groups(
    media: MediaItem, *, suppress_errors: bool = True, specials: bool = False,
) -> list[dict[str, Any]]:
    try:
        structure = get_or_refresh_structure(media)
    except (ProviderSearchError, httpx.HTTPError, ValueError, TypeError):
        if not suppress_errors:
            raise
        return []
    return season_groups(structure, specials=specials)


def tv_season_groups(media: MediaItem) -> list[dict[str, Any]]:
    """Read TV groups already collected before the current DB transaction."""
    snapshot = stored_structure_snapshot(media)
    if snapshot is None or not isinstance(snapshot.payload, dict):
        return []
    return season_groups(snapshot.payload)


def set_synced_status(entry: TrackingEntry, status: str, *, source: str) -> None:
    if entry.status == status:
        return
    before = tracking_snapshot(entry)
    previous_status = entry.status
    entry.status = status
    apply_status_invariants(entry, previous_status, get_user_preferences(entry.user))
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




def latest_season_entry(parent: TrackingEntry, season_number: int) -> TrackingEntry | None:
    return (
        TrackingEntry.objects.select_for_update()
        .filter(user=parent.user, media=parent.media, season_number=season_number)
        .order_by("-playthrough", "-id")
        .first()
    )


def ensure_episode_season_entry(
    parent: TrackingEntry,
    season_number: int,
    groups: list[dict[str, Any]],
) -> TrackingEntry:
    """The season record a watch goes to, started from its group when there is none. The groups include the specials,
    so a special's record has its own title and episode count."""
    entry = latest_season_entry(parent, season_number)
    if entry is not None:
        return entry
    group = next(
        (item for item in groups if first_int(item.get("number")) == season_number),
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


def released_tv_season_numbers(media: MediaItem, groups: list[dict[str, Any]] | None = None) -> set[int]:
    return {
        season_number
        for group in released_season_groups(
            groups if groups is not None else tv_season_groups(media),
            timezone.localdate(),
        )
        if (season_number := first_int(group.get("number"))) is not None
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


def sync_parent_status_to_active_season(
    parent: TrackingEntry,
    status: str,
    groups: list[dict[str, Any]] | None = None,
) -> None:
    if parent.media.media_type != MediaItem.MediaType.TV or parent.season_number is not None:
        return
    seasons = tv_season_entries_for_parent(parent)
    if not seasons:
        season_groups = groups if groups is not None else tv_season_groups(parent.media)
        group = next((group for group in season_groups if first_int(group.get("number")) == 1), None)
        if group is None:
            return
        active = create_synced_season_entry(parent, group, status, source="parent_status_sync")
    else:
        active = seasons[min(seasons)]
    set_synced_status(active, status, source="parent_status_sync")


def active_tv_season_for_progress(
    parent: TrackingEntry,
    delta: int,
    groups: list[dict[str, Any]] | None = None,
) -> TrackingEntry | None:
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

    season_groups = groups if groups is not None else tv_season_groups(parent.media)
    released_numbers = released_tv_season_numbers(parent.media, season_groups)
    next_group = next(
        (
            group
            for group in sorted(season_groups, key=lambda item: first_int(item.get("number")) or 0)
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


def apply_parent_tv_completion(
    parent: TrackingEntry,
    status: str,
    groups: list[dict[str, Any]] | None = None,
) -> int:
    if parent.media.media_type != MediaItem.MediaType.TV or parent.season_number is not None:
        return 0
    preferences = get_user_preferences(parent.user)
    if status != TrackingEntry.Status.COMPLETED or not preferences.complete_all_tv_seasons:
        return 0

    groups = groups if groups is not None else tv_season_groups(parent.media)
    targets = released_season_groups(groups, timezone.localdate())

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
    payload: TrackingEntryCreateIn,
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
    source_entry = lock_tracking_entry(user, entry_id)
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


def record_episode_watch(
    user,
    entry_id: int,
    season_number: int,
    *,
    episode_number: int,
    provider_episode_id: str,
    watched_at: datetime | None,
) -> TrackingEntry:
    """A watch of one episode under this TV series record; returns the season record it went to."""
    parent = get_object_or_404(
        TrackingEntry.objects.select_related("media"),
        id=entry_id,
        user=user,
        season_number__isnull=True,
        media__media_type=MediaItem.MediaType.TV,
    )
    if season_number < 0 or episode_number < 1:
        raise HttpError(400, "Invalid episode number")
    provider_episode_id = provider_episode_id.strip()
    if len(provider_episode_id) > 120:
        raise HttpError(400, "Episode provider ID is too long")
    # A special's watch makes the specials' own record, from the season the series lists for them.
    groups = load_tv_season_groups(parent.media, specials=True)
    with transaction.atomic():
        parent = lock_tracking_entry(
            user, entry_id, season_number__isnull=True, media__media_type=MediaItem.MediaType.TV,
        )
        entry = ensure_episode_season_entry(parent, season_number, groups)
        watch = (
            EpisodeWatch.objects.select_for_update()
            .filter(entry=entry, episode_number=episode_number, watched_at_unknown=True)
            .order_by("id")
            .first()
        )
        if watch is None:
            EpisodeWatch.objects.create(
                entry=entry,
                episode_number=episode_number,
                provider_episode_id=provider_episode_id,
                watched_at=normalize_watched_at(watched_at),
                watched_at_unknown=False,
            )
        else:
            watch.provider_episode_id = provider_episode_id or watch.provider_episode_id
            watch.watched_at = normalize_watched_at(watched_at)
            watch.watched_at_unknown = False
            watch.save(update_fields=["provider_episode_id", "watched_at", "watched_at_unknown", "updated_at"])
        sync_entry_from_episode_watches(entry, source="episode_watch", resume=True)
        sync_tv_parent_from_seasons(entry.user, entry.media, source="episode_watch")
    return entry


@transaction.atomic
def delete_episode_watch(user, watch_id: int) -> TrackingEntry:
    """Remove one watch; returns the season record it was under."""
    watch = lock_episode_watch(user, watch_id)
    entry = watch.entry
    watch.delete()
    sync_entry_from_episode_watches(entry, source="episode_watch_delete", resume=False)
    sync_tv_parent_from_seasons(entry.user, entry.media, source="episode_watch_delete")
    return entry


def create_tv_season_tracking(user, entry_id: int, season_number: int, payload: TrackingEntryCreateIn):
    parent_entry = get_object_or_404(
        TrackingEntry.objects.select_related("media"),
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
        (
            item
            for item in structure.get("groups", [])
            if isinstance(item, dict) and str(item.get("id")) == str(season_number)
        ),
        None,
    )
    if group is None:
        raise HttpError(404, "시즌을 찾지 못했습니다")
    with transaction.atomic():
        parent_entry = lock_tracking_entry(
            user, entry_id, season_number__isnull=True, media__media_type=MediaItem.MediaType.TV,
        )
        return create_tv_parent_with_season(
            parent_entry,
            group,
            payload,
            source="season_tracking_created",
        )


def adjust_library_progress(user, entry_id: int, payload: ProgressAdjustmentIn):
    if payload.delta not in {-1, 1}:
        raise HttpError(400, "Progress delta must be either -1 or 1")
    current = get_object_or_404(
        TrackingEntry.objects.select_related("media"),
        id=entry_id,
        user=user,
    )
    groups = (
        load_tv_season_groups(current.media)
        if current.media.media_type == MediaItem.MediaType.TV and current.season_number is None
        else None
    )
    with transaction.atomic():
        return _adjust_library_progress(user, entry_id, payload, groups)


def _adjust_library_progress(
    user,
    entry_id: int,
    payload: ProgressAdjustmentIn,
    groups: list[dict[str, Any]] | None,
):
    entry = lock_tracking_entry(user, entry_id)
    target = entry
    is_tv_parent = entry.media.media_type == MediaItem.MediaType.TV and entry.season_number is None
    if is_tv_parent:
        target = active_tv_season_for_progress(entry, payload.delta, groups)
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
            sync_tv_parent_from_seasons(target.user, target.media, source="progress_adjustment")
    if is_tv_parent:
        entry.refresh_from_db()
    return entry


def update_library_item(user, entry_id: int, payload: TrackingEntryPatchIn):
    current = get_object_or_404(
        TrackingEntry.objects.select_related("media"),
        id=entry_id,
        user=user,
    )
    groups = (
        load_tv_season_groups(current.media)
        if current.media.media_type == MediaItem.MediaType.TV
        and current.season_number is None
        and (
            payload.status is not None and payload.status != current.status
            or payload.progress is not None and payload.progress != float(current.progress)
        )
        else None
    )
    with transaction.atomic():
        return _update_library_item(user, entry_id, payload, groups)


def _update_library_item(
    user,
    entry_id: int,
    payload: TrackingEntryPatchIn,
    groups: list[dict[str, Any]] | None,
):
    requested_entry = lock_tracking_entry(user, entry_id)
    entry = requested_entry
    if (
        requested_entry.media.media_type == MediaItem.MediaType.TV
        and requested_entry.season_number is None
    ):
        attached_season = (
            TrackingEntry.objects.select_for_update()
            .select_related("media")
            .filter(parent_entry=requested_entry)
            .first()
        )
        if attached_season is not None:
            entry = attached_season
    before = tracking_snapshot(entry)
    payload_data = payload.dict(exclude_unset=True)
    for field in ("progress", "started_on_unknown", "finished_on_unknown", "notes"):
        if field in payload_data and payload_data[field] is None:
            raise HttpError(400, f"{field} cannot be null")
    previous_status = entry.status
    if "status" in payload_data:
        entry.status = validate_status(payload_data["status"])
    # The total first: progress sent with it is held to the new total, not the one it replaces.
    if "total" in payload_data:
        entry.total = normalize_total(payload_data["total"])
    if "progress" in payload_data:
        entry.progress = normalize_progress(payload_data["progress"], entry.total)
    if "score" in payload_data:
        entry.score = normalize_score(payload_data["score"])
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
    apply_status_invariants(entry, previous_status, get_user_preferences(user))
    entry.save()
    record_change_events(entry, before, source="patch")
    if "progress" in payload_data and payload_data.get("status") != TrackingEntry.Status.COMPLETED:
        requested_progress = normalize_progress(payload_data["progress"], entry.total)
        reconcile_episode_watches_with_progress(entry, before["progress"], requested_progress)
        if entry.media.media_type == MediaItem.MediaType.TV and entry.season_number is not None:
            sync_entry_from_episode_watches(entry, source="progress_patch", resume=False)
            sync_tv_parent_from_seasons(entry.user, entry.media, source="progress_patch")
    fill_completed_episode_watches(entry)
    synced_season_count = 0
    if entry.status != previous_status and requested_entry.season_number is None:
        preferences = get_user_preferences(user)
        if entry.status == TrackingEntry.Status.COMPLETED and preferences.complete_all_tv_seasons:
            synced_season_count = apply_parent_tv_completion(requested_entry, entry.status, groups)
        else:
            sync_parent_status_to_active_season(requested_entry, entry.status, groups)
    elif entry.status != previous_status:
        synced_season_count = apply_parent_tv_completion(entry, entry.status)
    if entry.season_number is not None:
        sync_tv_parent_from_seasons(entry.user, entry.media, source="status_patch")
    response_entry = requested_entry if requested_entry.id != entry.id else entry
    response_entry.refresh_from_db()
    return response_entry, synced_season_count


@transaction.atomic
def delete_library_item(user, entry_id: int):
    entry = lock_tracking_entry(user, entry_id)
    root = entry
    if entry.media.media_type == MediaItem.MediaType.TV and entry.parent_entry_id is not None:
        root = get_object_or_404(TrackingEntry.objects.select_for_update(), id=entry.parent_entry_id, user=user)
    deleted_ids = [root.id, *root.season_entries.values_list("id", flat=True)]
    root.delete()
    return deleted_ids
