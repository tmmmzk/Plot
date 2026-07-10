from django.db import migrations


class Migration(migrations.Migration):
    dependencies = [
        ("media", "0001_initial"),
    ]

    operations = [
        migrations.RenameIndex(
            model_name="mediaitem",
            old_name="media_media_media_t_90b8c3_idx",
            new_name="media_media_media_t_95833a_idx",
        ),
        migrations.RenameIndex(
            model_name="mediaitem",
            old_name="media_media_primary_fa93b0_idx",
            new_name="media_media_primary_5b98da_idx",
        ),
        migrations.RenameIndex(
            model_name="trackingentry",
            old_name="media_track_user_id_6eff46_idx",
            new_name="media_track_user_id_877958_idx",
        ),
    ]
