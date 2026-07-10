from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [
        ("media", "0002_rename_auto_indexes"),
    ]

    operations = [
        migrations.RemoveConstraint(
            model_name="trackingentry",
            name="unique_user_media_tracking",
        ),
        migrations.AlterField(
            model_name="trackingentry",
            name="repeats",
            field=models.PositiveIntegerField(default=1),
        ),
        migrations.AddIndex(
            model_name="trackingentry",
            index=models.Index(fields=["user", "media"], name="media_track_user_id_453c95_idx"),
        ),
    ]
