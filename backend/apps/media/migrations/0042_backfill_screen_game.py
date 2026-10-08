from django.db import migrations

from apps.media.details import migrate_details
from apps.media.media_summary import derived_values
from apps.providers.detail_types import MAX_RUNTIME_MINUTES

# Normal reads only use metadata.catalog.screen and catalog.game. The conversion touches only what these
# facts derive: the runtime and language columns and the platform and language filters.
DETAIL_COLUMNS = ("duration_minutes", "language")
DETAIL_FACETS = ("platform", "language")


def backfill(apps, schema_editor):
    MediaItem = apps.get_model("media", "MediaItem")
    MediaFacet = apps.get_model("media", "MediaFacet")
    for media in MediaItem.objects.order_by("pk").iterator(chunk_size=200):
        try:
            metadata = migrate_details(media.primary_provider, media.media_type, media.metadata or {})
        except ValueError as exc:
            raise ValueError(f"media_id={media.pk}: invalid screen or game facts or unsupported domain version") from exc
        values, facets = derived_values(media.primary_provider, media.primary_provider_id, media.media_type, metadata)
        # No fact changed, only its stored form, so updated_at stays.
        MediaItem.objects.filter(pk=media.pk).update(metadata=metadata, **{key: values[key] for key in DETAIL_COLUMNS})
        MediaFacet.objects.filter(media_id=media.pk, kind__in=DETAIL_FACETS).delete()
        MediaFacet.objects.bulk_create([MediaFacet(media_id=media.pk, kind=kind, key=key) for kind, key in facets if kind in DETAIL_FACETS])


def _season_runtimes(payload, convert):
    groups = payload.get("groups") if isinstance(payload, dict) else None
    changed = False
    for group in groups if isinstance(groups, list) else []:
        if isinstance(group, dict):
            changed |= convert(group)
    return changed


def _to_runtime(group) -> bool:
    if "runtime" in group or "duration_minutes" not in group:
        return False
    minutes = group.pop("duration_minutes")
    valid = isinstance(minutes, int) and not isinstance(minutes, bool) and 0 < minutes <= MAX_RUNTIME_MINUTES
    group["runtime"] = {"minutes": minutes, "scope": "episode", "basis": "average"} if valid else None
    return True


def _to_minutes(group) -> bool:
    if "runtime" not in group:
        return False
    runtime = group.pop("runtime")
    group["duration_minutes"] = runtime.get("minutes") if isinstance(runtime, dict) else None
    return True


def convert_structures(convert):
    def run(apps, schema_editor):
        Snapshot = apps.get_model("media", "MediaStructureSnapshot")
        for snapshot in Snapshot.objects.filter(payload__kind="episodes").iterator(chunk_size=200):
            payload = snapshot.payload
            if _season_runtimes(payload, convert):
                Snapshot.objects.filter(pk=snapshot.pk).update(payload=payload)
    return run


class Migration(migrations.Migration):
    dependencies = [("media", "0041_backfill_contributors")]
    operations = [
        migrations.RunPython(backfill, migrations.RunPython.noop),
        migrations.RunPython(convert_structures(_to_runtime), convert_structures(_to_minutes)),
    ]
