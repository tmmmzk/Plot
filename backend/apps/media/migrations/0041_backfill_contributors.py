from django.db import migrations

from apps.media.contributors import migrate_contributors, restore_contributors
from apps.media.media_summary import SUMMARY_FIELDS, derived_values

# Normal reads only use metadata.catalog.contributors, and the creator/studio/publisher filters are
# derived from it, so the summary columns and facets are recomputed with the conversion. Earlier data
# migrations call the same derived_values; this last one leaves the final state right.


def _summary(media):
    return {key: getattr(media, key).isoformat() if hasattr(getattr(media, key), "isoformat") else getattr(media, key) for key in SUMMARY_FIELDS}


def backfill(apps, schema_editor):
    MediaItem = apps.get_model("media", "MediaItem")
    MediaFacet = apps.get_model("media", "MediaFacet")
    for media in MediaItem.objects.order_by("pk").iterator(chunk_size=200):
        try:
            metadata, status = migrate_contributors(media.primary_provider, media.media_type, media.metadata or {})
        except ValueError as exc:
            raise ValueError(f"media_id={media.pk}: invalid contributors or unsupported domain version") from exc
        if status != "current":
            snapshot = metadata["legacy"]["contributors"]
            snapshot["summary"] = _summary(media)
            snapshot["facets"] = [list(pair) for pair in MediaFacet.objects.filter(media_id=media.pk).values_list("kind", "key")]
        values, facets = derived_values(media.primary_provider, media.media_type, metadata)
        # No fact changed, only its stored form, so updated_at stays.
        MediaItem.objects.filter(pk=media.pk).update(metadata=metadata, **values)
        MediaFacet.objects.filter(media_id=media.pk).delete()
        MediaFacet.objects.bulk_create([MediaFacet(media_id=media.pk, kind=kind, key=key) for kind, key in facets])


def restore_legacy(apps, schema_editor):
    MediaItem = apps.get_model("media", "MediaItem")
    MediaFacet = apps.get_model("media", "MediaFacet")
    for media in MediaItem.objects.order_by("pk").iterator(chunk_size=200):
        snapshot = (media.metadata or {}).get("legacy", {}).get("contributors", {})
        metadata = restore_contributors(media.metadata or {})
        MediaItem.objects.filter(pk=media.pk).update(metadata=metadata, **snapshot.get("summary", {}))
        if "facets" in snapshot:
            MediaFacet.objects.filter(media_id=media.pk).delete()
            MediaFacet.objects.bulk_create([MediaFacet(media_id=media.pk, kind=kind, key=key) for kind, key in snapshot["facets"]])


class Migration(migrations.Migration):
    dependencies = [("media", "0040_backfill_publication")]
    operations = [migrations.RunPython(backfill, restore_legacy)]
