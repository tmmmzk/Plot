from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("core", "0011_userpreferences_home_background_revision")]

    operations = [
        migrations.AddField(
            model_name="userpreferences",
            name="theme",
            field=models.CharField(
                choices=[("system", "System"), ("light", "Light"), ("dark", "Dark")],
                default="system",
                max_length=6,
            ),
        ),
    ]
