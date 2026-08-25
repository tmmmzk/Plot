from collections import defaultdict

from django.db import migrations


MIRRORED_FIELDS = (
    "status",
    "progress",
    "total",
    "score",
    "repeats",
    "started_on",
    "finished_on",
    "started_on_unknown",
    "finished_on_unknown",
    "notes",
)


def link_tv_seasons_to_parent_entries(apps, schema_editor):
    MediaItem = apps.get_model("media", "MediaItem")
    TrackingEntry = apps.get_model("media", "TrackingEntry")
    database = schema_editor.connection.alias
    tv_media_ids = set(
        MediaItem.objects.using(database).filter(media_type="tv").values_list("id", flat=True)
    )
    if not tv_media_ids:
        return

    parents_by_media = defaultdict(list)
    parents = TrackingEntry.objects.using(database).filter(
        media_id__in=tv_media_ids,
        season_number__isnull=True,
    ).order_by("user_id", "media_id", "playthrough", "id")
    for parent in parents:
        parents_by_media[(parent.user_id, parent.media_id)].append(parent)

    claimed_parent_ids = set()
    seasons = (
        TrackingEntry.objects.using(database)
        .filter(media_id__in=tv_media_ids, season_number__isnull=False)
        .order_by("user_id", "media_id", "season_number", "playthrough", "id")
    )
    for season in seasons.iterator(chunk_size=500):
        key = (season.user_id, season.media_id)
        candidates = parents_by_media[key]
        parent = next(
            (
                candidate
                for candidate in candidates
                if candidate.id not in claimed_parent_ids
                and candidate.playthrough == season.playthrough
            ),
            None,
        )
        parent = parent or next(
            (candidate for candidate in candidates if candidate.id not in claimed_parent_ids),
            None,
        )
        if parent is None:
            next_playthrough = max((candidate.playthrough for candidate in candidates), default=0) + 1
            parent = TrackingEntry.objects.using(database).create(
                user_id=season.user_id,
                media_id=season.media_id,
                playthrough=next_playthrough,
                **{field: getattr(season, field) for field in MIRRORED_FIELDS},
            )
            candidates.append(parent)

        for field in MIRRORED_FIELDS:
            setattr(parent, field, getattr(season, field))
        parent.save(update_fields=list(MIRRORED_FIELDS))
        season.parent_entry_id = parent.id
        season.save(update_fields=["parent_entry"])
        claimed_parent_ids.add(parent.id)


class Migration(migrations.Migration):
    dependencies = [("media", "0016_trackingentry_parent_entry")]

    operations = [
        migrations.RunPython(link_tv_seasons_to_parent_entries, migrations.RunPython.noop),
    ]
