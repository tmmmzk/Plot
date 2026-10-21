from django.db import migrations, models

# Comics and board games never had a provider, so no search could add one; only a restored backup or a smart
# list rule sent to the API could.
# Stop here rather than delete such rows, so whoever runs this decides what they become.
DROPPED_TYPES = ["comic", "boardgame"]
MEDIA_TYPES = [("movie", "Movie"), ("tv", "TV"), ("anime", "Anime"), ("manga", "Manga"), ("game", "Game"), ("book", "Book")]


def refuse_dropped_types(apps, schema_editor):
    MediaItem = apps.get_model("media", "MediaItem")
    MediaExternalId = apps.get_model("media", "MediaExternalId")
    TrackingEntry = apps.get_model("media", "TrackingEntry")
    MediaList = apps.get_model("media", "MediaList")
    left = (
        MediaItem.objects.filter(models.Q(media_type__in=DROPPED_TYPES) | models.Q(library_category__in=DROPPED_TYPES)).count()
        + MediaExternalId.objects.filter(media_type__in=DROPPED_TYPES).count()
        + TrackingEntry.objects.filter(library_category__in=DROPPED_TYPES).count()
        # Saved rules are checked again whenever the list is edited or restored, so such a list could not be either.
        + MediaList.objects.filter(
            models.Q(rules__conditions__contains=[{"field": "category", "values": ["comic"]}])
            | models.Q(rules__conditions__contains=[{"field": "category", "values": ["boardgame"]}])
        ).count()
    )
    if left:
        raise RuntimeError(f"{left} rows still use comic or boardgame; change or delete them before migrating")


class Migration(migrations.Migration):
    dependencies = [
        ("media", "0063_date_bounds_constraints"),
    ]

    operations = [
        migrations.RunPython(refuse_dropped_types, migrations.RunPython.noop),
        migrations.RemoveConstraint(
            model_name="trackingentry",
            name="tracking_library_category_valid",
        ),
        migrations.AlterField(
            model_name="mediaexternalid",
            name="media_type",
            field=models.CharField(choices=MEDIA_TYPES, max_length=20),
        ),
        migrations.AlterField(
            model_name="mediaitem",
            name="library_category",
            field=models.CharField(blank=True, choices=MEDIA_TYPES, max_length=20),
        ),
        migrations.AlterField(
            model_name="mediaitem",
            name="media_type",
            field=models.CharField(choices=MEDIA_TYPES, max_length=20),
        ),
        migrations.AlterField(
            model_name="trackingentry",
            name="library_category",
            field=models.CharField(blank=True, choices=MEDIA_TYPES, default="", max_length=20),
        ),
        migrations.AddConstraint(
            model_name="trackingentry",
            constraint=models.CheckConstraint(
                condition=models.Q(("library_category__in", ["", "movie", "tv", "anime", "manga", "game", "book"])),
                name="tracking_library_category_valid",
            ),
        ),
    ]
