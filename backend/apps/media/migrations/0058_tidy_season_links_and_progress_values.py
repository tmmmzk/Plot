from django.db import migrations
from django.db.models import CharField, F, Func, Q, Value
from django.db.models.functions import Coalesce

from apps.media.tracking_state import progress_number

# Rows no code writes but older data or an edited backup may hold, made to match how they were already read.
# A season linked to another user's or another work's series record, or a linked record without a season
# number, was read as unlinked, so the link is dropped and the record stays its own user's. A progress
# change whose value is not a finite number was read as no number, so it becomes null, and text holding a
# number becomes that number. 0059 then adds the constraints; it runs separately because PostgreSQL cannot
# alter a table with row changes still waiting for deferred checks in the same transaction.


class JsonType(Func):
    function = "jsonb_typeof"
    output_field = CharField()


def tidy(apps, schema_editor):
    TrackingEntry = apps.get_model("media", "TrackingEntry")
    TrackingEvent = apps.get_model("media", "TrackingEvent")
    TrackingEntry.objects.filter(parent_entry__isnull=False).filter(
        ~Q(user_id=F("parent_entry__user_id"), media_id=F("parent_entry__media_id")) | Q(season_number__isnull=True),
    ).update(parent_entry=None)
    plain = ["number", "null"]
    odd = TrackingEvent.objects.filter(kind="progress_changed").annotate(
        from_type=Coalesce(JsonType(F("payload__from")), Value("null")),
        to_type=Coalesce(JsonType(F("payload__to")), Value("null")),
    ).exclude(from_type__in=plain, to_type__in=plain)
    for event_id, payload in odd.values_list("id", "payload"):
        if isinstance(payload, dict):
            payload = {**payload, **{key: progress_number(payload[key]) for key in ("from", "to") if key in payload}}
            TrackingEvent.objects.filter(pk=event_id).update(payload=payload)


class Migration(migrations.Migration):
    dependencies = [
        ("media", "0057_remove_legacy_metadata"),
    ]

    operations = [migrations.RunPython(tidy, migrations.RunPython.noop)]
