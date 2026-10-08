from django.db import migrations

from apps.media.media_summary import detail_refresh_due_at
from apps.media.titles import migrate_titles


def backfill(apps, schema_editor):
    MediaItem = apps.get_model("media", "MediaItem")
    for media in MediaItem.objects.order_by("pk").only("id", "primary_provider", "primary_provider_id", "media_type", "original_title", "metadata").iterator(chunk_size=200):
        try:
            original, metadata = migrate_titles(media.primary_provider, media.media_type, media.original_title, media.metadata or {})
        except ValueError as exc:
            raise ValueError(f"media_id={media.pk}: invalid titles or unsupported domain version") from exc
        if metadata != media.metadata or original != media.original_title:
            # Preserve timestamps, identities and tracking records; only an unresolved title affects refresh scheduling.
            values = {"original_title": original, "metadata": metadata}
            if metadata.get("original_title_pending"):
                values["detail_refresh_due_at"] = detail_refresh_due_at(media.primary_provider, media.primary_provider_id, media.media_type, metadata)
            MediaItem.objects.filter(pk=media.pk).update(**values)


class Migration(migrations.Migration):
    dependencies = [("media", "0038_backfill_credits")]
    operations = [migrations.RunPython(backfill, migrations.RunPython.noop)]
