from django.db import migrations
from django.db.models import F
from django.db.models.functions import Length, Substr
from django.db.models.lookups import GreaterThan

# Record values no code writes but older data or an edited backup may hold, made to match the rules the app
# saves by, as written out here; later rule changes come in their own migrations. A season linked to another
# season was not one of its series record's seasons, so the link is dropped. An unknown status becomes
# planned and an unknown library category the default. A score, progress or total out of range is brought to
# its nearest end; progress stops at the total, and a completed record has covered its whole total, as saving
# it would make it. A date marked unknown was shown as unknown, so the date goes. A start after the finish
# loses the start, which nothing counts by. Notes beyond the limit are cut to it. 0061 then adds the
# constraints; it runs separately because PostgreSQL cannot alter a table with row changes still waiting for
# deferred checks in the same transaction.

STATUSES = ["planned", "in_progress", "completed", "paused", "dropped"]
LIBRARY_CATEGORIES = ["", "movie", "tv", "anime", "manga", "game", "book", "comic", "boardgame"]
MAX_PROGRESS = 10_000_000
MAX_NOTES_LENGTH = 20_000


def tidy(apps, schema_editor):
    entries = apps.get_model("media", "TrackingEntry").objects
    entries.filter(parent_entry__season_number__isnull=False).update(parent_entry=None)
    entries.exclude(status__in=STATUSES).update(status="planned")
    entries.exclude(library_category__in=LIBRARY_CATEGORIES).update(library_category="")
    entries.filter(score__lt=0).update(score=0)
    entries.filter(score__gt=10).update(score=10)
    entries.filter(total__gt=MAX_PROGRESS).update(total=MAX_PROGRESS)
    entries.filter(progress__lt=0).update(progress=0)
    entries.filter(progress__gt=MAX_PROGRESS).update(progress=MAX_PROGRESS)
    entries.filter(progress__gt=F("total")).update(progress=F("total"))
    entries.filter(status="completed", total__isnull=False).exclude(progress=F("total")).update(progress=F("total"))
    entries.filter(started_on_unknown=True, started_on__isnull=False).update(started_on=None)
    entries.filter(finished_on_unknown=True, finished_on__isnull=False).update(finished_on=None)
    entries.filter(started_on__gt=F("finished_on")).update(started_on=None)
    entries.filter(GreaterThan(Length("notes"), MAX_NOTES_LENGTH)).update(notes=Substr("notes", 1, MAX_NOTES_LENGTH))


class Migration(migrations.Migration):
    dependencies = [
        ("media", "0059_season_owner_constraint"),
    ]

    operations = [migrations.RunPython(tidy, migrations.RunPython.noop)]
