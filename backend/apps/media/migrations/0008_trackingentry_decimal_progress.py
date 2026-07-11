from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [
        ("media", "0007_tracking_playthrough_and_activity"),
    ]

    operations = [
        migrations.AlterField(
            model_name="trackingentry",
            name="progress",
            field=models.DecimalField(decimal_places=1, default=0, max_digits=10),
        ),
    ]
