from django.db import migrations
from django.db.models import Count


def keep_latest_episode_rows(apps, schema_editor):
    """Leave each episode the row readers used to pick, the most recently saved one, with its deliveries.

    A delivery of a removed row moves to the kept row unless the kept row has one for the same rule; then a sent
    one wins, so an episode already announced is not announced again.
    """
    ReleaseEvent = apps.get_model("media", "ReleaseEvent")
    Delivery = apps.get_model("notifications", "ReleaseNotificationDelivery")
    database = schema_editor.connection.alias
    duplicate_groups = (
        ReleaseEvent.objects.using(database)
        .filter(kind="episode")
        .values("media_id", "source", "season_number", "episode_number")
        .annotate(event_count=Count("id"))
        .filter(event_count__gt=1)
    )

    for group in duplicate_groups.iterator(chunk_size=500):
        events = ReleaseEvent.objects.using(database).filter(
            media_id=group["media_id"],
            source=group["source"],
            kind="episode",
            season_number=group["season_number"],
            episode_number=group["episode_number"],
        )
        keep_id = events.order_by("-updated_at", "-id").values_list("id", flat=True).first()
        removed_ids = list(events.exclude(id=keep_id).values_list("id", flat=True))
        kept = {delivery.rule_id: delivery for delivery in Delivery.objects.using(database).filter(release_event_id=keep_id)}
        for delivery in Delivery.objects.using(database).filter(release_event_id__in=removed_ids).order_by("id"):
            current = kept.get(delivery.rule_id)
            if current is not None:
                if current.status == "sent" or delivery.status != "sent":
                    continue
                current.delete()
            delivery.release_event_id = keep_id
            delivery.save(update_fields=["release_event"])
            kept[delivery.rule_id] = delivery
        ReleaseEvent.objects.using(database).filter(id__in=removed_ids).delete()


class Migration(migrations.Migration):
    dependencies = [
        ("media", "0069_unique_media_slugs"),
        ("notifications", "0007_legacy_apprise_urls"),
    ]

    operations = [
        migrations.RunPython(keep_latest_episode_rows, migrations.RunPython.noop),
    ]
