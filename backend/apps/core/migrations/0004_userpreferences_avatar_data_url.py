from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [
        ("core", "0003_userpreferences_library_display"),
    ]

    operations = [
        migrations.AddField(
            model_name="userpreferences",
            name="avatar_data_url",
            field=models.TextField(blank=True),
        ),
    ]
