from django.db import migrations

# A season's runtime was its episodes' average, which is no one episode's length when they differ. It is now
# the runtime all its episodes share, or none. A stored season is worked out again from the episodes stored
# with it; a season stored without them loses its average. Rolling back keeps the new runtimes, which the
# previous release reads as well.
MAX_RUNTIME_MINUTES = 10_000


def _shared_runtime(episodes):
    runtimes = {
        item.get("duration_minutes") for item in episodes
        if isinstance(item, dict) and type(item.get("duration_minutes")) is int and 0 < item["duration_minutes"] <= MAX_RUNTIME_MINUTES
    }
    return {"minutes": runtimes.pop(), "scope": "episode", "basis": "reported"} if len(runtimes) == 1 else None


def season_runtimes(apps, schema_editor):
    Snapshot = apps.get_model("media", "MediaStructureSnapshot")
    for snapshot in Snapshot.objects.filter(payload__kind="episodes").iterator(chunk_size=200):
        payload = snapshot.payload
        groups = payload.get("groups") if isinstance(payload, dict) else None
        changed = False
        for group in groups if isinstance(groups, list) else []:
            runtime = group.get("runtime") if isinstance(group, dict) else None
            if not isinstance(runtime, dict) or runtime.get("basis") != "average":
                continue
            episodes = payload.get("items") if group.get("id") == payload.get("selected_group") else []
            group["runtime"] = _shared_runtime(episodes if isinstance(episodes, list) else [])
            changed = True
        if changed:
            Snapshot.objects.filter(pk=snapshot.pk).update(payload=payload)


class Migration(migrations.Migration):
    dependencies = [
        ("media", "0053_remove_character_reads"),
    ]

    operations = [migrations.RunPython(season_runtimes, migrations.RunPython.noop)]
