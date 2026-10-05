from django.db import migrations

from apps.media.details import downgrade_game_status, migrate_details

# A game's status becomes a release code with IGDB's wording kept, as screen and serial works have.
# Nothing else changes; rolling back returns the wording alone.


def backfill(apps, schema_editor):
    MediaItem = apps.get_model("media", "MediaItem")
    for media in MediaItem.objects.filter(metadata__contract_versions__game__lt=3).order_by("pk").iterator(chunk_size=200):
        try:
            metadata, _ = migrate_details(media.primary_provider, media.media_type, media.metadata or {})
        except ValueError as exc:
            raise ValueError(f"media_id={media.pk}: invalid game facts") from exc
        # No fact changed, only its stored form, so updated_at stays.
        MediaItem.objects.filter(pk=media.pk).update(metadata=metadata)


def restore(apps, schema_editor):
    MediaItem = apps.get_model("media", "MediaItem")
    for media in MediaItem.objects.filter(metadata__contract_versions__game=3).order_by("pk").iterator(chunk_size=200):
        MediaItem.objects.filter(pk=media.pk).update(metadata=downgrade_game_status(media.metadata))


class Migration(migrations.Migration):
    dependencies = [("media", "0044_remaining_fields")]
    operations = [migrations.RunPython(backfill, restore)]
