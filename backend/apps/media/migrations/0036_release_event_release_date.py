from django.db import migrations, models
from django.db.models.functions import TruncDate
from django.utils import timezone


def fill_release_dates(apps, schema_editor):
    # Providers saved a date-only event at 09:00 of its day in the server's time zone (TZ), so its day is
    # read back in that zone. That is the original day as long as TZ has not changed since the event was
    # saved; after a change it keeps the day the screens were already showing.
    ReleaseEvent = apps.get_model("media", "ReleaseEvent")
    ReleaseEvent.objects.using(schema_editor.connection.alias).filter(precision="date").update(
        release_date=TruncDate("airs_at", tzinfo=timezone.get_default_timezone()),
    )


class Migration(migrations.Migration):
    dependencies = [("media", "0035_release_schedule_retry")]

    operations = [
        migrations.AddField(
            model_name="releaseevent",
            name="release_date",
            field=models.DateField(blank=True, null=True),
        ),
        migrations.RunPython(fill_release_dates, migrations.RunPython.noop),
    ]
