from datetime import timedelta

from django.db import migrations
from django.utils import timezone

# Days and watch times no later than the bounds 0063 adds as CHECKs (models: latest_day_on_earth and
# latest_watch_time, as written out here). Nothing done can be dated ahead of now, so such a date was a slip;
# it goes, as a start after the finish did in 0060, and a watch keeps being watched with its time unknown.
# 0063 runs separately because PostgreSQL cannot alter a table with row changes still waiting for deferred
# checks in the same transaction.


def tidy(apps, schema_editor):
    latest_day = (timezone.now() + timedelta(hours=14)).date()
    entries = apps.get_model("media", "TrackingEntry").objects
    entries.filter(started_on__gt=latest_day).update(started_on=None)
    entries.filter(finished_on__gt=latest_day).update(finished_on=None)
    watches = apps.get_model("media", "EpisodeWatch").objects
    watches.filter(watched_at__gt=timezone.now() + timedelta(minutes=5)).update(watched_at=None, watched_at_unknown=True)


class Migration(migrations.Migration):
    dependencies = [
        ("media", "0061_tracking_value_constraints"),
    ]

    operations = [migrations.RunPython(tidy, migrations.RunPython.noop)]
