import hashlib

from django.db import migrations


# A poster's revision is the hash of its TMDB source URL, so moving the sign-in posters from w500 to w342 changes every
# saved revision. The sizes are written out here so the migration keeps meaning the same after the setting moves on.
def revisions_for(size):
    def update(apps, schema_editor):
        AuthPoster = apps.get_model("core", "AuthPoster")
        posters = list(AuthPoster.objects.only("poster_path"))
        for poster in posters:
            source = f"https://image.tmdb.org/t/p/{size}{poster.poster_path.strip()}"
            poster.revision = hashlib.sha256(source.encode("utf-8")).hexdigest()[:20]
        AuthPoster.objects.bulk_update(posters, ["revision"])

    return update


class Migration(migrations.Migration):
    dependencies = [
        ("core", "0016_userpreferences_show_voice_actor_info"),
    ]

    operations = [
        migrations.RunPython(revisions_for("w342"), revisions_for("w500")),
    ]
