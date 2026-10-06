from django.db import migrations, models

# A work's provider page becomes a summary column, as its poster already is, so the library list and list
# items name it without reading the metadata JSON. Saving a work derives it from metadata like the other
# summary columns; this fills it for works already stored. Rolling back drops the column; metadata keeps
# the page.


def fill(apps, schema_editor):
    MediaItem = apps.get_model("media", "MediaItem")
    changed = []
    for media in MediaItem.objects.only("id", "metadata", "external_url").order_by("pk").iterator(chunk_size=200):
        metadata = media.metadata if isinstance(media.metadata, dict) else {}
        url = str(metadata.get("external_url") or "").strip()[:2048]
        if url != media.external_url:
            media.external_url = url
            changed.append(media)
    MediaItem.objects.bulk_update(changed, ["external_url"], batch_size=200)


class Migration(migrations.Migration):
    dependencies = [("media", "0048_related_summaries")]
    operations = [
        migrations.AddField(
            model_name="mediaitem",
            name="external_url",
            field=models.URLField(blank=True, max_length=2048),
        ),
        migrations.RunPython(fill, migrations.RunPython.noop),
    ]
