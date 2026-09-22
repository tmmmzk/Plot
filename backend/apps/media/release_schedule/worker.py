from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import timedelta

from django.db import transaction
from django.db.models import Q
from django.utils import timezone

from apps.media.models import MediaItem, ReleaseScheduleSync, TrackingEntry
from apps.media.release_store import mark_schedule_failed
from apps.media.release_types import ReleaseScheduleError

from .policy import INACTIVE_SCHEDULE_STATUSES, schedule_source_for_media


@dataclass(frozen=True)
class ScheduleWorkerResult:
    claimed_count: int = 0
    refreshed_count: int = 0
    failed_count: int = 0


def _actively_consumed_media() -> dict[int, MediaItem]:
    entries = (
        TrackingEntry.objects.filter(season_number__isnull=True)
        .select_related("media")
        .order_by("user_id", "media_id", "-playthrough", "-id")
    )
    latest: dict[tuple[int, int], TrackingEntry] = {}
    for entry in entries.iterator(chunk_size=500):
        latest.setdefault((entry.user_id, entry.media_id), entry)
    return {
        entry.media_id: entry.media
        for entry in latest.values()
        if entry.status not in INACTIVE_SCHEDULE_STATUSES
        and schedule_source_for_media(entry.media) is not None
    }


def _ensure_schedule_states(media_by_id: dict[int, MediaItem], now) -> None:
    existing = set(
        ReleaseScheduleSync.objects.filter(media_id__in=media_by_id).values_list("media_id", "source")
    )
    missing = []
    for media in media_by_id.values():
        source = schedule_source_for_media(media)
        if source is None or (media.id, source) in existing:
            continue
        missing.append(ReleaseScheduleSync(
            media=media,
            source=source,
            status=ReleaseScheduleSync.Status.PENDING,
            next_refresh_at=now,
        ))
    if missing:
        ReleaseScheduleSync.objects.bulk_create(missing, ignore_conflicts=True)


def claim_due_schedule_media(*, limit: int = 100, now=None) -> tuple[uuid.UUID, list[MediaItem]]:
    now = now or timezone.now()
    media_by_id = _actively_consumed_media()
    if not media_by_id:
        return uuid.uuid4(), []
    _ensure_schedule_states(media_by_id, now)
    token = uuid.uuid4()
    lease_until = now + timedelta(minutes=10)
    with transaction.atomic():
        states = list(
            ReleaseScheduleSync.objects.select_for_update(skip_locked=True)
            .filter(media_id__in=media_by_id)
            .filter(Q(next_refresh_at__isnull=True) | Q(next_refresh_at__lte=now))
            .filter(Q(lease_expires_at__isnull=True) | Q(lease_expires_at__lt=now))
            .order_by("next_refresh_at", "id")[: max(1, limit)]
        )
        if states:
            ReleaseScheduleSync.objects.filter(id__in=[state.id for state in states]).update(
                status=ReleaseScheduleSync.Status.PENDING,
                last_attempted_at=now,
                lease_token=token,
                lease_expires_at=lease_until,
            )
    return token, [media_by_id[state.media_id] for state in states]


def run_due_schedule_refresh(*, limit: int = 100, now=None) -> ScheduleWorkerResult:
    from apps.media.releases import sync_release_events

    token, media = claim_due_schedule_media(limit=limit, now=now)
    if not media:
        return ScheduleWorkerResult()
    failed = 0
    refreshed = 0
    try:
        result = sync_release_events(media)
        refreshed = result.media_count
    except ReleaseScheduleError:
        failed = ReleaseScheduleSync.objects.filter(
            media_id__in=[item.id for item in media],
            status=ReleaseScheduleSync.Status.FAILED,
        ).count()
        refreshed = len(media) - failed
    except Exception as exc:
        failed = len(media)
        refreshed = 0
        for item in media:
            mark_schedule_failed(item, schedule_source_for_media(item) or "metadata", str(exc))
    finally:
        ReleaseScheduleSync.objects.filter(lease_token=token).update(lease_token=None, lease_expires_at=None)
    return ScheduleWorkerResult(len(media), refreshed, failed)
