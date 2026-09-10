from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("core", "0010_userpreferences_search_sources")]

    operations = [
        migrations.AddField(
            model_name="userpreferences",
            name="home_background_revision",
            field=models.CharField(blank=True, max_length=20),
        ),
    ]
