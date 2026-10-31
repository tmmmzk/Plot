from django.db import migrations, models

from apps.media.tracking_events import legacy_event_origin

# Every event keeps who made it, so activity no longer reads it from the source's prefix: a season the user added
# (`season_tracking_created`) shared the `season_` that marked a series record's changes its season made, and was
# left out of activity. The stored events get theirs by the rule restoring an older backup follows too.


def fill_origins(apps, schema_editor):
    TrackingEvent = apps.get_model("media", "TrackingEvent")
    origins: dict[str, list[int]] = {}
    events = TrackingEvent.objects.values_list("id", "entry__kind", "payload__source").order_by("id")
    for event_id, entry_kind, source in events.iterator(chunk_size=5000):
        origin = legacy_event_origin(entry_kind, source if isinstance(source, str) else "")
        if origin != "user":
            origins.setdefault(origin, []).append(event_id)
    for origin, ids in origins.items():
        for start in range(0, len(ids), 5000):
            TrackingEvent.objects.filter(id__in=ids[start:start + 5000]).update(origin=origin)


class Migration(migrations.Migration):
    dependencies = [
        ("media", "0067_tracking_kind_constraints"),
    ]

    operations = [
        migrations.AddField(
            model_name="trackingevent",
            name="origin",
            field=models.CharField(
                choices=[("user", "User"), ("season", "Season"), ("provider", "Provider")], default="user", max_length=10,
            ),
        ),
        migrations.RunPython(fill_origins, migrations.RunPython.noop),
        migrations.AddConstraint(
            model_name="trackingevent",
            constraint=models.CheckConstraint(
                condition=models.Q(origin__in=["user", "season", "provider"]), name="tracking_event_origin",
            ),
        ),
    ]
