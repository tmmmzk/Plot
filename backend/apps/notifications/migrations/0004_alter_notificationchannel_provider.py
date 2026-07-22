from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [
        ("notifications", "0003_alter_releasenotificationdelivery_rule"),
    ]

    operations = [
        migrations.AlterField(
            model_name="notificationchannel",
            name="provider",
            field=models.CharField(
                choices=[
                    ("discord", "Discord"),
                    ("telegram", "Telegram"),
                    ("email", "Email"),
                    ("ntfy", "ntfy"),
                    ("slack", "Slack"),
                    ("gotify", "Gotify"),
                    ("pushover", "Pushover"),
                ],
                max_length=20,
            ),
        ),
    ]
