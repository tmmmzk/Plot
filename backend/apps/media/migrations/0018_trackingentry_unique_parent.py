from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("media", "0017_link_tv_seasons_to_parent_entries")]

    operations = [
        migrations.AddConstraint(
            model_name="trackingentry",
            constraint=models.UniqueConstraint(
                condition=models.Q(parent_entry__isnull=False),
                fields=("parent_entry",),
                name="unique_tracking_parent_entry",
            ),
        ),
    ]
