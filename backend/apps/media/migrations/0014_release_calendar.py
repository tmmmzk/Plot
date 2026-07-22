import django.db.models.deletion
from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("media", "0013_mediastructuresnapshot")]

    operations = [
        migrations.CreateModel(
            name="ReleaseEvent",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("source", models.SlugField(max_length=80)),
                ("source_event_id", models.CharField(max_length=120)),
                ("episode_number", models.PositiveIntegerField()),
                ("airs_at", models.DateTimeField()),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                ("updated_at", models.DateTimeField(auto_now=True)),
                (
                    "media",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="release_events",
                        to="media.mediaitem",
                    ),
                ),
            ],
            options={
                "ordering": ["airs_at", "episode_number", "id"],
                "indexes": [
                    models.Index(fields=["airs_at"], name="media_release_air_idx"),
                    models.Index(fields=["media", "airs_at"], name="media_release_item_air_idx"),
                ],
            },
        ),
        migrations.CreateModel(
            name="ReleaseScheduleSync",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("source", models.SlugField(max_length=80)),
                ("refreshed_at", models.DateTimeField()),
                (
                    "media",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="release_schedule_syncs",
                        to="media.mediaitem",
                    ),
                ),
            ],
        ),
        migrations.AddConstraint(
            model_name="releaseevent",
            constraint=models.UniqueConstraint(
                fields=("media", "source", "episode_number"),
                name="unique_media_release_episode",
            ),
        ),
        migrations.AddConstraint(
            model_name="releaseevent",
            constraint=models.UniqueConstraint(
                fields=("source", "source_event_id"),
                name="unique_release_source_event",
            ),
        ),
        migrations.AddConstraint(
            model_name="releaseevent",
            constraint=models.CheckConstraint(
                condition=models.Q(("episode_number__gte", 1)),
                name="release_episode_number_gte_1",
            ),
        ),
        migrations.AddConstraint(
            model_name="releaseschedulesync",
            constraint=models.UniqueConstraint(
                fields=("media", "source"),
                name="unique_media_release_sync",
            ),
        ),
    ]
