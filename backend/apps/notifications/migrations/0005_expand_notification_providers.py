from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [
        ("notifications", "0004_alter_notificationchannel_provider"),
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
                    ("google-chat", "Google Chat"),
                    ("mattermost", "Mattermost"),
                    ("gotify", "Gotify"),
                    ("pushover", "Pushover"),
                    ("pushbullet", "Pushbullet"),
                    ("apprise-api", "Apprise API"),
                    ("bark", "Bark"),
                    ("chanify", "Chanify"),
                    ("guilded", "Guilded"),
                    ("home-assistant", "Home Assistant"),
                    ("ifttt", "IFTTT"),
                    ("matrix", "Matrix"),
                    ("rocket-chat", "Rocket.Chat"),
                    ("synology-chat", "Synology Chat"),
                    ("webex", "Webex"),
                ],
                max_length=20,
            ),
        ),
    ]
