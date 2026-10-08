from django.db import migrations
from django.utils import timezone

# Credits moved out of old metadata (0038) were built from AniList answers fetched before the query asked for
# character and staff IDs. Without them a voice actor cannot be tied to the character played, so the screen
# lists the two apart, and neither opens its detail. Only AniList can give the IDs, so such works are put at
# the front of the detail refresh queue; the worker fetches them again and the stored due time goes back to
# its usual schedule. Rolling back leaves the due time as it is.
# The due time is worked out from `detail_refreshed_at`, and the worker's summary resync put it back on the
# usual schedule, so this did not hold; 0055 queues these works again by removing that fact.


def _unlinked(metadata):
    credits = ((metadata if isinstance(metadata, dict) else {}).get("catalog") or {}).get("credits") or {}
    participations = (credits.get("character_participations") or {}).get("items") or []
    return any(not (item.get("character") or {}).get("ref") for item in participations if isinstance(item, dict))


def refresh_unlinked_credits(apps, schema_editor):
    MediaItem = apps.get_model("media", "MediaItem")
    now = timezone.now()
    for media in MediaItem.objects.filter(primary_provider="anilist").exclude(primary_provider_id="").only("id", "metadata").iterator():
        if _unlinked(media.metadata):
            MediaItem.objects.filter(pk=media.pk).update(detail_refresh_due_at=now)


class Migration(migrations.Migration):
    dependencies = [
        ("media", "0050_clean_stored_tmdb_titles"),
    ]

    operations = [migrations.RunPython(refresh_unlinked_credits, migrations.RunPython.noop)]
