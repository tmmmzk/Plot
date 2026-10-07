from django.db import migrations

from apps.providers.normalization import clean_localized_title

# TMDB titles were cleaned only when shown until titles came to be cleaned once, as they are stored. A
# title stored before then (added from the client's title or restored from a backup) can still repeat
# its original title ("번역 - Original") or be quoted, so it is cleaned here once, the way a new one is.
# Only the title column changes, so `updated_at` and everything derived from metadata stay as they were.
# Rolling back keeps the clean title, which earlier versions show as it is.


def clean_titles(apps, schema_editor):
    MediaItem = apps.get_model("media", "MediaItem")
    for media in MediaItem.objects.filter(primary_provider="tmdb").only("id", "title", "original_title").iterator():
        title = clean_localized_title(media.title, media.original_title)
        if title != media.title:
            MediaItem.objects.filter(pk=media.pk).update(title=title)


class Migration(migrations.Migration):
    dependencies = [
        ("media", "0049_media_external_url"),
    ]

    operations = [migrations.RunPython(clean_titles, migrations.RunPython.noop)]
