from django.db import migrations, models

from apps.media.tracking_state import EVENT_PAYLOAD_SHAPE_SQL, PROGRESS_CHANGE_VALUES_SQL

# A season's (parent_entry, user, media) must name a series record of the same user and work, checked at
# commit as Django's own foreign keys are, because a restore creates seasons before linking them. A linked
# record must be a season. An event payload is an object whose change values are plain, and a progress
# change's `from` and `to` are progress values or null.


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
            f"ALTER TABLE media_trackingevent ADD CONSTRAINT tracking_progress_values_are_numbers CHECK ({PROGRESS_CHANGE_VALUES_SQL})",
            "ALTER TABLE media_trackingevent DROP CONSTRAINT tracking_progress_values_are_numbers",
        ),
        migrations.RunSQL(
            f"ALTER TABLE media_trackingevent ADD CONSTRAINT tracking_event_payload_shape CHECK ({EVENT_PAYLOAD_SHAPE_SQL})",
            "ALTER TABLE media_trackingevent DROP CONSTRAINT tracking_event_payload_shape",
        ),
    ]
