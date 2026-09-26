from django.db import migrations


class Migration(migrations.Migration):
    dependencies = [
        ("media", "0030_media_summary_state"),
    ]

    operations = [
        migrations.DeleteModel(
            name="MediaSummaryState",
        ),
    ]
