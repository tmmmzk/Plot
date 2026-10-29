from itertools import groupby

from django.db import migrations, models
from django.db.models import Max

from apps.media.legacy_tv_records import (
    OldRecord, series_creation_source, series_values, settle_other_work, settle_tv_work,
)
from apps.media.media_summary import normalized_metadata
from apps.providers.normalization import canonical_total

# Every record gets its kind, and a user's TV work keeps one series record, settled by the rules in
# `legacy_tv_records` that restoring a backup of the time follows too: rows no kind fits (a season number on a work
# without seasons, which the importer of the time kept, and TV seasons no series record holds, which 0058 left when
# it dropped a season's link to another user's or another work's record) become ones that do, and a work's several
# series records become one. The seasons keep their ids, playthroughs, values and watches and move under it, as do
# the other series records' events.
# A series record's progress is now its regular seasons', finished or not (so a finished series no longer has to
# cover its total, which grows with new seasons), and its total the work's episode count, so both are counted again
# on every series record with regular seasons, which counts them from now on; its status, score, dates and notes
# stay as they were. A series record without regular seasons, as one recorded before seasons were or with only
# specials since, keeps its progress and total as its own until a regular season is recorded. A series record's
# creation that a season made rather than the user is marked as the season's, as activity reads a series record's
# changes made by its seasons. Episode watches are a TV season's; no code writes them elsewhere, but an edited
# backup could have, so any such are removed. 0067 then adds the other constraints; it runs separately because
# PostgreSQL cannot alter a table with row changes still waiting for deferred checks in the same transaction.


def old_record(entry) -> OldRecord:
    return OldRecord(
        key=entry.id, season_number=entry.season_number, playthrough=entry.playthrough, status=entry.status,
        parent=entry.parent_entry_id, created_at=entry.created_at, updated_at=entry.updated_at,
    )


def by_work(entries):
    return groupby(entries.order_by("user_id", "media_id", "id"), key=lambda entry: (entry.user_id, entry.media_id))


def settle_other_works(TrackingEntry):
    works = (
        TrackingEntry.objects.filter(season_number__isnull=False).exclude(media__media_type="tv")
        .values_list("media_id", flat=True)
    )
    for _, entries in by_work(TrackingEntry.objects.filter(media_id__in=works)):
        for key, playthrough in settle_other_work([old_record(entry) for entry in entries]).items():
            TrackingEntry.objects.filter(pk=key).update(
                season_number=None, season_title="", season_poster_url="", parent_entry=None, playthrough=playthrough,
            )


def settle_tv_works(TrackingEntry, TrackingEvent):
    for _, entries in by_work(TrackingEntry.objects.filter(media__media_type="tv")):
        entries = {entry.id: entry for entry in entries}
        settled = settle_tv_work([old_record(entry) for entry in entries.values()])
        series_id = settled.kept
        if series_id is None:
            if settled.made_from is None:
                continue
            season = entries[settled.made_from]
            series_id = TrackingEntry.objects.create(**series_values({
                field.attname: getattr(season, field.attname)
                for field in TrackingEntry._meta.concrete_fields
                if not getattr(field, "generated", False)
            })).id
        TrackingEntry.objects.filter(id__in=settled.seasons).update(parent_entry_id=series_id)
        TrackingEvent.objects.filter(entry_id__in=settled.merged).update(entry_id=series_id)
        TrackingEntry.objects.filter(id__in=settled.merged).delete()
        times = {"created_at": settled.added_at, "updated_at": settled.updated_at}
        times = {field: value for field, value in times.items() if value is not None}
        if times:
            TrackingEntry.objects.filter(id=series_id).update(**times)


def merge_tv_series(apps, schema_editor):
    TrackingEntry = apps.get_model("media", "TrackingEntry")
    TrackingEvent = apps.get_model("media", "TrackingEvent")
    EpisodeWatch = apps.get_model("media", "EpisodeWatch")
    settle_other_works(TrackingEntry)
    settle_tv_works(TrackingEntry, TrackingEvent)
    TrackingEntry.objects.filter(season_number__isnull=False).update(kind="tv_season")
    TrackingEntry.objects.filter(season_number__isnull=True, media__media_type="tv").update(kind="tv_series")
    TrackingEntry.objects.filter(kind="").update(kind="work")
    EpisodeWatch.objects.exclude(entry__kind="tv_season").delete()
    TrackingEntry.objects.filter(kind="tv_series").exclude(playthrough=1).update(playthrough=1)

    counting = set(
        TrackingEntry.objects.filter(kind="tv_season", season_number__gte=1).values_list("parent_entry_id", flat=True)
    )
    TrackingEntry.objects.filter(kind="tv_series").update(series_progress="own")
    TrackingEntry.objects.filter(id__in=counting).update(series_progress="seasons")
    for entry in TrackingEntry.objects.filter(id__in=counting).select_related("media"):
        media = entry.media
        total = canonical_total(
            media.media_type, normalized_metadata(media.primary_provider, media.media_type, media.metadata),
        )
        furthest = (
            TrackingEntry.objects.filter(parent_entry_id=entry.id, season_number__gte=1)
            .values("season_number")
            .annotate(value=Max("progress"))
        )
        progress = sum(row["value"] for row in furthest)
        if total is not None:
            progress = min(progress, total)
        TrackingEntry.objects.filter(id=entry.id).update(total=total, progress=progress)

    created = TrackingEvent.objects.filter(entry__kind="tv_series", kind="created").exclude(
        payload__source__startswith="season_",
    )
    for event in created.only("id", "payload"):
        source = event.payload.get("source", "")
        marked = series_creation_source(source)
        if marked != source:
            TrackingEvent.objects.filter(pk=event.pk).update(payload={**event.payload, "source": marked})


class Migration(migrations.Migration):
    dependencies = [
        ("media", "0065_drop_one_season_per_series"),
    ]

    operations = [
        migrations.AddField(
            model_name="trackingentry",
            name="kind",
            field=models.CharField(
                choices=[("work", "Work"), ("tv_series", "TV series"), ("tv_season", "TV season")],
                default="",
                editable=False,
                max_length=20,
            ),
            preserve_default=False,
        ),
        migrations.AddField(
            model_name="trackingentry",
            name="series_progress",
            field=models.CharField(blank=True, choices=[("seasons", "Seasons"), ("own", "Own")], default="", max_length=10),
        ),
        migrations.RemoveConstraint(model_name="trackingentry", name="tracking_completed_covers_total"),
        migrations.AddConstraint(
            model_name="trackingentry",
            constraint=models.CheckConstraint(
                condition=models.Q(
                    models.Q(("status", "completed"), _negated=True), ("total__isnull", True),
                    ("progress", models.F("total")), ("kind", "tv_series"), _connector="OR",
                ),
                name="tracking_completed_covers_total",
            ),
        ),
        migrations.RunPython(merge_tv_series, migrations.RunPython.noop),
    ]
