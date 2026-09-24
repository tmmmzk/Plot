from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [
        ("core", "0015_userpreferences_setup_completed"),
    ]

    operations = [
        migrations.AddField(
            model_name="userpreferences",
            name="show_voice_actor_info",
            field=models.BooleanField(default=True),
        ),
    ]
