from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("media", "0014_release_calendar"),
    ]

    operations = [
        migrations.RemoveConstraint(
            model_name="releaseevent",
            name="unique_media_release_episode",
        ),
        migrations.RemoveConstraint(
            model_name="releaseevent",
            name="release_episode_number_gte_1",
        ),
        migrations.AddField(
            model_name="releaseevent",
            name="kind",
            field=models.CharField(
                choices=[("episode", "Episode"), ("release", "Release")],
                default="episode",
                max_length=20,
            ),
        ),
        migrations.AddField(
            model_name="releaseevent",
            name="label",
            field=models.CharField(blank=True, max_length=160),
        ),
        migrations.AddField(
            model_name="releaseevent",
            name="precision",
            field=models.CharField(
                choices=[("datetime", "Date and time"), ("date", "Date only")],
                default="datetime",
                max_length=20,
            ),
        ),
        migrations.AddField(
            model_name="releaseevent",
            name="season_number",
            field=models.PositiveIntegerField(blank=True, null=True),
        ),
        migrations.AlterField(
            model_name="releaseevent",
            name="episode_number",
            field=models.PositiveIntegerField(blank=True, null=True),
        ),
        migrations.AddConstraint(
            model_name="releaseevent",
            constraint=models.CheckConstraint(
                condition=(
                    models.Q(("episode_number__gte", 1), ("kind", "episode"))
                    | models.Q(("episode_number__isnull", True), ("kind", "release"))
                ),
                name="release_event_kind_fields_valid",
            ),
        ),
    ]
