from django.db import migrations, models
import django.db.models.deletion


class Migration(migrations.Migration):
    dependencies = [("media", "0015_generalize_release_events")]

    operations = [
        migrations.AddField(
            model_name="trackingentry",
            name="parent_entry",
            field=models.ForeignKey(
                blank=True,
                null=True,
                on_delete=django.db.models.deletion.CASCADE,
                related_name="season_entries",
                to="media.trackingentry",
            ),
        ),
    ]
