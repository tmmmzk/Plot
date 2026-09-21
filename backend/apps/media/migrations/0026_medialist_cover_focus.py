from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("media", "0025_media_artwork_point_colors")]

    operations = [
        migrations.AddField(
            model_name="medialist",
            name="cover_focus_x",
            field=models.FloatField(default=0.5),
        ),
        migrations.AddField(
            model_name="medialist",
            name="cover_focus_y",
            field=models.FloatField(default=0.5),
        ),
        migrations.AddConstraint(
            model_name="medialist",
            constraint=models.CheckConstraint(
                condition=(
                    models.Q(cover_focus_x__gte=0, cover_focus_x__lte=1)
                    & models.Q(cover_focus_y__gte=0, cover_focus_y__lte=1)
                ),
                name="media_list_cover_focus_range",
            ),
        ),
    ]
