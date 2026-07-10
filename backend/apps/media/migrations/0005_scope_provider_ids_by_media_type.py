from django.db import migrations, models


def populate_external_media_types(apps, schema_editor):
    MediaExternalId = apps.get_model("media", "MediaExternalId")
    MediaItem = apps.get_model("media", "MediaItem")
    media_types = dict(MediaItem.objects.values_list("id", "media_type"))
    for external_id in MediaExternalId.objects.all().iterator():
        external_id.media_type = media_types.get(external_id.media_id, "")
        external_id.save(update_fields=["media_type"])


class Migration(migrations.Migration):
    dependencies = [
        ("media", "0004_rename_tracking_user_media_index"),
    ]

    operations = [
        migrations.RemoveConstraint(
            model_name="mediaitem",
            name="unique_primary_provider_item",
        ),
        migrations.AddConstraint(
            model_name="mediaitem",
            constraint=models.UniqueConstraint(
                condition=~models.Q(primary_provider="") & ~models.Q(primary_provider_id=""),
                fields=("primary_provider", "primary_provider_id", "media_type"),
                name="unique_primary_provider_item",
            ),
        ),
        migrations.AlterField(
            model_name="mediaitem",
            name="poster_url",
            field=models.URLField(blank=True, max_length=2048),
        ),
        migrations.RemoveConstraint(
            model_name="mediaexternalid",
            name="unique_external_media_id",
        ),
        migrations.AddField(
            model_name="mediaexternalid",
            name="media_type",
            field=models.CharField(blank=True, default="", max_length=20),
            preserve_default=False,
        ),
        migrations.RunPython(populate_external_media_types, migrations.RunPython.noop),
        migrations.AlterField(
            model_name="mediaexternalid",
            name="media_type",
            field=models.CharField(
                choices=[
                    ("movie", "Movie"),
                    ("tv", "TV"),
                    ("anime", "Anime"),
                    ("manga", "Manga"),
                    ("game", "Game"),
                    ("book", "Book"),
                    ("comic", "Comic"),
                    ("boardgame", "Board Game"),
                ],
                max_length=20,
            ),
        ),
        migrations.AddConstraint(
            model_name="mediaexternalid",
            constraint=models.UniqueConstraint(
                fields=("provider", "provider_id", "media_type"),
                name="unique_external_media_id",
            ),
        ),
    ]
