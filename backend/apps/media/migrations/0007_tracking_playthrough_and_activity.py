from decimal import Decimal

from django.db import migrations, models


def _json_value(value):
    if value is None:
        return None
    if hasattr(value, "isoformat"):
        return value.isoformat()
    if isinstance(value, Decimal):
        return float(value)
    return value


def populate_playthroughs_and_created_events(apps, schema_editor):
    TrackingEntry = apps.get_model("media", "TrackingEntry")
    TrackingEvent = apps.get_model("media", "TrackingEvent")
    database = schema_editor.connection.alias
    entries = list(
        TrackingEntry.objects.using(database).order_by("user_id", "media_id", "created_at", "id")
    )

    previous_key = None
    playthrough = 0
    for entry in entries:
        key = (entry.user_id, entry.media_id)
        if key != previous_key:
            previous_key = key
            playthrough = 1
        else:
            playthrough += 1
        entry.playthrough = playthrough
    if entries:
        TrackingEntry.objects.using(database).bulk_update(entries, ["playthrough"], batch_size=1_000)

    existing_created = set(
        TrackingEvent.objects.using(database)
        .filter(kind="created")
        .values_list("entry_id", flat=True)
    )
    events = []
    occurred_at_by_entry = {}
    for entry in entries:
        if entry.id in existing_created:
            continue
        snapshot = {
            "status": entry.status,
            "progress": entry.progress,
            "total": entry.total,
            "score": _json_value(entry.score),
            "repeats": entry.repeats,
            "playthrough": entry.playthrough,
            "started_on": _json_value(entry.started_on),
            "finished_on": _json_value(entry.finished_on),
            "started_on_unknown": entry.started_on_unknown,
            "finished_on_unknown": entry.finished_on_unknown,
            "notes": entry.notes,
        }
        events.append(
            TrackingEvent(
                entry_id=entry.id,
                kind="created",
                payload={
                    "field": "tracking",
                    "from": None,
                    "to": snapshot,
                    "source": "migration",
                },
                occurred_at=entry.created_at,
            )
        )
        occurred_at_by_entry[entry.id] = entry.created_at

    if events:
        created_events = TrackingEvent.objects.using(database).bulk_create(events, batch_size=1_000)
        # auto_now_add may replace explicitly supplied timestamps during insertion.
        # Restore each event to the tracking entry's actual creation time.
        for event in created_events:
            event.occurred_at = occurred_at_by_entry[event.entry_id]
        TrackingEvent.objects.using(database).bulk_update(
            created_events,
            ["occurred_at"],
            batch_size=1_000,
        )


def remove_backfilled_created_events(apps, schema_editor):
    TrackingEvent = apps.get_model("media", "TrackingEvent")
    TrackingEvent.objects.using(schema_editor.connection.alias).filter(
        kind="created",
        payload__source="migration",
    ).delete()


class Migration(migrations.Migration):
    dependencies = [
        ("media", "0006_trackingentry_unknown_dates"),
    ]

    operations = [
        migrations.AddField(
            model_name="trackingentry",
            name="playthrough",
            field=models.PositiveIntegerField(editable=False, null=True),
        ),
        migrations.RunPython(
            populate_playthroughs_and_created_events,
            remove_backfilled_created_events,
        ),
        migrations.AlterField(
            model_name="trackingentry",
            name="playthrough",
            field=models.PositiveIntegerField(default=1, editable=False),
        ),
        migrations.AddConstraint(
            model_name="trackingentry",
            constraint=models.UniqueConstraint(
                fields=("user", "media", "playthrough"),
                name="unique_user_media_playthrough",
            ),
        ),
        migrations.AddConstraint(
            model_name="trackingentry",
            constraint=models.CheckConstraint(
                condition=models.Q(playthrough__gte=1),
                name="tracking_playthrough_gte_1",
            ),
        ),
        migrations.AlterModelOptions(
            name="trackingevent",
            options={"ordering": ["-occurred_at", "-id"]},
        ),
        migrations.AddIndex(
            model_name="trackingevent",
            index=models.Index(
                fields=["entry", "-occurred_at"],
                name="tracking_event_entry_time",
            ),
        ),
    ]
