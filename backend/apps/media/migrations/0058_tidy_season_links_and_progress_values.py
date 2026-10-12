import math

from django.db import migrations
from django.db.models import F, Q

# Rows no code writes but older data or an edited backup may hold, made to match how they were already read.
# A season linked to another user's or another work's series record, or a linked record without a season
# number, was read as unlinked, so the link is dropped and the record stays its own user's. An event payload
# that is not an object becomes an empty one, and a change value that is not plain becomes null. A progress
# change value that is not a progress value becomes what `progress_change_value` makes of it, as a restore
# does: text holding one becomes that number, and anything else null. The rules are written out here as they
# stood then; later rule changes come in their own migrations. 0059 then adds the constraints; it
# runs separately because PostgreSQL cannot alter a table with row changes still waiting for deferred checks
# in the same transaction.

PROGRESS_CHANGE_VALUES_SQL = (
    "kind <> 'progress_changed' OR ("
    "(CASE coalesce(jsonb_typeof(payload->'from'), 'null') WHEN 'number' THEN (payload->>'from')::numeric BETWEEN 0 AND 10000000 "
    "WHEN 'null' THEN true ELSE false END) AND "
    "(CASE coalesce(jsonb_typeof(payload->'to'), 'null') WHEN 'number' THEN (payload->>'to')::numeric BETWEEN 0 AND 10000000 "
    "WHEN 'null' THEN true ELSE false END))"
)
EVENT_PAYLOAD_SHAPE_SQL = (
    "jsonb_typeof(payload) = 'object' AND (kind = 'created' OR ("
    "coalesce(jsonb_typeof(payload->'from'), 'null') IN ('string', 'number', 'boolean', 'null') "
    "AND coalesce(jsonb_typeof(payload->'to'), 'null') IN ('string', 'number', 'boolean', 'null')))"
)
PLAIN = (str, int, float, bool, type(None))


def progress_change_value(value):
    """A progress change value as a progress value (0 to 10,000,000), text holding one as its number, or none."""
    if isinstance(value, str):
        try:
            value = float(value)
        except ValueError:
            return None
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    if isinstance(value, float) and not math.isfinite(value):
        return None
    return value if 0 <= value <= 10_000_000 else None


def tidy(apps, schema_editor):
    TrackingEntry = apps.get_model("media", "TrackingEntry")
    TrackingEvent = apps.get_model("media", "TrackingEvent")
    TrackingEntry.objects.filter(parent_entry__isnull=False).filter(
        ~Q(user_id=F("parent_entry__user_id"), media_id=F("parent_entry__media_id")) | Q(season_number__isnull=True),
    ).update(parent_entry=None)
    with schema_editor.connection.cursor() as cursor:
        cursor.execute(f"SELECT id FROM media_trackingevent WHERE NOT ({EVENT_PAYLOAD_SHAPE_SQL}) OR NOT ({PROGRESS_CHANGE_VALUES_SQL})")
        odd = [row[0] for row in cursor.fetchall()]
    for event in TrackingEvent.objects.filter(pk__in=odd).only("id", "kind", "payload"):
        payload = dict(event.payload) if isinstance(event.payload, dict) else {}
        if event.kind != "created":
            payload.update({key: None for key in ("from", "to") if key in payload and not isinstance(payload[key], PLAIN)})
        if event.kind == "progress_changed":
            payload.update({key: progress_change_value(payload[key]) for key in ("from", "to") if key in payload})
        TrackingEvent.objects.filter(pk=event.pk).update(payload=payload)


class Migration(migrations.Migration):
    dependencies = [
        ("media", "0057_remove_legacy_metadata"),
    ]

    operations = [migrations.RunPython(tidy, migrations.RunPython.noop)]
