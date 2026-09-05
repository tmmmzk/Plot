from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("core", "0009_authposter")]

    operations = [
        migrations.AddField(
            model_name="userpreferences",
            name="search_sources",
            field=models.JSONField(blank=True, default=dict),
        ),
    ]
