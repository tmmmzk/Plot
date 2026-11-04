from django.db import migrations
from django.db.models import OuterRef, Subquery
from django.utils import timezone


def _what_it_sends(rules) -> set[tuple]:
    return {
        ("before", rule.lead_minutes) if rule.delivery_mode == "before" else ("digest", rule.digest_time)
        for rule in rules
    }


def merge_rules(apps, schema_editor):
    """Fold each user's per-channel rules into one set of settings that every channel sends.

    The rules of switched-on channels decide, so a channel left off does not change what the others send. A mode any
    of them used stays on, with the oldest such rule's time; a work excluded by any rule stays excluded. A channel
    without a rule that is on is switched off, so nothing starts arriving there that did not before.

    Delivery holds back what was due before the last change. The settings keep their rules' last change, so a channel
    that keeps sending what it sent loses nothing to the deploy; a channel that now sends something else counts as
    changed now, so it starts with what comes due from here on rather than a burst of what is already due.
    """
    NotificationChannel = apps.get_model("notifications", "NotificationChannel")
    NotificationRule = apps.get_model("notifications", "NotificationRule")
    NotificationSettings = apps.get_model("notifications", "NotificationSettings")
    now = timezone.now()
    user_ids = NotificationChannel.objects.order_by().values_list("user_id", flat=True).distinct()
    for user_id in user_ids:
        channels = list(NotificationChannel.objects.filter(user_id=user_id))
        rules = list(
            NotificationRule.objects.filter(channel__user_id=user_id)
            .prefetch_related("excluded_media")
            .order_by("created_at", "id")
        )
        rules_on = {
            channel.id: [rule for rule in rules if rule.channel_id == channel.id and rule.enabled]
            for channel in channels
        }
        switched_on = [channel for channel in channels if channel.enabled and rules_on[channel.id]]
        NotificationChannel.objects.filter(user_id=user_id, enabled=True).exclude(
            id__in=[channel.id for channel in switched_on],
        ).update(enabled=False)

        deciding = [rule for channel in switched_on for rule in rules_on[channel.id]] or rules
        deciding.sort(key=lambda rule: (rule.created_at, rule.id))
        before = [rule for rule in deciding if rule.delivery_mode == "before"]
        digest = [rule for rule in deciding if rule.delivery_mode == "daily_digest"]
        values = {"release_enabled": bool(before) or not digest, "digest_enabled": bool(digest)}
        if before:
            values["lead_minutes"] = before[0].lead_minutes
        if digest:
            values["digest_time"] = digest[0].digest_time
        settings = NotificationSettings.objects.create(user_id=user_id, **values)
        # Exclusions come from every rule, so a channel switched back on later still skips what it skipped.
        settings.excluded_media.set({media.id for rule in rules for media in rule.excluded_media.all()})
        if deciding:
            NotificationSettings.objects.filter(pk=settings.pk).update(
                updated_at=max(rule.updated_at for rule in deciding),
            )

        sends = set()
        if values["release_enabled"]:
            sends.add(("before", values.get("lead_minutes", 60)))
        if values["digest_enabled"]:
            sends.add(("digest", values["digest_time"]))
        changed = [channel.id for channel in switched_on if _what_it_sends(rules_on[channel.id]) != sends]
        NotificationChannel.objects.filter(id__in=changed).update(updated_at=now)


def move_deliveries_to_channels(apps, schema_editor):
    """Key each delivery by its rule's channel, keeping one per channel and release (or day) and preferring a sent one.

    A delivery sent before its rule moved to another channel still names the old one, so the rule decides.
    """
    NotificationRule = apps.get_model("notifications", "NotificationRule")
    rule_channel = Subquery(NotificationRule.objects.filter(pk=OuterRef("rule_id")).values("channel_id")[:1])
    for model_name, key in (
        ("ReleaseNotificationDelivery", "release_event_id"),
        ("DigestNotificationDelivery", "digest_date"),
    ):
        model = apps.get_model("notifications", model_name)
        model.objects.update(channel_id=rule_channel)
        kept = set()
        doomed = []
        rows = model.objects.values_list("id", "channel_id", key, "status")
        for delivery_id, channel_id, value, _status in sorted(rows, key=lambda row: (row[3] != "sent", row[0])):
            if (channel_id, value) in kept:
                doomed.append(delivery_id)
            else:
                kept.add((channel_id, value))
        model.objects.filter(id__in=doomed).delete()


class Migration(migrations.Migration):
    dependencies = [
        ("notifications", "0008_notification_settings"),
    ]

    operations = [
        migrations.RunPython(merge_rules, migrations.RunPython.noop),
        migrations.RunPython(move_deliveries_to_channels, migrations.RunPython.noop),
    ]
