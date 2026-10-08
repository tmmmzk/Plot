from django.db import migrations

from apps.media.details import adopt_legacy_details

# Stored works no longer keep old flat `normalized` fields. Every contracted value already comes from the stored
# facts, so only a work whose provider has no contract (legacy naver books, jikan, manual entries) still drew a
# value from them: its old fields become facts first. Rolling back leaves the facts; the previous release reads
# them, and its refreshes write normalized again.


def remove_normalized(apps, schema_editor):
    MediaItem = apps.get_model("media", "MediaItem")
    for media in MediaItem.objects.only("id", "primary_provider", "media_type", "metadata").iterator(chunk_size=200):
        metadata = adopt_legacy_details(media.primary_provider, media.media_type, media.metadata or {})
        metadata = {key: value for key, value in metadata.items() if key != "normalized"}
        if metadata != media.metadata:
            # A queryset update keeps updated_at: nothing a user sees changes.
            MediaItem.objects.filter(pk=media.pk).update(metadata=metadata)


class Migration(migrations.Migration):
    dependencies = [
        ("media", "0055_refetch_old_anilist_characters"),
    ]

    operations = [migrations.RunPython(remove_normalized, migrations.RunPython.noop)]
