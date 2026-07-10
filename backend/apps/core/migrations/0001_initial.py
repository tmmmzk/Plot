import django.db.models.deletion
from django.conf import settings
from django.db import migrations, models


class Migration(migrations.Migration):
    initial = True

    dependencies = [
        migrations.swappable_dependency(settings.AUTH_USER_MODEL),
    ]

    operations = [
        migrations.CreateModel(
            name="UserPreferences",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                (
                    "date_format",
                    models.CharField(
                        choices=[
                            ("yyyy-mm-dd", "YYYY-MM-DD"),
                            ("yyyy.mm.dd", "YYYY.MM.DD"),
                            ("dd/mm/yyyy", "DD/MM/YYYY"),
                            ("mm/dd/yyyy", "MM/DD/YYYY"),
                        ],
                        default="yyyy-mm-dd",
                        max_length=20,
                    ),
                ),
                ("time_format", models.CharField(choices=[("24h", "24-hour"), ("12h", "12-hour")], default="24h", max_length=4)),
                (
                    "week_starts_on",
                    models.CharField(
                        choices=[("monday", "Monday"), ("sunday", "Sunday"), ("saturday", "Saturday")],
                        default="monday",
                        max_length=10,
                    ),
                ),
                (
                    "locale",
                    models.CharField(
                        choices=[("ko-KR", "Korean"), ("en-US", "English"), ("ja-JP", "Japanese")],
                        default="ko-KR",
                        max_length=10,
                    ),
                ),
                ("set_finished_on_complete", models.BooleanField(default=True)),
                ("set_started_on_progress", models.BooleanField(default=True)),
                ("updated_at", models.DateTimeField(auto_now=True)),
                (
                    "user",
                    models.OneToOneField(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="trackit_preferences",
                        to=settings.AUTH_USER_MODEL,
                    ),
                ),
            ],
        ),
    ]
