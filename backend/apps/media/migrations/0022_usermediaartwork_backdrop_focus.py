from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [
        ("media", "0021_trackingentry_library_category"),
    ]

    operations = [
        migrations.AddField(
            model_name="usermediaartwork",
            name="backdrop_focus_x",
            field=models.FloatField(default=0.5),
        ),
        migrations.AddField(
            model_name="usermediaartwork",
            name="backdrop_focus_y",
            field=models.FloatField(default=0.5),
        ),
        migrations.AddConstraint(
            model_name="usermediaartwork",
            constraint=models.CheckConstraint(
                condition=(
                    models.Q(backdrop_focus_x__gte=0, backdrop_focus_x__lte=1)
                    & models.Q(backdrop_focus_y__gte=0, backdrop_focus_y__lte=1)
                ),
                name="media_artwork_backdrop_focus_range",
            ),
        ),
    ]
