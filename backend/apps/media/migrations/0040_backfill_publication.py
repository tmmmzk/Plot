from django.db import migrations, models

from apps.media.media_summary import SUMMARY_FIELDS, derived_values
from apps.media.publication import migrate_publication, migrate_publication_structure, restore_publication


def backfill(apps, schema_editor):
    MediaItem = apps.get_model("media", "MediaItem")
    MediaFacet = apps.get_model("media", "MediaFacet")
    for media in MediaItem.objects.order_by("pk").iterator(chunk_size=200):
        try:
            year, metadata, status = migrate_publication(media.primary_provider, media.media_type, media.primary_provider_id, media.release_year, media.metadata or {})
        except ValueError as exc:
            raise ValueError(f"media_id={media.pk}: invalid publication or unsupported domain version") from exc
        if status != "current" and "publication" in metadata.get("legacy", {}):
            snapshot = metadata["legacy"]["publication"]
            snapshot["summary"] = {key: getattr(media, key).isoformat() if hasattr(getattr(media, key), "isoformat") else getattr(media, key) for key in SUMMARY_FIELDS}
            snapshot["facets"] = [list(pair) for pair in MediaFacet.objects.filter(media_id=media.pk).values_list("kind", "key")]
        values, facets = derived_values(media.primary_provider, media.primary_provider_id, media.media_type, metadata)
        # Migration has no tracking writes or new media revision. Summary fields share the same facts.
        MediaItem.objects.filter(pk=media.pk).update(metadata=metadata, release_year=year, **values)
        MediaFacet.objects.filter(media_id=media.pk).delete()
        MediaFacet.objects.bulk_create([MediaFacet(media_id=media.pk, kind=kind, key=key) for kind, key in facets])


def restore_legacy(apps, schema_editor):
    MediaItem = apps.get_model("media", "MediaItem")
    MediaFacet = apps.get_model("media", "MediaFacet")
    for media in MediaItem.objects.order_by("pk").iterator(chunk_size=200):
        snapshot = (media.metadata or {}).get("legacy", {}).get("publication", {})
        year, metadata = restore_publication(media.metadata or {}, media.release_year)
        MediaItem.objects.filter(pk=media.pk).update(metadata=metadata, release_year=year, **snapshot.get("summary", {}))
        if "facets" in snapshot:
            MediaFacet.objects.filter(media_id=media.pk).delete()
            MediaFacet.objects.bulk_create([MediaFacet(media_id=media.pk, kind=kind, key=key) for kind, key in snapshot["facets"]])
        else:
            MediaFacet.objects.filter(media_id=media.pk, kind="language").delete()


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
        migrations.RunPython(backfill, restore_legacy),
        migrations.RunPython(backfill_structure_dates, restore_structure_dates),
    ]
