from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [
        ("core", "0008_userpreferences_complete_all_tv_seasons"),
    ]

    operations = [
        migrations.CreateModel(
            name="AuthPoster",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("tmdb_id", models.PositiveBigIntegerField()),
                ("media_type", models.CharField(choices=[("movie", "Movie"), ("tv", "TV")], max_length=10)),
                ("title", models.CharField(max_length=255)),
                ("year", models.PositiveSmallIntegerField(blank=True, null=True)),
                ("poster_path", models.CharField(max_length=255)),
                ("revision", models.CharField(db_index=True, max_length=20)),
                ("position", models.PositiveSmallIntegerField()),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                ("updated_at", models.DateTimeField(auto_now=True)),
            ],
            options={"ordering": ["position", "id"]},
        ),
        migrations.AddConstraint(
            model_name="authposter",
            constraint=models.UniqueConstraint(
                fields=("media_type", "tmdb_id"),
                name="core_authposter_unique_tmdb_item",
            ),
        ),
        migrations.AddConstraint(
            model_name="authposter",
            constraint=models.UniqueConstraint(
                fields=("position",),
                name="core_authposter_unique_position",
            ),
        ),
    ]
