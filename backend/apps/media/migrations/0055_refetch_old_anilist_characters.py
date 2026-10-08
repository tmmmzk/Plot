from datetime import datetime, timezone

from django.db import migrations

# AniList characters stored before this release are of two kinds the worker should read again now: lists without
# character IDs (0051 meant to queue those) and the first six characters the old query asked for, which the new
# query reads as its first page of 25. 0051 set only the stored refresh due time, which is worked out from
# `detail_refreshed_at`; the worker's summary resync worked it out again and put those works back on their usual
# schedule. Here the fact itself goes: without `detail_refreshed_at` the works count as never refreshed, which is
# what the due time below already says, so the resync keeps them first in the queue. The worker reads library
# works five at a time and writes `detail_refreshed_at` again. Rolling back leaves them queued.
NEVER_REFRESHED = datetime(1970, 1, 1, tzinfo=timezone.utc)
OLD_QUERY_CHARACTERS = 6


def _old_characters(metadata):
    catalog = metadata.get("catalog") if isinstance(metadata, dict) else None
    credits = catalog.get("credits") if isinstance(catalog, dict) else None
    collection = credits.get("character_participations") if isinstance(credits, dict) else None
    items = collection.get("items") if isinstance(collection, dict) else None
    if not isinstance(items, list) or not items:
        return False
    unlinked = any(isinstance(item, dict) and not (item.get("character") or {}).get("ref") for item in items)
    first_six = len(items) <= OLD_QUERY_CHARACTERS and collection.get("coverage") != "complete"
    return unlinked or first_six


def refetch_old_characters(apps, schema_editor):
    MediaItem = apps.get_model("media", "MediaItem")
    for media in MediaItem.objects.filter(primary_provider="anilist").exclude(primary_provider_id="").only("id", "metadata").iterator():
        metadata = media.metadata
        if not _old_characters(metadata):
            continue
        metadata.pop("detail_refreshed_at", None)
        # A queryset update keeps updated_at, so a save in progress elsewhere does not conflict.
        MediaItem.objects.filter(pk=media.pk).update(metadata=metadata, detail_refresh_due_at=NEVER_REFRESHED)


class Migration(migrations.Migration):
    dependencies = [
        ("media", "0054_season_runtimes_from_agreeing_episodes"),
    ]

    operations = [migrations.RunPython(refetch_old_characters, migrations.RunPython.noop)]
