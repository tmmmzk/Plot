import apps.media.models
from django.db import migrations, models

# A record's days and a watch's time are no later than now, as the app saves them (0062 tidied older rows).


class Migration(migrations.Migration):
    dependencies = [
        ("media", "0062_tidy_dates_ahead"),
    ]

    operations = [
        migrations.AddConstraint(
            model_name="episodewatch",
            constraint=models.CheckConstraint(condition=models.Q(("watched_at__isnull", True), ("watched_at__lte", apps.media.models.LatestWatchTime()), _connector="OR"), name="episode_watch_time_not_ahead"),
        ),
        migrations.AddConstraint(
            model_name="trackingentry",
            constraint=models.CheckConstraint(condition=models.Q(models.Q(("started_on__isnull", True), ("started_on__lte", apps.media.models.LatestDayOnEarth()), _connector="OR"), models.Q(("finished_on__isnull", True), ("finished_on__lte", apps.media.models.LatestDayOnEarth()), _connector="OR")), name="tracking_dates_not_ahead"),
        ),
    ]
