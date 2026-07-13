from django.db import migrations, models
import django.db.models.deletion


class Migration(migrations.Migration):
    dependencies = [("media", "0010_trackingentry_tv_season")]

    operations = [
        migrations.CreateModel(
            name="EpisodeWatch",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("episode_number", models.PositiveIntegerField()),
                ("provider_episode_id", models.CharField(blank=True, max_length=120)),
                ("watched_at", models.DateTimeField()),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                ("updated_at", models.DateTimeField(auto_now=True)),
                (
                    "entry",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="episode_watches",
                        to="media.trackingentry",
                    ),
                ),
            ],
            options={"ordering": ["-watched_at", "-id"]},
        ),
        migrations.AddIndex(
            model_name="episodewatch",
            index=models.Index(fields=["entry", "episode_number"], name="media_episode_entry_num_idx"),
        ),
        migrations.AddConstraint(
            model_name="episodewatch",
            constraint=models.CheckConstraint(
                condition=models.Q(("episode_number__gte", 1)),
                name="episode_watch_number_gte_1",
            ),
        ),
    ]
