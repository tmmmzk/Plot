from django.db import migrations
from django.db.models import Count


def one_category_per_work(apps, schema_editor):
    """Give each of a user's works one category on all its records, as changing it in the app does. Only restoring a
    backup could split one; the work takes what restoring now leaves: a TV work its series record's, any other work its
    latest playthrough's."""
    TrackingEntry = apps.get_model("media", "TrackingEntry")
    database = schema_editor.connection.alias
    split = (
        TrackingEntry.objects.using(database)
        .values("user_id", "media_id")
        .annotate(categories=Count("library_category", distinct=True))
        .filter(categories__gt=1)
    )
    for work in split.iterator(chunk_size=500):
        records = TrackingEntry.objects.using(database).filter(user_id=work["user_id"], media_id=work["media_id"])
        decides = records.filter(season_number__isnull=True).order_by("-playthrough").first()
        records.exclude(library_category=decides.library_category).update(library_category=decides.library_category)


class Migration(migrations.Migration):
    dependencies = [("media", "0072_release_event_type_fields")]

    operations = [migrations.RunPython(one_category_per_work, migrations.RunPython.noop)]
