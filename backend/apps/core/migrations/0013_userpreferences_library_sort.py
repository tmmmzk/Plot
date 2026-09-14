from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [
        ("core", "0012_userpreferences_theme"),
    ]

    operations = [
        migrations.AddField(
            model_name="userpreferences",
            name="library_sort",
            field=models.CharField(
                choices=[
                    ("recent", "Recently updated"),
                    ("title", "Title"),
                    ("release", "Release date"),
                    ("progress", "Progress"),
                ],
                default="recent",
                max_length=10,
            ),
        ),
    ]
