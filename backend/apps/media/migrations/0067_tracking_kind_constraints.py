from django.db import migrations, models

# Each kind of record keeps its own shape (0066 filled the kinds and merged a work's TV series records into one).
# A season's parent now has to be a TV series record, as series_key is set only on those, and an episode watch
# has to be under a TV season record, as its constant entry_kind must match the record's kind.

SEASON_PARENT_FK = (
    "ALTER TABLE media_trackingentry ADD CONSTRAINT tracking_season_parent_owner "
    "FOREIGN KEY (parent_entry_id, user_id, media_id) REFERENCES media_trackingentry (series_key, user_id, media_id) "
    "DEFERRABLE INITIALLY DEFERRED"
)
DROP_SEASON_PARENT_FK = "ALTER TABLE media_trackingentry DROP CONSTRAINT tracking_season_parent_owner"
WATCH_SEASON_FK = (
    "ALTER TABLE media_episodewatch ADD CONSTRAINT episode_watch_on_season "
    "FOREIGN KEY (entry_id, entry_kind) REFERENCES media_trackingentry (id, kind) "
    "DEFERRABLE INITIALLY DEFERRED"
)
DROP_WATCH_SEASON_FK = "ALTER TABLE media_episodewatch DROP CONSTRAINT episode_watch_on_season"
SERIES_KEY = models.GeneratedField(
    db_persist=True,
    expression=models.Case(models.When(kind="tv_series", then=models.F("id"))),
    output_field=models.BigIntegerField(),
)


class Migration(migrations.Migration):
    dependencies = [
        ("media", "0066_one_tv_series_per_work"),
    ]

    operations = [
        migrations.RunSQL(DROP_SEASON_PARENT_FK, SEASON_PARENT_FK),
        migrations.RemoveConstraint(model_name="trackingentry", name="tracking_series_owner"),
        # A generated column's expression cannot change in place.
        migrations.RemoveField(model_name="trackingentry", name="series_key"),
        migrations.AddField(model_name="trackingentry", name="series_key", field=SERIES_KEY),
        migrations.AddConstraint(
            model_name="trackingentry",
            constraint=models.UniqueConstraint(fields=("series_key", "user", "media"), name="tracking_series_owner"),
        ),
        migrations.RunSQL(SEASON_PARENT_FK, DROP_SEASON_PARENT_FK),
        migrations.RemoveConstraint(model_name="trackingentry", name="tracking_linked_record_is_season"),
        migrations.AddConstraint(
            model_name="trackingentry",
            constraint=models.CheckConstraint(
                condition=models.Q(
                    models.Q(("kind", "work"), ("parent_entry__isnull", True), ("season_number__isnull", True)),
                    models.Q(
                        ("kind", "tv_series"), ("parent_entry__isnull", True), ("playthrough", 1),
                        ("season_number__isnull", True),
                    ),
                    models.Q(("kind", "tv_season"), ("parent_entry__isnull", False), ("season_number__isnull", False)),
                    _connector="OR",
                ),
                name="tracking_kind_shape",
            ),
        ),
        migrations.AddConstraint(
            model_name="trackingentry",
            constraint=models.CheckConstraint(
                condition=models.Q(
                    models.Q(("kind", "tv_series"), ("series_progress__in", ["seasons", "own"])),
                    models.Q(models.Q(("kind", "tv_series"), _negated=True), ("series_progress", "")),
                    _connector="OR",
                ),
                name="tracking_series_progress_valid",
            ),
        ),
        migrations.AddConstraint(
            model_name="trackingentry",
            constraint=models.UniqueConstraint(
                condition=models.Q(("kind", "tv_series")), fields=("user", "media"), name="tracking_one_tv_series",
            ),
        ),
        migrations.AddConstraint(
            model_name="trackingentry",
            constraint=models.UniqueConstraint(fields=("id", "kind"), name="tracking_id_kind"),
        ),
        migrations.AddField(
            model_name="episodewatch",
            name="entry_kind",
            field=models.GeneratedField(
                db_persist=True, expression=models.Value("tv_season"), output_field=models.CharField(max_length=20),
            ),
        ),
        migrations.RunSQL(WATCH_SEASON_FK, DROP_WATCH_SEASON_FK),
    ]
