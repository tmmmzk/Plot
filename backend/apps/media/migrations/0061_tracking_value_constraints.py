import django.db.models.functions.text
import django.db.models.lookups
from django.db import migrations, models

# A season's (parent_entry, user, media) now names a series record's series_key, which a season does not
# have, so a season is linked only to a series record of its own user and work. The record values the app
# saves become CHECKs (0060 tidied older rows to them).


class Migration(migrations.Migration):
    dependencies = [
        ("media", "0060_tidy_tracking_values"),
    ]

    operations = [
        migrations.AddField(
            model_name="trackingentry",
            name="series_key",
            field=models.GeneratedField(db_persist=True, expression=models.Case(models.When(season_number__isnull=True, then=models.F("id"))), output_field=models.BigIntegerField()),
        ),
        migrations.AddConstraint(
            model_name="trackingentry",
            constraint=models.UniqueConstraint(fields=("series_key", "user", "media"), name="tracking_series_owner"),
        ),
        migrations.RunSQL(
            "ALTER TABLE media_trackingentry DROP CONSTRAINT tracking_season_parent_owner; "
            "ALTER TABLE media_trackingentry ADD CONSTRAINT tracking_season_parent_owner "
            "FOREIGN KEY (parent_entry_id, user_id, media_id) REFERENCES media_trackingentry (series_key, user_id, media_id) "
            "DEFERRABLE INITIALLY DEFERRED",
            "ALTER TABLE media_trackingentry DROP CONSTRAINT tracking_season_parent_owner; "
            "ALTER TABLE media_trackingentry ADD CONSTRAINT tracking_season_parent_owner "
            "FOREIGN KEY (parent_entry_id, user_id, media_id) REFERENCES media_trackingentry (id, user_id, media_id) "
            "DEFERRABLE INITIALLY DEFERRED",
        ),
        migrations.RemoveConstraint(
            model_name="trackingentry",
            name="tracking_entry_owner",
        ),
        migrations.AddConstraint(
            model_name="trackingentry",
            constraint=models.CheckConstraint(condition=models.Q(("status__in", ["planned", "in_progress", "completed", "paused", "dropped"])), name="tracking_status_valid"),
        ),
        migrations.AddConstraint(
            model_name="trackingentry",
            constraint=models.CheckConstraint(condition=models.Q(("library_category__in", ["", "movie", "tv", "anime", "manga", "game", "book", "comic", "boardgame"])), name="tracking_library_category_valid"),
        ),
        migrations.AddConstraint(
            model_name="trackingentry",
            constraint=models.CheckConstraint(condition=models.Q(("score__gte", 0), ("score__lte", 10)), name="tracking_score_range"),
        ),
        migrations.AddConstraint(
            model_name="trackingentry",
            constraint=models.CheckConstraint(condition=models.Q(("progress__gte", 0), ("progress__lte", 10000000)), name="tracking_progress_range"),
        ),
        migrations.AddConstraint(
            model_name="trackingentry",
            constraint=models.CheckConstraint(condition=models.Q(("total__lte", 10000000)), name="tracking_total_range"),
        ),
        migrations.AddConstraint(
            model_name="trackingentry",
            constraint=models.CheckConstraint(condition=models.Q(("total__isnull", True), ("progress__lte", models.F("total")), _connector="OR"), name="tracking_progress_within_total"),
        ),
        migrations.AddConstraint(
            model_name="trackingentry",
            constraint=models.CheckConstraint(condition=models.Q(models.Q(("status", "completed"), _negated=True), ("total__isnull", True), ("progress", models.F("total")), _connector="OR"), name="tracking_completed_covers_total"),
        ),
        migrations.AddConstraint(
            model_name="trackingentry",
            constraint=models.CheckConstraint(condition=models.Q(("started_on__isnull", True), ("finished_on__isnull", True), ("started_on__lte", models.F("finished_on")), _connector="OR"), name="tracking_dates_in_order"),
        ),
        migrations.AddConstraint(
            model_name="trackingentry",
            constraint=models.CheckConstraint(condition=models.Q(("started_on_unknown", False), ("started_on__isnull", True), _connector="OR"), name="tracking_unknown_start_has_no_date"),
        ),
        migrations.AddConstraint(
            model_name="trackingentry",
            constraint=models.CheckConstraint(condition=models.Q(("finished_on_unknown", False), ("finished_on__isnull", True), _connector="OR"), name="tracking_unknown_finish_has_no_date"),
        ),
        migrations.AddConstraint(
            model_name="trackingentry",
            constraint=models.CheckConstraint(condition=models.Q(django.db.models.lookups.LessThanOrEqual(django.db.models.functions.text.Length("notes"), 20000)), name="tracking_notes_length"),
        ),
    ]
