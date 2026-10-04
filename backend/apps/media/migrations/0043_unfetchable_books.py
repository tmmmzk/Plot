from django.db import migrations

from apps.providers.identity import ISBN_DETAIL_PROVIDERS, supports_details


def _unfetchable_books(MediaItem):
    for media in MediaItem.objects.filter(primary_provider__in=ISBN_DETAIL_PROVIDERS).order_by("pk").iterator(chunk_size=200):
        if not supports_details(media.primary_provider, media.primary_provider_id):
            yield media


def stop_waiting(apps, schema_editor):
    # These books can never get their publication facts, so they are not waiting for them. The worker's
    # summary sync at startup clears their refresh time.
    MediaItem = apps.get_model("media", "MediaItem")
    for media in _unfetchable_books(MediaItem):
        metadata = media.metadata or {}
        if metadata.pop("publication_pending", None) is not None:
            MediaItem.objects.filter(pk=media.pk).update(metadata=metadata)


def wait_again(apps, schema_editor):
    # The previous release marks a book with no publication facts as waiting for them.
    MediaItem = apps.get_model("media", "MediaItem")
    for media in _unfetchable_books(MediaItem):
        metadata = media.metadata or {}
        if (metadata.get("catalog") or {}).get("publication") is None and not metadata.get("publication_pending"):
            metadata["publication_pending"] = True
            MediaItem.objects.filter(pk=media.pk).update(metadata=metadata)


class Migration(migrations.Migration):
    dependencies = [("media", "0042_backfill_screen_game")]
    operations = [migrations.RunPython(stop_waiting, wait_again)]
