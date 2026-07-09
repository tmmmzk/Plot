from django.db import migrations, models


class Migration(migrations.Migration):
    initial = True

    dependencies = []

    operations = [
        migrations.CreateModel(
            name="ProviderConfig",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("provider_key", models.SlugField(max_length=80, unique=True)),
                ("display_name", models.CharField(max_length=120)),
                ("enabled", models.BooleanField(default=False)),
                ("priority", models.PositiveIntegerField(default=100)),
                ("media_types", models.JSONField(blank=True, default=list)),
                ("capabilities", models.JSONField(blank=True, default=list)),
                ("settings", models.JSONField(blank=True, default=dict)),
                ("encrypted_credentials", models.TextField(blank=True)),
                (
                    "last_health_status",
                    models.CharField(
                        choices=[
                            ("unknown", "Unknown"),
                            ("healthy", "Healthy"),
                            ("unhealthy", "Unhealthy"),
                            ("disabled", "Disabled"),
                        ],
                        default="unknown",
                        max_length=20,
                    ),
                ),
                ("last_health_message", models.CharField(blank=True, max_length=255)),
                ("last_health_checked_at", models.DateTimeField(blank=True, null=True)),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                ("updated_at", models.DateTimeField(auto_now=True)),
            ],
            options={"ordering": ["priority", "display_name"]},
        ),
    ]

