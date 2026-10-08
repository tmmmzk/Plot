from django.db import migrations

# Conversions kept the values they replaced in `metadata.legacy` so that rolling a migration back could
# return them. Rolling back is no longer supported (an update is undone from the database dump taken before
# it), so nothing reads that copy. No summary column or filter came from it.


def remove_legacy(apps, schema_editor):
    MediaItem = apps.get_model("media", "MediaItem")
    for media in MediaItem.objects.filter(metadata__has_key="legacy").only("id", "metadata").iterator(chunk_size=200):
        metadata = {key: value for key, value in media.metadata.items() if key != "legacy"}
        # A queryset update keeps updated_at: nothing a user wrote changes.
        MediaItem.objects.filter(pk=media.pk).update(metadata=metadata)


class Migration(migrations.Migration):
    dependencies = [
        ("media", "0056_remove_normalized_metadata"),
    ]

    operations = [migrations.RunPython(remove_legacy, migrations.RunPython.noop)]
