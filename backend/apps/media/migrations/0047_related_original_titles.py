from django.db import migrations

# Structures stored before original titles (0039) have none for their related works. AniList and TMDB
# related works took their subtitle from the same field the original title comes from (AniList's native
# title, TMDB's original title or name), so it fills the missing one. Another provider's related works
# have no original title. Nothing else changes, and a rollback keeps the filled titles.

SUBTITLE_IS_ORIGINAL = {"anilist", "tmdb"}


def fill(payload):
    if not isinstance(payload, dict) or not any("original_title" not in item for item in payload.get("related") or []):
        return payload
    from_subtitle = payload.get("provider") in SUBTITLE_IS_ORIGINAL
    related = []
    for item in payload.get("related") or []:
        if "original_title" not in item:
            subtitle = str(item.get("subtitle") or "").strip()
            item = {**item, "original_title": (subtitle or None) if from_subtitle else None}
        related.append(item)
    return {**payload, "related": related}


def forward(apps, schema_editor):
    Snapshot = apps.get_model("media", "MediaStructureSnapshot")
    for snapshot in Snapshot.objects.order_by("pk").iterator(chunk_size=200):
        filled = fill(snapshot.payload)
        if filled is not snapshot.payload:
            Snapshot.objects.filter(pk=snapshot.pk).update(payload=filled)


class Migration(migrations.Migration):
    dependencies = [("media", "0046_structure_values")]
    operations = [migrations.RunPython(forward, migrations.RunPython.noop)]
