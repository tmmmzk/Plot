from django.db import migrations

from apps.media.contributors import migrate_contributors
from apps.media.media_summary import derived_values

# Normal reads only use metadata.catalog.contributors, and the creator/studio/publisher filters are
# derived from it. The conversion touches only those facets: summary columns never depended on
# contributors, and other facets belong to other domains.
CONTRIBUTOR_FACETS = ("creator", "studio", "publisher")


def _replace_contributor_facets(MediaFacet, media_id: int, facets: set[tuple[str, str]]) -> None:
    MediaFacet.objects.filter(media_id=media_id, kind__in=CONTRIBUTOR_FACETS).delete()
    MediaFacet.objects.bulk_create([MediaFacet(media_id=media_id, kind=kind, key=key) for kind, key in facets if kind in CONTRIBUTOR_FACETS])


def backfill(apps, schema_editor):
    MediaItem = apps.get_model("media", "MediaItem")
    MediaFacet = apps.get_model("media", "MediaFacet")
    for media in MediaItem.objects.order_by("pk").iterator(chunk_size=200):
        try:
            metadata = migrate_contributors(media.primary_provider, media.media_type, media.metadata or {})
        except ValueError as exc:
            raise ValueError(f"media_id={media.pk}: invalid contributors or unsupported domain version") from exc
        _, facets = derived_values(media.primary_provider, media.primary_provider_id, media.media_type, metadata)
        # No fact changed, only its stored form, so updated_at stays.
        MediaItem.objects.filter(pk=media.pk).update(metadata=metadata)
        _replace_contributor_facets(MediaFacet, media.pk, facets)


class Migration(migrations.Migration):
    dependencies = [("media", "0040_backfill_publication")]
    operations = [migrations.RunPython(backfill, migrations.RunPython.noop)]
