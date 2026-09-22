from datetime import timedelta

from django.db import migrations, models
from django.db.models import Q
from django.utils import timezone


def backfill_release_schedule_domain(apps, schema_editor):
    ReleaseEvent = apps.get_model("media", "ReleaseEvent")
    ReleaseScheduleSync = apps.get_model("media", "ReleaseScheduleSync")
    database = schema_editor.connection.alias

    for event in ReleaseEvent.objects.using(database).iterator(chunk_size=500):
        scheduled_on = timezone.localtime(event.airs_at).date() if event.airs_at else None
        if event.kind == "episode":
            season = event.season_number or 0
            event_key = f"episode:{season}:{event.episode_number}"
        else:
            event_key = f"release:{event.source_event_id}"
        event.scheduled_on = scheduled_on
        event.scheduled_at = event.airs_at if event.precision == "datetime" else None
        event.event_key = event_key
        event.save(update_fields=["scheduled_on", "scheduled_at", "event_key", "airs_at"])

    now = timezone.now()
    ReleaseScheduleSync.objects.using(database).filter(last_attempted_at__isnull=True).update(
        last_attempted_at=models.F("refreshed_at"),
        next_refresh_at=now + timedelta(days=1),
        status="ready",
    )


class Migration(migrations.Migration):
    dependencies = [("media", "0026_medialist_cover_focus")]

    operations = [
        migrations.AddField(
            model_name="releaseevent",
            name="event_key",
            field=models.CharField(blank=True, max_length=160),
        ),
        migrations.AddField(
            model_name="releaseevent",
            name="status",
            field=models.CharField(
                choices=[("scheduled", "Scheduled"), ("cancelled", "Cancelled")],
                default="scheduled",
                max_length=20,
            ),
        ),
        migrations.AddField(
            model_name="releaseevent",
            name="scheduled_on",
            field=models.DateField(blank=True, null=True),
        ),
        migrations.AddField(
            model_name="releaseevent",
            name="scheduled_at",
            field=models.DateTimeField(blank=True, null=True),
        ),
        migrations.AddField(
            model_name="releaseevent",
            name="cancelled_at",
            field=models.DateTimeField(blank=True, null=True),
        ),
        migrations.AlterField(
            model_name="releaseevent",
            name="airs_at",
            field=models.DateTimeField(blank=True, null=True),
        ),
        migrations.AddField(
            model_name="releaseschedulesync",
            name="status",
            field=models.CharField(
                choices=[
                    ("pending", "Pending"),
                    ("ready", "Ready"),
                    ("failed", "Failed"),
                    ("unsupported", "Unsupported"),
                ],
                default="ready",
                max_length=20,
            ),
        ),
        migrations.AddField(
            model_name="releaseschedulesync",
            name="last_attempted_at",
            field=models.DateTimeField(blank=True, null=True),
        ),
        migrations.AddField(
            model_name="releaseschedulesync",
            name="next_refresh_at",
            field=models.DateTimeField(blank=True, db_index=True, null=True),
        ),
        migrations.AddField(
            model_name="releaseschedulesync",
            name="lease_token",
            field=models.UUIDField(blank=True, null=True),
        ),
        migrations.AddField(
            model_name="releaseschedulesync",
            name="lease_expires_at",
            field=models.DateTimeField(blank=True, null=True),
        ),
        migrations.AddField(
            model_name="releaseschedulesync",
            name="last_error",
            field=models.CharField(blank=True, max_length=500),
        ),
        migrations.RemoveConstraint(
            model_name="releaseevent",
            name="unique_release_source_event",
        ),
        migrations.RunPython(backfill_release_schedule_domain, migrations.RunPython.noop),
        migrations.AlterField(
            model_name="releaseevent",
            name="scheduled_on",
            field=models.DateField(),
        ),
        migrations.AlterField(
            model_name="releaseschedulesync",
            name="refreshed_at",
            field=models.DateTimeField(blank=True, null=True),
        ),
        migrations.AddConstraint(
            model_name="releaseevent",
            constraint=models.UniqueConstraint(
                fields=("media", "source", "source_event_id"),
                name="unique_media_release_source_event",
            ),
        ),
        migrations.AddConstraint(
            model_name="releaseevent",
            constraint=models.UniqueConstraint(
                condition=~Q(event_key=""),
                fields=("media", "source", "event_key"),
                name="unique_media_release_event_key",
            ),
        ),
        migrations.AddConstraint(
            model_name="releaseevent",
            constraint=models.CheckConstraint(
                condition=(
                    Q(precision="date", scheduled_at__isnull=True)
                    | Q(precision="datetime", scheduled_at__isnull=False)
                ),
                name="release_event_precision_schedule_valid",
            ),
        ),
        migrations.AddIndex(
            model_name="releaseevent",
            index=models.Index(fields=["status", "scheduled_on"], name="media_release_day_idx"),
        ),
        migrations.AlterModelOptions(
            name="releaseevent",
            options={"ordering": ["scheduled_on", "scheduled_at", "episode_number", "id"]},
        ),
    ]
