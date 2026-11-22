from django.db import migrations

# Destination labels written in Korean before they were left to the screen: "Discord 웹훅 · …1234" and
# "Pushbullet · 모든 기기" become "Discord · …1234" and "Pushbullet", as new channels are labelled.
DISCORD_PREFIX = "Discord 웹훅 · "
PUSHBULLET_LABEL = "Pushbullet · 모든 기기"


def plain_destination_labels(apps, schema_editor):
    Channel = apps.get_model("notifications", "NotificationChannel")
    changed = []
    for channel in Channel.objects.filter(destination_label__startswith=DISCORD_PREFIX).only("id", "destination_label"):
        channel.destination_label = f"Discord · {channel.destination_label.removeprefix(DISCORD_PREFIX)}"
        changed.append(channel)
    Channel.objects.bulk_update(changed, ["destination_label"])
    Channel.objects.filter(destination_label=PUSHBULLET_LABEL).update(destination_label="Pushbullet")


class Migration(migrations.Migration):
    dependencies = [
        ("notifications", "0010_remove_notification_rules"),
    ]

    operations = [
        # Upgrades do not go back; an update gone wrong is undone from the dump taken before it.
        migrations.RunPython(plain_destination_labels, migrations.RunPython.noop),
    ]
