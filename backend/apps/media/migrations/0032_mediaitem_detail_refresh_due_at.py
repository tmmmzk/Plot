from django.db import migrations, models


# Existing rows are filled by the worker's summary resync when it starts.
class Migration(migrations.Migration):
    dependencies = [
        ("media", "0031_delete_mediasummarystate"),
    ]

    operations = [
        migrations.AddField(
            model_name="mediaitem",
            name="detail_refresh_due_at",
            field=models.DateTimeField(blank=True, null=True),
        ),
        migrations.AddIndex(
            model_name="mediaitem",
            index=models.Index(fields=["detail_refresh_due_at"], name="media_detail_refresh_due_idx"),
        ),
    ]
