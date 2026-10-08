from django.db import migrations

from apps.media.details import adopt_legacy_details
from apps.media.media_summary import derived_values

# Stored works no longer keep old flat `normalized` fields. Every contracted value already comes from the stored
# facts, so only a work whose provider has no contract (legacy naver books, jikan, manual entries) still drew a
# value from them: its old fields become facts first. A changed work's summary columns and filters are worked out
# again here, so a value no longer read (an old AniList language, a jikan studio) does not wait for the worker.
# Rolling back leaves the facts; the previous release reads them, and its refreshes write normalized again.


def remove_normalized(apps, schema_editor):
    MediaItem = apps.get_model("media", "MediaItem")
    MediaFacet = apps.get_model("media", "MediaFacet")
    # Only the columns this migration's model has; later releases may add or drop summary columns.
    columns = {field.name for field in MediaItem._meta.concrete_fields}
    for media in MediaItem.objects.only("id", "primary_provider", "primary_provider_id", "media_type", "metadata").iterator(chunk_size=200):
        metadata = adopt_legacy_details(media.primary_provider, media.media_type, media.metadata or {})
        metadata = {key: value for key, value in metadata.items() if key != "normalized"}
        if metadata == media.metadata:
            continue
        values, facets = derived_values(media.primary_provider, media.primary_provider_id, media.media_type, metadata)
        # A queryset update keeps updated_at: nothing a user wrote changes.
        MediaItem.objects.filter(pk=media.pk).update(metadata=metadata, **{key: value for key, value in values.items() if key in columns})
        MediaFacet.objects.filter(media_id=media.pk).delete()
        MediaFacet.objects.bulk_create([MediaFacet(media_id=media.pk, kind=kind, key=key) for kind, key in facets])


class Migration(migrations.Migration):
    dependencies = [
        ("media", "0055_refetch_old_anilist_characters"),
    ]

    operations = [migrations.RunPython(remove_normalized, migrations.RunPython.noop)]
