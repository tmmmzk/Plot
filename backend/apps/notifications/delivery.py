from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, time, timedelta

from django.conf import settings
from django.db import transaction
from django.db.models import F, Prefetch, Q
from django.utils import timezone

from apps.core.korean import josa
from apps.media.categories import effective_category
from apps.media.models import MediaItem, ReleaseEvent, TrackingEntry
from apps.media.release_dates import release_day
from apps.media.release_events import release_batches, release_descriptor
from apps.media.releases import latest_schedule_entries

from .models import (
    DigestNotificationDelivery,
    NotificationRule,
    ReleaseNotificationDelivery,
)
from .sender import send_notification

DIGEST_ITEM_LIMIT = 30


@dataclass(frozen=True)
class DispatchResult:
    discovered_count: int = 0
    sent_count: int = 0
    failed_count: int = 0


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


def _entries_for_rule(
    rule: NotificationRule,
    entries: dict[int, TrackingEntry],
) -> dict[int, TrackingEntry]:
    excluded_media_ids = {media.id for media in rule.excluded_media.all()}
    categories = set(rule.media_types)
    tracking_statuses = set(rule.tracking_statuses)
    return {
        media_id: entry
        for media_id, entry in entries.items()
        if media_id not in excluded_media_ids
        and effective_category(entry.media, entry.library_category) in categories
        and entry.status in tracking_statuses
    }


def _event_queryset(rule: NotificationRule, entries: dict[int, TrackingEntry]):
    events = ReleaseEvent.objects.filter(
        media_id__in=entries,
        kind__in=rule.event_kinds,
    ).select_related("media").defer("media__metadata")
    if not rule.include_date_only:
        events = events.filter(precision=ReleaseEvent.Precision.DATETIME)
    return events


def _aware_local(local_date, local_time):
    return timezone.make_aware(
        datetime.combine(local_date, local_time),
        timezone.get_current_timezone(),
    )


def _scheduled_for_event(rule: NotificationRule, event: ReleaseEvent):
    if (day := release_day(event)) is not None:
        return _aware_local(day, rule.date_only_time)
    return event.airs_at - timedelta(minutes=rule.lead_minutes)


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
    discovered_count = 0
    sent_count = 0
    failed_count = 0
    entries_by_user: dict[int, dict[int, TrackingEntry]] = {}

    rules = NotificationRule.objects.filter(
        enabled=True,
        channel__enabled=True,
        channel__user__is_active=True,
    ).select_related("channel", "channel__user").prefetch_related(
        Prefetch("excluded_media", queryset=MediaItem.objects.only("id")),
    )

    for rule in rules.iterator(chunk_size=100):
        if rule.channel.user_id not in entries_by_user:
            entries_by_user[rule.channel.user_id] = latest_schedule_entries(rule.channel.user)
        entries = _entries_for_rule(rule, entries_by_user[rule.channel.user_id])
        if not entries:
            continue
        if rule.delivery_mode == NotificationRule.DeliveryMode.DAILY_DIGEST:
            result = _dispatch_digest_rule(
                rule,
                entries,
                now=now,
                retry_delay=retry_delay,
                stale_processing=stale_processing,
                max_attempts=max_attempts,
            )
        else:
            result = _dispatch_before_rule(
                rule,
                entries,
                now=now,
                grace=grace,
                retry_delay=retry_delay,
                stale_processing=stale_processing,
                max_attempts=max_attempts,
            )
        discovered_count += result.discovered_count
        sent_count += result.sent_count
        failed_count += result.failed_count

    return DispatchResult(
        discovered_count=discovered_count,
        sent_count=sent_count,
        failed_count=failed_count,
    )


def _dispatch_before_rule(
    rule: NotificationRule,
    entries: dict[int, TrackingEntry],
    *,
    now,
    grace,
    retry_delay,
    stale_processing,
    max_attempts,
) -> DispatchResult:
    lead = timedelta(minutes=rule.lead_minutes)
    # A date-only event can only be due on its own day; a timed one is looked for within a day of now.
    events = _event_queryset(rule, entries).filter(
        Q(precision=ReleaseEvent.Precision.DATE, release_date=timezone.localdate(now))
        | Q(
            precision=ReleaseEvent.Precision.DATETIME,
            airs_at__gte=now - timedelta(days=1) - grace,
            airs_at__lte=now + lead + timedelta(days=1),
        ),
    ).order_by("airs_at", "id")
    # A notification that was already due when the rule or channel last changed is not newly sent, so
    # widening a rule or switching it back on does not send a burst of late notifications at once.
    changed_at = max(rule.updated_at, rule.channel.updated_at)
    discovered_count = 0
    sent_count = 0
    failed_count = 0

    due = []
    scheduled = {}
    for event in events:
        scheduled_for = _scheduled_for_event(rule, event)
        if scheduled_for <= now < _delivery_deadline(event, scheduled_for, grace):
            due.append(event)
            scheduled[event.id] = scheduled_for
    # One query for the rule's deliveries, so notifications already sent cost nothing on each pass.
    existing = {
        delivery.release_event_id: delivery
        for delivery in ReleaseNotificationDelivery.objects.filter(rule=rule, release_event_id__in=scheduled)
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
            rule, batch, scheduled, entries,
            now=now, changed_at=changed_at, retry_delay=retry_delay,
            stale_processing=stale_processing, max_attempts=max_attempts,
        )
        discovered_count += created
        if not claimed:
            continue

        title, body = release_notification_message(claimed, now=now)
        success, error = send_notification(
            rule.channel,
            title=title,
            body=body,
            image_url=claimed[0].media.poster_url,
        )
        deliveries = ReleaseNotificationDelivery.objects.filter(
            rule=rule, release_event_id__in=[event.id for event in claimed],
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
    """Whether an event's delivery, or its absence, still leaves the event to be sent under the rule."""
    if delivery is None:
        return scheduled_for >= changed_at
    if delivery.status == ReleaseNotificationDelivery.Status.SENT:
        return False
    return delivery.status == ReleaseNotificationDelivery.Status.PENDING or delivery.attempt_count < max_attempts


@transaction.atomic
def _claim_batch(
    rule: NotificationRule,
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

    Workers take turns on a rule, so two that overlap cannot each claim part of a batch and send it in pieces,
    and a worker stopped partway claims none of it.
    """
    list(NotificationRule.objects.select_for_update().filter(pk=rule.pk).values_list("pk", flat=True))
    current = {
        delivery.release_event_id: delivery
        for delivery in ReleaseNotificationDelivery.objects.filter(
            rule=rule, release_event_id__in=[event.id for event in batch],
        )
    }
    claimed = []
    created_count = 0
    for event in batch:
        delivery = current.get(event.id)
        if not _may_send(delivery, scheduled[event.id], changed_at=changed_at, max_attempts=max_attempts):
            continue
        delivery, created = _prepared_delivery(rule, event, scheduled[event.id], delivery, entries)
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
    rule: NotificationRule,
    event: ReleaseEvent,
    scheduled_for,
    delivery: ReleaseNotificationDelivery | None,
    entries: dict[int, TrackingEntry],
) -> tuple[ReleaseNotificationDelivery, bool]:
    """The event's delivery under the rule, created if missing and brought up to date otherwise."""
    if delivery is None:
        delivery, created = ReleaseNotificationDelivery.objects.get_or_create(
            rule=rule,
            release_event=event,
            defaults={
                "channel": rule.channel,
                "tracking_entry": entries[event.media_id],
                "scheduled_for": scheduled_for,
            },
        )
        if created:
            return delivery, True
    updates = {}
    if delivery.channel_id != rule.channel_id:
        updates["channel"] = rule.channel
    if delivery.tracking_entry_id != entries[event.media_id].id:
        updates["tracking_entry"] = entries[event.media_id]
    if delivery.scheduled_for != scheduled_for:
        updates["scheduled_for"] = scheduled_for
    if updates:
        ReleaseNotificationDelivery.objects.filter(pk=delivery.pk).update(**updates)
    return delivery, False


def _dispatch_digest_rule(
    rule: NotificationRule,
    entries: dict[int, TrackingEntry],
    *,
    now,
    retry_delay,
    stale_processing,
    max_attempts,
) -> DispatchResult:
    local_now = timezone.localtime(now)
    digest_date = local_now.date()
    scheduled_for = _aware_local(digest_date, rule.digest_time)
    if scheduled_for > now:
        return DispatchResult()
    target_date = digest_date + timedelta(days=rule.digest_days_ahead)
    target_start = _aware_local(target_date, datetime.min.time())
    target_end = target_start + timedelta(days=1)
    events = list(
        _event_queryset(rule, entries).filter(
            Q(precision=ReleaseEvent.Precision.DATE, release_date=target_date)
            | Q(precision=ReleaseEvent.Precision.DATETIME, airs_at__gte=target_start, airs_at__lt=target_end),
        ).order_by("airs_at", "media__title", "id")
    )
    if not events:
        return DispatchResult()

    delivery, created = DigestNotificationDelivery.objects.get_or_create(
        rule=rule,
        digest_date=digest_date,
        defaults={
            "target_date": target_date,
            "scheduled_for": scheduled_for,
        },
    )
    if delivery.status != DigestNotificationDelivery.Status.SENT:
        updates = {}
        if delivery.target_date != target_date:
            updates["target_date"] = target_date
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
    success, error = send_notification(rule.channel, title=title, body=body)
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
