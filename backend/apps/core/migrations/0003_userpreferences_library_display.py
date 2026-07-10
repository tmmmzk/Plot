from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [
        ("core", "0002_userpreferences_home_sections"),
    ]

    operations = [
        migrations.AddField(
            model_name="userpreferences",
            name="duplicate_display",
            field=models.CharField(
                choices=[("latest", "Latest tracking only"), ("all", "All trackings")],
                default="latest",
                max_length=10,
            ),
        ),
        migrations.AddField(
            model_name="userpreferences",
            name="library_grouping",
            field=models.CharField(
                choices=[("status", "Group by status"), ("none", "Do not group")],
                default="status",
                max_length=10,
            ),
        ),
    ]
