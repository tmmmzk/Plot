from django.db import migrations

# Related works in stored structures take the work summary's shape: the source names its provider, which
# is the structure's own, and the poster moves into images. The provider cache is keyed by shape version,
# so only these stored snapshots need converting. Their revisions gain the shape suffix the code now reads,
# so a snapshot an older process writes during the rollout is fetched again instead of read. Rolling back
# returns the flat poster, the provider-less source and the plain revision.

# structures.STRUCTURE_SHAPE as of this migration.
SHAPE = "|related-2"


def shaped_revision(revision):
    return revision if revision.endswith(SHAPE) else revision[:64 - len(SHAPE)] + SHAPE


def plain_revision(revision):
    return revision.removesuffix(SHAPE)


def _related(item, provider):
    if not isinstance(item, dict) or "images" in item:
        return item
    kept = {key: value for key, value in item.items() if key != "poster_url"}
    source = item.get("source") or {}
    return {
        **kept,
        "original_title": item.get("original_title"),
        "source": {"provider": provider, "id": str(source.get("id") or ""), "url": str(source.get("url") or "")},
        "images": {"poster": {"url": str(item.get("poster_url") or "")}},
    }


def convert(payload):
    if not isinstance(payload, dict) or not payload.get("related"):
        return payload
    provider = str(payload.get("provider") or "")
    return {**payload, "related": [_related(item, provider) for item in payload["related"]]}


def restore(payload):
    if not isinstance(payload, dict) or not payload.get("related"):
        return payload
    related = []
    for item in payload["related"]:
        if not isinstance(item, dict) or "images" not in item:
            related.append(item)
            continue
        kept = {key: value for key, value in item.items() if key != "images"}
        source = item.get("source") or {}
        related.append({
            **kept,
            "source": {"id": source.get("id", ""), "url": source.get("url", "")},
            "poster_url": ((item.get("images") or {}).get("poster") or {}).get("url", ""),
        })
    return {**payload, "related": related}


def forward(apps, schema_editor):
    Snapshot = apps.get_model("media", "MediaStructureSnapshot")
    for snapshot in Snapshot.objects.order_by("pk").iterator(chunk_size=200):
        converted, revision = convert(snapshot.payload), shaped_revision(snapshot.revision)
        if converted != snapshot.payload or revision != snapshot.revision:
            Snapshot.objects.filter(pk=snapshot.pk).update(payload=converted, revision=revision)


def backward(apps, schema_editor):
    Snapshot = apps.get_model("media", "MediaStructureSnapshot")
    for snapshot in Snapshot.objects.order_by("pk").iterator(chunk_size=200):
        restored, revision = restore(snapshot.payload), plain_revision(snapshot.revision)
        if restored != snapshot.payload or revision != snapshot.revision:
            Snapshot.objects.filter(pk=snapshot.pk).update(payload=restored, revision=revision)


class Migration(migrations.Migration):
    dependencies = [("media", "0047_drop_subtitles")]
    operations = [migrations.RunPython(forward, backward)]
