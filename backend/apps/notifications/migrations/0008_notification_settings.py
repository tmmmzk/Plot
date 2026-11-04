import datetime

import django.db.models.deletion
import django.utils.timezone
from django.conf import settings
from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [
        ("media", "0071_unique_release_episode"),
        ("notifications", "0007_legacy_apprise_urls"),
        migrations.swappable_dependency(settings.AUTH_USER_MODEL),
    ]

    operations = [
        migrations.CreateModel(
            name="NotificationSettings",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("release_enabled", models.BooleanField(default=True)),
                ("lead_minutes", models.PositiveIntegerField(default=60)),
                ("digest_enabled", models.BooleanField(default=False)),
                ("digest_time", models.TimeField(default=datetime.time(9, 0))),
                ("release_changed_at", models.DateTimeField(default=django.utils.timezone.now)),
                ("digest_changed_at", models.DateTimeField(default=django.utils.timezone.now)),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                ("updated_at", models.DateTimeField(auto_now=True)),
                (
                    "excluded_media",
                    models.ManyToManyField(blank=True, related_name="excluded_notification_settings", to="media.mediaitem"),
                ),
                (
                    "user",
                    models.OneToOneField(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="notification_settings",
                        to=settings.AUTH_USER_MODEL,
                    ),
                ),
            ],
            options={
                "constraints": [
                    models.CheckConstraint(
                        condition=models.Q(("lead_minutes__lte", 10080)),
                        name="notification_settings_lead_lte_week",
                    )
                ],
            },
        ),
        migrations.AddField(
            model_name="digestnotificationdelivery",
            name="channel",
            field=models.ForeignKey(
                null=True,
                on_delete=django.db.models.deletion.CASCADE,
                related_name="digest_deliveries",
                to="notifications.notificationchannel",
            ),
        ),
    ]
