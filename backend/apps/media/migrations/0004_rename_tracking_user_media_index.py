from django.db import migrations


class Migration(migrations.Migration):
    dependencies = [
        ("media", "0003_allow_multiple_tracking_entries"),
    ]

    operations = [
        migrations.RenameIndex(
            model_name="trackingentry",
            new_name="media_track_user_id_3183a5_idx",
            old_name="media_track_user_id_453c95_idx",
        ),
    ]
