from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("media", "0009_mediaitem_slug")]

    operations = [
        migrations.AddField(
            model_name="trackingentry",
            name="season_number",
            field=models.PositiveIntegerField(blank=True, null=True),
        ),
        migrations.AddField(
            model_name="trackingentry",
            name="season_poster_url",
            field=models.URLField(blank=True, max_length=2048),
        ),
        migrations.AddField(
            model_name="trackingentry",
            name="season_title",
            field=models.CharField(blank=True, max_length=255),
        ),
        migrations.RemoveConstraint(
            model_name="trackingentry",
            name="unique_user_media_playthrough",
        ),
        migrations.AddConstraint(
            model_name="trackingentry",
            constraint=models.UniqueConstraint(
                condition=models.Q(season_number__isnull=True),
                fields=("user", "media", "playthrough"),
                name="unique_user_media_playthrough",
            ),
        ),
        migrations.AddConstraint(
            model_name="trackingentry",
            constraint=models.UniqueConstraint(
                condition=models.Q(season_number__isnull=False),
                fields=("user", "media", "season_number", "playthrough"),
                name="unique_user_media_season_playthrough",
            ),
        ),
        migrations.AddIndex(
            model_name="trackingentry",
            index=models.Index(
                fields=["user", "media", "season_number"],
                name="media_track_user_season_idx",
            ),
        ),
    ]
