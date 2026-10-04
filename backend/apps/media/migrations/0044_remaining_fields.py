from django.db import migrations

from apps.media.details import downgrade_details, migrate_details
from apps.media.media_summary import derived_values
from apps.media.publication import downgrade_publication, migrate_publication

# Normal reads now project the flat fields from these facts, so summary columns and facets are derived
# again from them. They come out the same except where a fact fixed an old value (an ongoing TMDB series
# no longer ends, a provider score of 0 is no score). Rolling back narrows screen, game and publication
# to their first versions and returns the later fields to old normalized fields.


def backfill(apps, schema_editor):
    MediaItem = apps.get_model("media", "MediaItem")
    MediaFacet = apps.get_model("media", "MediaFacet")
    for media in MediaItem.objects.order_by("pk").iterator(chunk_size=200):
        try:
            metadata, _ = migrate_details(media.primary_provider, media.media_type, media.metadata or {})
            year, metadata, _ = migrate_publication(media.primary_provider, media.media_type, media.primary_provider_id, media.release_year, metadata)
        except ValueError as exc:
            raise ValueError(f"media_id={media.pk}: invalid overview, screen, game or publication facts") from exc
        values, facets = derived_values(media.primary_provider, media.primary_provider_id, media.media_type, metadata)
        # No fact changed, only its stored form, so updated_at stays.
        MediaItem.objects.filter(pk=media.pk).update(metadata=metadata, release_year=year, **values)
        MediaFacet.objects.filter(media_id=media.pk).delete()
        MediaFacet.objects.bulk_create([MediaFacet(media_id=media.pk, kind=kind, key=key) for kind, key in facets])


def restore_versions(apps, schema_editor):
    MediaItem = apps.get_model("media", "MediaItem")
    for media in MediaItem.objects.order_by("pk").iterator(chunk_size=200):
        metadata = downgrade_publication(downgrade_details(media.primary_provider, media.media_type, media.metadata or {}))
        if metadata != media.metadata:
            MediaItem.objects.filter(pk=media.pk).update(metadata=metadata)


class Migration(migrations.Migration):
    dependencies = [("media", "0043_relation_codes")]
    operations = [migrations.RunPython(backfill, restore_versions)]
