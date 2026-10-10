import math

from django.db import migrations
from django.db.models import F, Q

from apps.media.tracking_state import MAX_PROGRESS, PROGRESS_CHANGE_VALUES_SQL

# Rows no code writes but older data or an edited backup may hold, made to match how they were already read.
# A season linked to another user's or another work's series record, or a linked record without a season
# number, was read as unlinked, so the link is dropped and the record stays its own user's. A progress
# change value that is not a progress value was read as no number unless it was text holding one, so it
# becomes that number or null. 0059 then adds the constraints; it runs separately because PostgreSQL cannot
# alter a table with row changes still waiting for deferred checks in the same transaction.


def _progress(value):
    if isinstance(value, bool):
        return None
    try:
        number = float(value)
    except (TypeError, ValueError, OverflowError):
        return None
    return number if math.isfinite(number) and 0 <= number <= MAX_PROGRESS else None


def tidy(apps, schema_editor):
    TrackingEntry = apps.get_model("media", "TrackingEntry")
    TrackingEvent = apps.get_model("media", "TrackingEvent")
    TrackingEntry.objects.filter(parent_entry__isnull=False).filter(
        ~Q(user_id=F("parent_entry__user_id"), media_id=F("parent_entry__media_id")) | Q(season_number__isnull=True),
    ).update(parent_entry=None)
    with schema_editor.connection.cursor() as cursor:
        cursor.execute(f"SELECT id FROM media_trackingevent WHERE NOT ({PROGRESS_CHANGE_VALUES_SQL})")
        odd = [row[0] for row in cursor.fetchall()]
    for event in TrackingEvent.objects.filter(pk__in=odd).only("id", "payload"):
        if isinstance(event.payload, dict):
            payload = {**event.payload, **{key: _progress(event.payload[key]) for key in ("from", "to") if key in event.payload}}
        else:
            payload = {}
        TrackingEvent.objects.filter(pk=event.pk).update(payload=payload)


class Migration(migrations.Migration):
    dependencies = [
        ("media", "0057_remove_legacy_metadata"),
    ]

    operations = [migrations.RunPython(tidy, migrations.RunPython.noop)]
