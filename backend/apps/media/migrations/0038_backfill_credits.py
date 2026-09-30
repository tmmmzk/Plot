import copy

from django.db import migrations

from apps.media.credits import migrate_credits

# Normal reads only use metadata.catalog.credits, so existing media must be converted before the new
# release serves requests. Running it as a migration ties it to backend startup. Uses app code like
# 0029; backfill_credits stays for dry-runs and repeat checks. updated_at is left alone because no
# fact changed, only its stored form.


def backfill(apps, schema_editor):
    MediaItem = apps.get_model("media", "MediaItem")
    for media in MediaItem.objects.order_by("pk").only("id", "primary_provider", "media_type", "metadata").iterator(chunk_size=200):
        try:
            metadata, _status = migrate_credits(media.primary_provider, media.media_type, media.metadata or {})
        except ValueError as exc:
            raise ValueError(f"media_id={media.pk}: invalid credits or unsupported domain version") from exc
        if metadata != media.metadata:
            MediaItem.objects.filter(pk=media.pk).update(metadata=metadata)


def restore_legacy(apps, schema_editor):
    # The previous release reads normalized.characters, or rebuilds it from raw. Put back the list that only
    # survived in legacy.credits and drop the new contract, so a later forward run converts current data again.
    MediaItem = apps.get_model("media", "MediaItem")
    for media in MediaItem.objects.order_by("pk").only("id", "metadata").iterator(chunk_size=200):
        metadata = copy.deepcopy(media.metadata) if isinstance(media.metadata, dict) else {}
        legacy = metadata.get("legacy")
        if isinstance(legacy, dict) and "credits" in legacy:
            normalized = metadata.get("normalized") if isinstance(metadata.get("normalized"), dict) else {}
            metadata["normalized"] = {**normalized, "characters": legacy.pop("credits")}
        for key in ("catalog", "contract_versions"):
            value = metadata.get(key)
            if isinstance(value, dict):
                value.pop("credits", None)
        for key in ("legacy", "catalog", "contract_versions"):
            if metadata.get(key) == {}:
                metadata.pop(key)
        if metadata != media.metadata:
            MediaItem.objects.filter(pk=media.pk).update(metadata=metadata)


class Migration(migrations.Migration):
    dependencies = [("media", "0037_release_event_date_matches_precision")]

    operations = [migrations.RunPython(backfill, restore_legacy)]
