from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, time, timedelta

from django.conf import settings
from django.db import transaction
from django.db.models import F, Prefetch, Q
from django.utils import timezone

from apps.core.korean import josa
from apps.media.models import MediaItem, ReleaseEvent, TrackingEntry
from apps.media.release_dates import release_day
from apps.media.release_events import release_batches, release_descriptor
from apps.media.releases import latest_schedule_entries

from .models import (
    DigestNotificationDelivery,
    NotificationChannel,
    NotificationSettings,
    ReleaseNotificationDelivery,
)
from .sender import send_notification

DIGEST_ITEM_LIMIT = 30
# A release known only by its day is announced on the morning of that day.
DATE_ONLY_NOTIFY_TIME = time(9, 0)
NOTIFIED_STATUSES = frozenset({TrackingEntry.Status.PLANNED, TrackingEntry.Status.IN_PROGRESS})


@dataclass(frozen=True)
class DispatchResult:
    discovered_count: int = 0
    sent_count: int = 0
    failed_count: int = 0

    def __add__(self, other: DispatchResult) -> DispatchResult:
        return DispatchResult(
            self.discovered_count + other.discovered_count,
            self.sent_count + other.sent_count,
            self.failed_count + other.failed_count,
        )


def _event_schedule_phrase(event: ReleaseEvent, *, today) -> str:
    local_airtime = timezone.localtime(event.airs_at)
    event_date = release_day(event) or local_airtime.date()
    if event_date == today:
        date_label = "오늘"
    elif event_date == today + timedelta(days=1):
        date_label = "내일"
    else:
        date_label = f"{event_date.month}월 {event_date.day}일"
    if event.precision == ReleaseEvent.Precision.DATETIME:
        return f"{date_label} {local_airtime:%H:%M}에"
    if date_label in {"오늘", "내일"}:
        return date_label
    return f"{date_label}에"


def release_notification_message(batch: list[ReleaseEvent], *, now=None) -> tuple[str, str]:
    """One message for events released together, naming every one of them."""
    event = batch[0]
    descriptor = release_descriptor(batch)
    schedule = _event_schedule_phrase(event, today=timezone.localdate(now))
    if event.kind == ReleaseEvent.Kind.EPISODE:
        title = f"🔔 방영 예정 알림 - {event.media.title}"
        body = f"**{event.media.title}**의 {josa(descriptor, '이')} {schedule} 방영될 예정이에요."
    else:
        title = f"🔔 공개 예정 알림 - {event.media.title}"
        body = f"**{event.media.title}**의 {descriptor} 일정은 {schedule} 예정되어 있어요."
    return title, body


def digest_notification_message(
    delivery: DigestNotificationDelivery,
    events: list[ReleaseEvent],
) -> tuple[str, str]:
    target_date = delivery.target_date
    title = f"🔔 일정 요약 - {target_date:%Y-%m-%d}"
    lines: list[str] = []
    # Episodes released together share a line.
    batches = release_batches(events)
    for batch in batches[:DIGEST_ITEM_LIMIT]:
        event = batch[0]
        prefix = ""
        if event.precision == ReleaseEvent.Precision.DATETIME:
            prefix = f"{timezone.localtime(event.airs_at):%H:%M} · "
        lines.append(f"• {prefix}{event.media.title} · {release_descriptor(batch)}")
    remaining = len(batches) - len(lines)
    if remaining > 0:
        lines.append(f"• 그 외 {remaining}개 일정")
    return title, "\n".join(lines)


def _notified_entries(
    notification_settings: NotificationSettings,
    entries: dict[int, TrackingEntry],
) -> dict[int, TrackingEntry]:
    excluded_media_ids = {media.id for media in notification_settings.excluded_media.all()}
    return {
        media_id: entry
        for media_id, entry in entries.items()
        if media_id not in excluded_media_ids and entry.status in NOTIFIED_STATUSES
    }


def _event_queryset(entries: dict[int, TrackingEntry]):
    return ReleaseEvent.objects.filter(media_id__in=entries).select_related("media").defer("media__metadata")


def _aware_local(local_date, local_time):
    return timezone.make_aware(
        datetime.combine(local_date, local_time),
        timezone.get_current_timezone(),
    )


def _scheduled_for_event(notification_settings: NotificationSettings, event: ReleaseEvent):
    if (day := release_day(event)) is not None:
        return _aware_local(day, DATE_ONLY_NOTIFY_TIME)
    return event.airs_at - timedelta(minutes=notification_settings.lead_minutes)


def _delivery_deadline(event: ReleaseEvent, scheduled_for, grace):
    """When a notification stops being sent or retried.

    A timed release stops at its air time, but never sooner than the grace after the notification time,
    so an at-the-time notification still goes out. A date-only release lasts until the end of its day in
    the server's time zone and no later, since a message sent after it would name a past day.
    """
    if (day := release_day(event)) is not None:
        return _aware_local(day + timedelta(days=1), time.min)
    return max(event.airs_at, scheduled_for + grace)


def _claim_delivery(model, delivery_id: int, *, now, retry_delay, stale_processing, max_attempts) -> bool:
    retry_cutoff = now - retry_delay
    stale_cutoff = now - stale_processing
    claimable = (
        Q(status="pending")
        | Q(status="failed", attempt_count__lt=max_attempts, last_attempted_at__lte=retry_cutoff)
        | Q(status="failed", attempt_count__lt=max_attempts, last_attempted_at__isnull=True)
        | Q(status="processing", attempt_count__lt=max_attempts, last_attempted_at__lte=stale_cutoff)
    )
    claimed = model.objects.filter(pk=delivery_id).filter(claimable).update(
        status="processing",
        attempt_count=F("attempt_count") + 1,
        last_attempted_at=now,
        error="",
    )
    return bool(claimed)


def dispatch_due_release_notifications(*, now=None) -> DispatchResult:
    now = now or timezone.now()
    grace = timedelta(minutes=max(int(settings.PLOT_NOTIFICATION_GRACE_MINUTES), 1))
    retry_delay = timedelta(seconds=max(int(settings.PLOT_NOTIFICATION_RETRY_SECONDS), 30))
    stale_processing = timedelta(seconds=max(int(settings.PLOT_NOTIFICATION_PROCESSING_TIMEOUT_SECONDS), 60))
    max_attempts = max(int(settings.PLOT_NOTIFICATION_MAX_ATTEMPTS), 1)
    total = DispatchResult()

    user_settings = NotificationSettings.objects.filter(
        Q(release_enabled=True) | Q(digest_enabled=True),
        user__is_active=True,
        user__notification_channels__enabled=True,
    ).distinct().select_related("user").prefetch_related(
        Prefetch("excluded_media", queryset=MediaItem.objects.only("id")),
        Prefetch(
            "user__notification_channels",
            queryset=NotificationChannel.objects.filter(enabled=True),
            to_attr="enabled_channels",
        ),
    )

    for notification_settings in user_settings.iterator(chunk_size=100):
        entries = _notified_entries(notification_settings, latest_schedule_entries(notification_settings.user))
        if not entries:
            continue
        for channel in notification_settings.user.enabled_channels:
            if notification_settings.release_enabled:
                total += _dispatch_before(
                    notification_settings,
                    channel,
                    entries,
                    now=now,
                    grace=grace,
                    retry_delay=retry_delay,
                    stale_processing=stale_processing,
                    max_attempts=max_attempts,
                )
            if notification_settings.digest_enabled:
                total += _dispatch_digest(
                    notification_settings,
                    channel,
                    entries,
                    now=now,
                    retry_delay=retry_delay,
                    stale_processing=stale_processing,
                    max_attempts=max_attempts,
                )
    return total


def _dispatch_before(
    notification_settings: NotificationSettings,
    channel: NotificationChannel,
    entries: dict[int, TrackingEntry],
    *,
    now,
    grace,
    retry_delay,
    stale_processing,
    max_attempts,
) -> DispatchResult:
    lead = timedelta(minutes=notification_settings.lead_minutes)
    # A date-only event can only be due on its own day; a timed one is looked for within a day of now.
    events = _event_queryset(entries).filter(
        Q(precision=ReleaseEvent.Precision.DATE, release_date=timezone.localdate(now))
        | Q(
            precision=ReleaseEvent.Precision.DATETIME,
            airs_at__gte=now - timedelta(days=1) - grace,
            airs_at__lte=now + lead + timedelta(days=1),
        ),
    ).order_by("airs_at", "id")
    # A notification that was already due when the settings or channel last changed is not newly sent, so
    # widening the settings or switching a channel back on does not send a burst of late notifications at once.
    changed_at = max(notification_settings.release_changed_at, channel.updated_at)
    discovered_count = 0
    sent_count = 0
    failed_count = 0

    due = []
    scheduled = {}
    for event in events:
        scheduled_for = _scheduled_for_event(notification_settings, event)
        if scheduled_for <= now < _delivery_deadline(event, scheduled_for, grace):
            due.append(event)
            scheduled[event.id] = scheduled_for
    # One query for the channel's deliveries, so notifications already sent cost nothing on each pass.
    existing = {
        delivery.release_event_id: delivery
        for delivery in ReleaseNotificationDelivery.objects.filter(channel=channel, release_event_id__in=scheduled)
    }

    # Episodes released together go out as one message. Each keeps its own delivery, so one that joins the batch
    # after the message went out is still sent, and one already sent is not named again.
    for batch in release_batches(due):
        if not any(
            _may_send(existing.get(event.id), scheduled[event.id], changed_at=changed_at, max_attempts=max_attempts)
            for event in batch
        ):
            continue
        claimed, created = _claim_batch(
            channel, batch, scheduled, entries,
            now=now, changed_at=changed_at, retry_delay=retry_delay,
            stale_processing=stale_processing, max_attempts=max_attempts,
        )
        discovered_count += created
        if not claimed:
            continue

        title, body = release_notification_message(claimed, now=now)
        success, error = send_notification(
            channel,
            title=title,
            body=body,
            image_url=claimed[0].media.poster_url,
        )
        deliveries = ReleaseNotificationDelivery.objects.filter(
            channel=channel, release_event_id__in=[event.id for event in claimed],
        )
        if success:
            deliveries.update(
                status=ReleaseNotificationDelivery.Status.SENT,
                sent_at=timezone.now(),
                error="",
            )
            sent_count += 1
        else:
            deliveries.update(
                status=ReleaseNotificationDelivery.Status.FAILED,
                error=(error or "알림을 전송하지 못했습니다")[:255],
            )
            failed_count += 1

    return DispatchResult(discovered_count, sent_count, failed_count)


def _may_send(delivery: ReleaseNotificationDelivery | None, scheduled_for, *, changed_at, max_attempts) -> bool:
    """Whether an event's delivery, or its absence, still leaves the event to be sent to the channel."""
    if delivery is None:
        return scheduled_for >= changed_at
    if delivery.status == ReleaseNotificationDelivery.Status.SENT:
        return False
    return delivery.status == ReleaseNotificationDelivery.Status.PENDING or delivery.attempt_count < max_attempts


@transaction.atomic
def _claim_batch(
    channel: NotificationChannel,
    batch: list[ReleaseEvent],
    scheduled: dict[int, datetime],
    entries: dict[int, TrackingEntry],
    *,
    now,
    changed_at,
    retry_delay,
    stale_processing,
    max_attempts,
) -> tuple[list[ReleaseEvent], int]:
    """Claim a batch's deliveries as one, returning the events claimed and how many deliveries were created.

    Workers take turns on a channel, so two that overlap cannot each claim part of a batch and send it in pieces,
    and a worker stopped partway claims none of it.
    """
    list(NotificationChannel.objects.select_for_update().filter(pk=channel.pk).values_list("pk", flat=True))
    current = {
        delivery.release_event_id: delivery
        for delivery in ReleaseNotificationDelivery.objects.filter(
            channel=channel, release_event_id__in=[event.id for event in batch],
        )
    }
    claimed = []
    created_count = 0
    for event in batch:
        delivery = current.get(event.id)
        if not _may_send(delivery, scheduled[event.id], changed_at=changed_at, max_attempts=max_attempts):
            continue
        delivery, created = _prepared_delivery(channel, event, scheduled[event.id], delivery, entries)
        created_count += int(created)
        if _claim_delivery(
            ReleaseNotificationDelivery,
            delivery.id,
            now=now,
            retry_delay=retry_delay,
            stale_processing=stale_processing,
            max_attempts=max_attempts,
        ):
            claimed.append(event)
    return claimed, created_count


def _prepared_delivery(
    channel: NotificationChannel,
    event: ReleaseEvent,
    scheduled_for,
    delivery: ReleaseNotificationDelivery | None,
    entries: dict[int, TrackingEntry],
) -> tuple[ReleaseNotificationDelivery, bool]:
    """The event's delivery to the channel, created if missing and brought up to date otherwise."""
    if delivery is None:
        delivery, created = ReleaseNotificationDelivery.objects.get_or_create(
            channel=channel,
            release_event=event,
            defaults={
                "tracking_entry": entries[event.media_id],
                "scheduled_for": scheduled_for,
            },
        )
        if created:
            return delivery, True
    updates = {}
    if delivery.tracking_entry_id != entries[event.media_id].id:
        updates["tracking_entry"] = entries[event.media_id]
    if delivery.scheduled_for != scheduled_for:
        updates["scheduled_for"] = scheduled_for
    if updates:
        ReleaseNotificationDelivery.objects.filter(pk=delivery.pk).update(**updates)
    return delivery, False


def _dispatch_digest(
    notification_settings: NotificationSettings,
    channel: NotificationChannel,
    entries: dict[int, TrackingEntry],
    *,
    now,
    retry_delay,
    stale_processing,
    max_attempts,
) -> DispatchResult:
    local_now = timezone.localtime(now)
    digest_date = local_now.date()
    scheduled_for = _aware_local(digest_date, notification_settings.digest_time)
    if scheduled_for > now:
        return DispatchResult()
    # Like a single notification, a digest whose time had passed when the settings or channel last changed is not
    # newly sent, so switching it on after its time starts tomorrow instead of sending one at once.
    changed_at = max(notification_settings.digest_changed_at, channel.updated_at)
    if scheduled_for < changed_at and not DigestNotificationDelivery.objects.filter(
        channel=channel, digest_date=digest_date,
    ).exists():
        return DispatchResult()
    day_start = _aware_local(digest_date, datetime.min.time())
    day_end = day_start + timedelta(days=1)
    events = list(
        _event_queryset(entries).filter(
            Q(precision=ReleaseEvent.Precision.DATE, release_date=digest_date)
            | Q(precision=ReleaseEvent.Precision.DATETIME, airs_at__gte=day_start, airs_at__lt=day_end),
        ).order_by("airs_at", "media__title", "id")
    )
    if not events:
        return DispatchResult()

    delivery, created = DigestNotificationDelivery.objects.get_or_create(
        channel=channel,
        digest_date=digest_date,
        defaults={
            "target_date": digest_date,
            "scheduled_for": scheduled_for,
        },
    )
    if delivery.status != DigestNotificationDelivery.Status.SENT:
        updates = {}
        if delivery.target_date != digest_date:
            updates["target_date"] = digest_date
        if delivery.scheduled_for != scheduled_for:
            updates["scheduled_for"] = scheduled_for
        if updates:
            DigestNotificationDelivery.objects.filter(pk=delivery.pk).update(**updates)

    if not _claim_delivery(
        DigestNotificationDelivery,
        delivery.id,
        now=now,
        retry_delay=retry_delay,
        stale_processing=stale_processing,
        max_attempts=max_attempts,
    ):
        return DispatchResult(discovered_count=int(created))

    delivery.refresh_from_db()
    title, body = digest_notification_message(delivery, events)
    success, error = send_notification(channel, title=title, body=body)
    if success:
        DigestNotificationDelivery.objects.filter(pk=delivery.pk).update(
            status=DigestNotificationDelivery.Status.SENT,
            sent_at=timezone.now(),
            error="",
        )
        return DispatchResult(discovered_count=int(created), sent_count=1)
    DigestNotificationDelivery.objects.filter(pk=delivery.pk).update(
        status=DigestNotificationDelivery.Status.FAILED,
        error=(error or "알림을 전송하지 못했습니다")[:255],
    )
    return DispatchResult(discovered_count=int(created), failed_count=1)
