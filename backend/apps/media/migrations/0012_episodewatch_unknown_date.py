from django.db import migrations, models


MAX_SEASON_EPISODES = 1000


def fill_completed_seasons(apps, schema_editor):
    TrackingEntry = apps.get_model("media", "TrackingEntry")
    EpisodeWatch = apps.get_model("media", "EpisodeWatch")
    entries = TrackingEntry.objects.filter(
        season_number__isnull=False,
        status="completed",
        total__gt=0,
        total__lte=MAX_SEASON_EPISODES,
    ).iterator()
    for entry in entries:
        existing = set(
            EpisodeWatch.objects.filter(entry_id=entry.id).values_list("episode_number", flat=True)
        )
        EpisodeWatch.objects.bulk_create(
            [
                EpisodeWatch(
                    entry_id=entry.id,
                    episode_number=episode_number,
                    watched_at=None,
                    watched_at_unknown=True,
                )
                for episode_number in range(1, entry.total + 1)
                if episode_number not in existing
            ],
            batch_size=250,
        )


class Migration(migrations.Migration):
    atomic = False
    dependencies = [("media", "0011_episodewatch")]

    operations = [
        migrations.AlterField(
            model_name="episodewatch",
            name="watched_at",
            field=models.DateTimeField(blank=True, null=True),
        ),
        migrations.AddField(
            model_name="episodewatch",
            name="watched_at_unknown",
            field=models.BooleanField(default=False),
        ),
        migrations.RunPython(fill_completed_seasons, migrations.RunPython.noop),
        migrations.AddConstraint(
            model_name="episodewatch",
            constraint=models.CheckConstraint(
                condition=(
                    models.Q(("watched_at__isnull", True), ("watched_at_unknown", True))
                    | models.Q(("watched_at__isnull", False), ("watched_at_unknown", False))
                ),
                name="episode_watch_date_state_valid",
            ),
        ),
    ]
