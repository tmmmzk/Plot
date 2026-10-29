from django.db import migrations, models
from django.db.models import Count, Max

from apps.media.media_summary import normalized_metadata
from apps.providers.normalization import canonical_total

# Every record gets its kind, and a user's TV work keeps one series record. First the rows no kind fits, which the
# importer of the time kept as they came and 0058 left when it dropped a season's link to another user's or
# another work's record: a season number on a work without seasons is that work's next playthrough, and a TV season
# no series record holds goes under the work's latest one, made from the season when there is none. Until #266 each new season started
# another series record that copied the season's values, so a work could hold several. The one kept is the latest
# that a regular season the user had started was under, as its values followed that season (0017 overwrote the
# series' own values with the season's, so the original ones are gone); else the latest a regular season was under,
# else the latest. A season only planned, as one added before it airs, does not speak for the work. The seasons
# keep their ids, playthroughs, values and watches and move under it, as do the other series records' events.
# A series record's progress is now its regular seasons', finished or not (so a finished series no longer has to
# cover its total, which grows with new seasons), and its total the work's episode count, so both are counted again
# on every series record with regular seasons, which counts them from now on; its status, score, dates and notes
# stay as they were. A series record without regular seasons, as one recorded before seasons were or with only
# specials since, keeps its progress and total as its own until a regular season is recorded. A series record's
# creation that a season made rather than the user is marked as the season's, as activity reads a series record's changes made by its seasons. Episode watches are
# a TV season's; no code writes them elsewhere, but an edited backup could have, so any such are removed. The rules
# are written out here as they stood then. 0067 then adds the other constraints; it runs separately because
# PostgreSQL cannot alter a table with row changes still waiting for deferred checks in the same transaction.

# The user's own additions, the oldest recorded by 0007 when it gave every record its creation.
USER_CREATION_SOURCES = {"create", "migration"}
SERIES_FIELDS = ("status", "progress", "total", "score", "started_on", "finished_on", "started_on_unknown", "finished_on_unknown", "notes")


def settle_unfitting_rows(TrackingEntry):
    for entry in TrackingEntry.objects.filter(season_number__isnull=False).exclude(media__media_type="tv").order_by("id"):
        latest = TrackingEntry.objects.filter(
            user_id=entry.user_id, media_id=entry.media_id, season_number__isnull=True,
        ).aggregate(value=Max("playthrough"))["value"] or 0
        TrackingEntry.objects.filter(pk=entry.pk).update(
            season_number=None, season_title="", season_poster_url="", parent_entry=None, playthrough=latest + 1,
        )
    unheld = TrackingEntry.objects.filter(season_number__isnull=False, parent_entry__isnull=True, media__media_type="tv")
    for season in unheld.order_by("-season_number", "-playthrough", "-id"):
        parent = (
            TrackingEntry.objects.filter(user_id=season.user_id, media_id=season.media_id, season_number__isnull=True)
            .order_by("-playthrough", "-id")
            .first()
        ) or TrackingEntry.objects.create(
            user_id=season.user_id, media_id=season.media_id, **{field: getattr(season, field) for field in SERIES_FIELDS},
        )
        TrackingEntry.objects.filter(pk=season.pk).update(parent_entry=parent.id)


def merge_tv_series(apps, schema_editor):
    TrackingEntry = apps.get_model("media", "TrackingEntry")
    TrackingEvent = apps.get_model("media", "TrackingEvent")
    EpisodeWatch = apps.get_model("media", "EpisodeWatch")
    settle_unfitting_rows(TrackingEntry)
    TrackingEntry.objects.filter(season_number__isnull=False).update(kind="tv_season")
    TrackingEntry.objects.filter(season_number__isnull=True, media__media_type="tv").update(kind="tv_series")
    TrackingEntry.objects.filter(kind="").update(kind="work")
    EpisodeWatch.objects.exclude(entry__kind="tv_season").delete()

    works = (
        TrackingEntry.objects.filter(kind="tv_series")
        .values("user_id", "media_id")
        .annotate(count=Count("id"))
        .filter(count__gt=1)
    )
    for work in works:
        series = list(
            TrackingEntry.objects.filter(kind="tv_series", user_id=work["user_id"], media_id=work["media_id"])
            .order_by("-playthrough", "-id")
        )
        regular = TrackingEntry.objects.filter(parent_entry__in=series, season_number__gte=1)
        started = set(regular.exclude(status="planned").values_list("parent_entry_id", flat=True))
        regular = set(regular.values_list("parent_entry_id", flat=True))
        kept = next(
            (entry for entry in series if entry.id in started),
            next((entry for entry in series if entry.id in regular), series[0]),
        )
        others = [entry.id for entry in series if entry.id != kept.id]
        TrackingEntry.objects.filter(parent_entry_id__in=others).update(parent_entry_id=kept.id)
        TrackingEvent.objects.filter(entry_id__in=others).update(entry_id=kept.id)
        TrackingEntry.objects.filter(id__in=others).delete()
        # The work was added when its first series record was.
        TrackingEntry.objects.filter(id=kept.id).update(created_at=min(entry.created_at for entry in series))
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
        if source not in USER_CREATION_SOURCES:
            TrackingEvent.objects.filter(pk=event.pk).update(payload={**event.payload, "source": f"season_{source}"})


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
