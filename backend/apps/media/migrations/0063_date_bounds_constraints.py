import apps.media.models
from django.db import migrations, models

# A record's days and a watch's time are no later than now, as the app saves them (0062 tidied older rows).
# The SQL is written out as it stood then, so a later change to the bounds in models comes in its own migration;
# the model state names the bounds the models keep in Meta.
WATCH_TIME_NOT_AHEAD_SQL = "watched_at IS NULL OR watched_at <= (statement_timestamp() + interval '300 seconds')"
LATEST_DAY_SQL = "((statement_timestamp() AT TIME ZONE 'Etc/GMT-14')::date)"
TRACKING_DATES_NOT_AHEAD_SQL = (
    f"(started_on IS NULL OR started_on <= {LATEST_DAY_SQL}) AND (finished_on IS NULL OR finished_on <= {LATEST_DAY_SQL})"
)


class Migration(migrations.Migration):
    dependencies = [
        ("media", "0062_tidy_dates_ahead"),
    ]

    operations = [
        migrations.RunSQL(
            f"ALTER TABLE media_episodewatch ADD CONSTRAINT episode_watch_time_not_ahead CHECK ({WATCH_TIME_NOT_AHEAD_SQL})",
            "ALTER TABLE media_episodewatch DROP CONSTRAINT episode_watch_time_not_ahead",
            state_operations=[
                migrations.AddConstraint(
                    model_name="episodewatch",
                    constraint=models.CheckConstraint(condition=models.Q(("watched_at__isnull", True), ("watched_at__lte", apps.media.models.LatestWatchTime()), _connector="OR"), name="episode_watch_time_not_ahead"),
                ),
            ],
        ),
        migrations.RunSQL(
            f"ALTER TABLE media_trackingentry ADD CONSTRAINT tracking_dates_not_ahead CHECK ({TRACKING_DATES_NOT_AHEAD_SQL})",
            "ALTER TABLE media_trackingentry DROP CONSTRAINT tracking_dates_not_ahead",
            state_operations=[
                migrations.AddConstraint(
                    model_name="trackingentry",
                    constraint=models.CheckConstraint(condition=models.Q(models.Q(("started_on__isnull", True), ("started_on__lte", apps.media.models.LatestDayOnEarth()), _connector="OR"), models.Q(("finished_on__isnull", True), ("finished_on__lte", apps.media.models.LatestDayOnEarth()), _connector="OR")), name="tracking_dates_not_ahead"),
                ),
            ],
        ),
    ]
