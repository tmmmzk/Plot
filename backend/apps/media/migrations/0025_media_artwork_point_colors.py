from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [
        ("media", "0024_medialist_backup_id"),
    ]

    operations = [
        migrations.AddField(
            model_name="mediaitem",
            name="backdrop_point_color",
            field=models.CharField(blank=True, max_length=7),
        ),
        migrations.AddField(
            model_name="mediaitem",
            name="backdrop_point_color_revision",
            field=models.CharField(blank=True, max_length=20),
        ),
        migrations.AddField(
            model_name="mediaitem",
            name="poster_point_color",
            field=models.CharField(blank=True, max_length=7),
        ),
        migrations.AddField(
            model_name="mediaitem",
            name="poster_point_color_revision",
            field=models.CharField(blank=True, max_length=20),
        ),
        migrations.AddField(
            model_name="usermediaartwork",
            name="backdrop_point_color",
            field=models.CharField(blank=True, max_length=7),
        ),
        migrations.AddField(
            model_name="usermediaartwork",
            name="poster_point_color",
            field=models.CharField(blank=True, max_length=7),
        ),
    ]
