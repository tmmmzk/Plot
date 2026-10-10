from django.db import migrations, models

# A season's (parent_entry, user, media) must name a series record of the same user and work, checked at
# commit as Django's own foreign keys are, because a restore creates seasons before linking them. A linked
# record must be a season. A progress change's `from` and `to` must be numbers or null.

PROGRESS_VALUE_TYPES = (
    "kind <> 'progress_changed' OR ("
    "coalesce(jsonb_typeof(payload->'from'), 'null') IN ('number', 'null') "
    "AND coalesce(jsonb_typeof(payload->'to'), 'null') IN ('number', 'null'))"
)


class Migration(migrations.Migration):
    dependencies = [
        ("media", "0058_tidy_season_links_and_progress_values"),
    ]

    operations = [
        migrations.AddConstraint(
            model_name="trackingentry",
            constraint=models.UniqueConstraint(fields=["id", "user", "media"], name="tracking_entry_owner"),
        ),
        migrations.AddConstraint(
            model_name="trackingentry",
            constraint=models.CheckConstraint(
                condition=models.Q(parent_entry__isnull=True) | models.Q(season_number__isnull=False),
                name="tracking_linked_record_is_season",
            ),
        ),
        migrations.RunSQL(
            "ALTER TABLE media_trackingentry ADD CONSTRAINT tracking_season_parent_owner "
            "FOREIGN KEY (parent_entry_id, user_id, media_id) REFERENCES media_trackingentry (id, user_id, media_id) "
            "DEFERRABLE INITIALLY DEFERRED",
            "ALTER TABLE media_trackingentry DROP CONSTRAINT tracking_season_parent_owner",
        ),
        migrations.RunSQL(
            f"ALTER TABLE media_trackingevent ADD CONSTRAINT tracking_progress_values_are_numbers CHECK ({PROGRESS_VALUE_TYPES})",
            "ALTER TABLE media_trackingevent DROP CONSTRAINT tracking_progress_values_are_numbers",
        ),
    ]
