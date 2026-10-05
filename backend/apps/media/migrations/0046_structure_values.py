from django.db import migrations

from apps.providers.publication import MISSING, publication_date

# Stored structures take the response's shape: season dates, statuses and ratings and episode or edition
# dates become objects, and related works carry their provider ID and page as a source. The provider
# cache is keyed by shape version, so only these stored snapshots need converting. Rolling back returns
# the old text fields.

OLD_STATUS = {"NOT_YET_RELEASED": "upcoming", "RELEASING": "ongoing", "FINISHED": "finished"}


def _date(value):
    parsed = publication_date(value)
    return None if parsed is MISSING else parsed


def _rating(value):
    return {"value": float(value), "scale": 10} if isinstance(value, (int, float)) and 0 < value <= 10 else None


def _group(group):
    if "released_at" in group:
        return group
    old = {key: group.get(key) for key in ("release_date", "end_date", "media_status", "average_score")}
    kept = {key: value for key, value in group.items() if key not in old}
    return {
        **kept, "status": OLD_STATUS.get(old["media_status"] or ""), "released_at": _date(old["release_date"]),
        "ended_at": _date(old["end_date"]), "rating": _rating(old["average_score"]),
    }


def _item(item):
    if "released_at" in item:
        return item
    kept = {key: value for key, value in item.items() if key not in {"release_date", "publication_date"}}
    return {**kept, "released_at": item.get("publication_date") or _date(item.get("release_date"))}


def _related(item):
    if "source" in item:
        return item
    kept = {key: value for key, value in item.items() if key not in {"id", "external_url"}}
    return {**kept, "source": {"id": str(item.get("id") or ""), "url": str(item.get("external_url") or "")}}


def convert(payload):
    if not isinstance(payload, dict):
        return payload
    return {
        **payload,
        "groups": [_group(group) for group in payload.get("groups") or []],
        "items": [_item(item) for item in payload.get("items") or []],
        "related": [_related(item) for item in payload.get("related") or []],
    }


def restore(payload):
    if not isinstance(payload, dict):
        return payload
    codes = {code: text for text, code in OLD_STATUS.items()}
    groups = []
    for group in payload.get("groups") or []:
        kept = {key: value for key, value in group.items() if key not in {"status", "released_at", "ended_at", "rating"}}
        groups.append({
            **kept, "release_date": (group.get("released_at") or {}).get("value", ""),
            "end_date": (group.get("ended_at") or {}).get("value", ""), "media_status": codes.get(group.get("status"), ""),
            "average_score": (group.get("rating") or {}).get("value"),
        })
    items = []
    for item in payload.get("items") or []:
        kept = {key: value for key, value in item.items() if key != "released_at"}
        released = item.get("released_at")
        items.append({**kept, "release_date": (released or {}).get("value", ""), "publication_date": released if payload.get("kind") == "editions" else None})
    related = []
    for item in payload.get("related") or []:
        source = item.get("source") or {}
        related.append({**{key: value for key, value in item.items() if key != "source"}, "id": source.get("id", ""), "external_url": source.get("url", "")})
    return {**payload, "groups": groups, "items": items, "related": related}


def forward(apps, schema_editor):
    Snapshot = apps.get_model("media", "MediaStructureSnapshot")
    for snapshot in Snapshot.objects.order_by("pk").iterator(chunk_size=200):
        converted = convert(snapshot.payload)
        if converted != snapshot.payload:
            Snapshot.objects.filter(pk=snapshot.pk).update(payload=converted)


def backward(apps, schema_editor):
    Snapshot = apps.get_model("media", "MediaStructureSnapshot")
    for snapshot in Snapshot.objects.order_by("pk").iterator(chunk_size=200):
        Snapshot.objects.filter(pk=snapshot.pk).update(payload=restore(snapshot.payload))


class Migration(migrations.Migration):
    dependencies = [("media", "0045_game_status_codes")]
    operations = [migrations.RunPython(forward, backward)]
