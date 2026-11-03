from django.db import migrations
from django.db.models import Count


def keep_latest_episode_rows(apps, schema_editor):
    """Leave each episode the row readers used to pick: the most recently saved one."""
    ReleaseEvent = apps.get_model("media", "ReleaseEvent")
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
        events.exclude(id=keep_id).delete()


class Migration(migrations.Migration):
    dependencies = [("media", "0069_unique_media_slugs")]

    operations = [
        migrations.RunPython(keep_latest_episode_rows, migrations.RunPython.noop),
    ]
