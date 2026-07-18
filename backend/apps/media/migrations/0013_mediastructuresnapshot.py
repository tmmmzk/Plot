import django.db.models.deletion
from django.db import migrations, models


def backfill_tv_structure_snapshots(apps, schema_editor):
    MediaItem = apps.get_model("media", "MediaItem")
    MediaStructureSnapshot = apps.get_model("media", "MediaStructureSnapshot")
    snapshots = []
    for media in MediaItem.objects.filter(media_type="tv", primary_provider="tmdb").iterator():
        metadata = media.metadata if isinstance(media.metadata, dict) else {}
        raw = metadata.get("raw") if isinstance(metadata.get("raw"), dict) else {}
        seasons = raw.get("seasons") if isinstance(raw.get("seasons"), list) else []
        groups = []
        for season in seasons:
            if not isinstance(season, dict) or season.get("season_number") is None:
                continue
            number = season.get("season_number")
            poster_path = str(season.get("poster_path") or "")
            groups.append(
                {
                    "id": str(number),
                    "title": season.get("name") or f"시즌 {number}",
                    "number": number,
                    "item_count": season.get("episode_count"),
                    "release_date": str(season.get("air_date") or ""),
                    "poster_url": f"https://image.tmdb.org/t/p/w342{poster_path}" if poster_path else "",
                    "description": str(season.get("overview") or ""),
                    "end_date": "",
                    "media_status": "",
                    "average_score": season.get("vote_average"),
                    "duration_minutes": None,
                }
            )
        if not groups:
            continue
        selected = next((group for group in groups if (group.get("number") or 0) > 0), groups[0])
        snapshots.append(
            MediaStructureSnapshot(
                media_id=media.id,
                group_key="",
                revision="legacy-groups-only",
                payload={
                    "kind": "episodes",
                    "provider": media.primary_provider,
                    "selected_group": selected["id"],
                    "groups": groups,
                    "items": [],
                    "related": [],
                },
            )
        )
    MediaStructureSnapshot.objects.bulk_create(snapshots, batch_size=250)


class Migration(migrations.Migration):
    dependencies = [("media", "0012_episodewatch_unknown_date")]

    operations = [
        migrations.CreateModel(
            name="MediaStructureSnapshot",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("group_key", models.CharField(blank=True, max_length=40)),
                ("payload", models.JSONField(default=dict)),
                ("revision", models.CharField(blank=True, max_length=64)),
                ("refreshed_at", models.DateTimeField(auto_now=True)),
                (
                    "media",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="structure_snapshots",
                        to="media.mediaitem",
                    ),
                ),
            ],
        ),
        migrations.AddConstraint(
            model_name="mediastructuresnapshot",
            constraint=models.UniqueConstraint(
                fields=("media", "group_key"),
                name="unique_media_structure_group",
            ),
        ),
        migrations.RunPython(backfill_tv_structure_snapshots, migrations.RunPython.noop),
    ]
