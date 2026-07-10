from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [
        ("media", "0005_scope_provider_ids_by_media_type"),
    ]

    operations = [
        migrations.AddField(
            model_name="trackingentry",
            name="finished_on_unknown",
            field=models.BooleanField(default=False),
        ),
        migrations.AddField(
            model_name="trackingentry",
            name="started_on_unknown",
            field=models.BooleanField(default=False),
        ),
    ]
