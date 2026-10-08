import re

from django.db import migrations

from apps.media.titles import migrate_titles

# Responses no longer carry a display subtitle; screens build that line from the fields it repeated.
#
# Stored structures: related works stored before original titles (0039) have none. AniList and TMDB
# related works took their subtitle from the same field the original title comes from (AniList's native
# title, TMDB's original title or name), so it fills the missing one; IGDB's subtitle was the edition
# name, now `version_title`. A TV episode's "S01E02" becomes its season number, and an Open Library
# edition's "publisher · 300페이지" its publishers and page count; the server wrote both lines in those
# forms. Works: titles version 2 drops the add-time display line (`display_subtitle`). A work without a
# titles version is left to the conversion its next detail fetch runs, which also sets the original title
# column.

SUBTITLE_IS_ORIGINAL = {"anilist", "tmdb"}
EPISODE = re.compile(r"S(\d+)E\d+")
PAGES = re.compile(r"(\d+)페이지")


def _related(item, provider):
    if "subtitle" not in item:
        return item
    subtitle = str(item["subtitle"] or "").strip()
    kept = {key: value for key, value in item.items() if key != "subtitle"}
    if "original_title" not in kept:
        kept["original_title"] = (subtitle or None) if provider in SUBTITLE_IS_ORIGINAL else None
    if provider == "igdb":
        kept["version_title"] = subtitle or None
    return kept


def _item(item, kind):
    if "subtitle" not in item:
        return item
    subtitle = str(item["subtitle"] or "")
    kept = {key: value for key, value in item.items() if key != "subtitle"}
    if kind == "editions":
        parts = [part for part in subtitle.split(" · ") if part]
        pages = PAGES.fullmatch(parts[-1]) if parts else None
        kept["publishers"] = parts[:-1] if pages else parts
        kept["pages"] = int(pages[1]) if pages else None
    else:
        episode = EPISODE.fullmatch(subtitle)
        kept["season_number"] = int(episode[1]) if episode else None
    return kept


def convert(payload):
    if not isinstance(payload, dict):
        return payload
    return {
        **payload,
        "items": [_item(item, payload.get("kind")) for item in payload.get("items") or []],
        "related": [_related(item, payload.get("provider")) for item in payload.get("related") or []],
    }


def forward(apps, schema_editor):
    Snapshot = apps.get_model("media", "MediaStructureSnapshot")
    for snapshot in Snapshot.objects.order_by("pk").iterator(chunk_size=200):
        converted = convert(snapshot.payload)
        if converted != snapshot.payload:
            Snapshot.objects.filter(pk=snapshot.pk).update(payload=converted)
    MediaItem = apps.get_model("media", "MediaItem")
    for media in MediaItem.objects.filter(metadata__contract_versions__titles=1).order_by("pk").iterator(chunk_size=200):
        try:
            # Version 1 keeps its original title; only the display line moves.
            _, metadata = migrate_titles(media.primary_provider, media.media_type, media.original_title, media.metadata)
        except ValueError as exc:
            raise ValueError(f"media_id={media.pk}: invalid title facts") from exc
        if metadata != media.metadata:
            # Only the stored form changed, so updated_at stays.
            MediaItem.objects.filter(pk=media.pk).update(metadata=metadata)


class Migration(migrations.Migration):
    dependencies = [("media", "0046_structure_values")]
    operations = [migrations.RunPython(forward, migrations.RunPython.noop)]
