from django.db import migrations


class Migration(migrations.Migration):
    """A TV series record holds every season record of its work, not one."""

    dependencies = [
        ("media", "0064_drop_comic_boardgame"),
    ]

    operations = [
        migrations.RemoveConstraint(
            model_name="trackingentry",
            name="unique_tracking_parent_entry",
        ),
    ]
