from django.db import migrations, models


class Migration(migrations.Migration):
    # Apart from 0070, whose deletes leave deferred foreign key checks that block altering the table.
    dependencies = [("media", "0070_keep_latest_episode_rows")]

    operations = [
        migrations.AddConstraint(
            model_name="releaseevent",
            constraint=models.UniqueConstraint(
                condition=models.Q(kind="episode"),
                fields=("media", "source", "season_number", "episode_number"),
                name="unique_release_episode",
                nulls_distinct=False,
            ),
        ),
    ]
