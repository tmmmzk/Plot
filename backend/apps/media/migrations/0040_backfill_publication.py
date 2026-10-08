from django.db import migrations, models

from apps.media.media_summary import derived_values
from apps.media.publication import migrate_publication, migrate_publication_structure


def backfill(apps, schema_editor):
    MediaItem = apps.get_model("media", "MediaItem")
    MediaFacet = apps.get_model("media", "MediaFacet")
    for media in MediaItem.objects.order_by("pk").iterator(chunk_size=200):
        try:
            year, metadata = migrate_publication(media.primary_provider, media.media_type, media.primary_provider_id, media.release_year, media.metadata or {})
        except ValueError as exc:
            raise ValueError(f"media_id={media.pk}: invalid publication or unsupported domain version") from exc
        values, facets = derived_values(media.primary_provider, media.primary_provider_id, media.media_type, metadata)
        # Migration has no tracking writes or new media revision. Summary fields share the same facts.
        MediaItem.objects.filter(pk=media.pk).update(metadata=metadata, release_year=year, **values)
        MediaFacet.objects.filter(media_id=media.pk).delete()
        MediaFacet.objects.bulk_create([MediaFacet(media_id=media.pk, kind=kind, key=key) for kind, key in facets])


def backfill_structure_dates(apps, schema_editor):
    Snapshot = apps.get_model("media", "MediaStructureSnapshot")
    for snapshot in Snapshot.objects.filter(media__primary_provider="open-library", payload__kind="editions").iterator(chunk_size=200):
        payload = migrate_publication_structure(snapshot.payload)
        if payload != snapshot.payload:
            Snapshot.objects.filter(pk=snapshot.pk).update(payload=payload)


def restore_structure_dates(apps, schema_editor):
    Snapshot = apps.get_model("media", "MediaStructureSnapshot")
    for snapshot in Snapshot.objects.filter(media__primary_provider="open-library", payload__kind="editions").iterator(chunk_size=200):
        payload = snapshot.payload
        if isinstance(payload.get("items"), list):
            for item in payload["items"]:
                if isinstance(item, dict):
                    item.pop("publication_date", None)
            Snapshot.objects.filter(pk=snapshot.pk).update(payload=payload)


class Migration(migrations.Migration):
    dependencies = [("media", "0039_backfill_titles")]
    operations = [
        migrations.AlterField(model_name="mediafacet", name="kind", field=models.CharField(choices=[("genre", "Genre"), ("studio", "Studio"), ("creator", "Creator"), ("platform", "Platform"), ("publisher", "Publisher"), ("language", "Language")], max_length=10)),
        migrations.RunPython(backfill, migrations.RunPython.noop),
        migrations.RunPython(backfill_structure_dates, restore_structure_dates),
    ]
