import django.db.models.deletion
from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [
        ("notifications", "0009_merge_rules_into_settings"),
    ]

    operations = [
        migrations.RemoveConstraint(
            model_name="releasenotificationdelivery",
            name="unique_rule_release_delivery",
        ),
        migrations.RemoveConstraint(
            model_name="digestnotificationdelivery",
            name="unique_rule_digest_delivery",
        ),
        migrations.RemoveField(model_name="releasenotificationdelivery", name="rule"),
        migrations.RemoveField(model_name="digestnotificationdelivery", name="rule"),
        migrations.AlterField(
            model_name="digestnotificationdelivery",
            name="channel",
            field=models.ForeignKey(
                on_delete=django.db.models.deletion.CASCADE,
                related_name="digest_deliveries",
                to="notifications.notificationchannel",
            ),
        ),
        migrations.AddConstraint(
            model_name="releasenotificationdelivery",
            constraint=models.UniqueConstraint(fields=("channel", "release_event"), name="unique_channel_release_delivery"),
        ),
        migrations.AddConstraint(
            model_name="digestnotificationdelivery",
            constraint=models.UniqueConstraint(fields=("channel", "digest_date"), name="unique_channel_digest_delivery"),
        ),
        migrations.DeleteModel(name="NotificationRule"),
    ]
