import apps.core.models
from django.conf import settings
from django.db import migrations, models
import django.db.models.deletion


class Migration(migrations.Migration):
    dependencies = [
        migrations.swappable_dependency(settings.AUTH_USER_MODEL),
        ("core", "0005_related_link_behavior_email_policy"),
    ]

    operations = [
        migrations.CreateModel(
            name="UserSecurity",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("webauthn_user_handle", models.CharField(default=apps.core.models.default_webauthn_user_handle, editable=False, max_length=64, unique=True)),
                ("totp_secret_encrypted", models.TextField(blank=True)),
                ("totp_confirmed_at", models.DateTimeField(blank=True, null=True)),
                ("totp_last_used_timecode", models.BigIntegerField(default=-1)),
                ("recovery_code_hashes", models.JSONField(blank=True, default=list)),
                ("updated_at", models.DateTimeField(auto_now=True)),
                ("user", models.OneToOneField(on_delete=django.db.models.deletion.CASCADE, related_name="trackit_security", to=settings.AUTH_USER_MODEL)),
            ],
        ),
        migrations.CreateModel(
            name="PasskeyCredential",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("credential_id", models.BinaryField(editable=False, unique=True)),
                ("public_key", models.BinaryField(editable=False)),
                ("sign_count", models.BigIntegerField(default=0)),
                ("name", models.CharField(max_length=80)),
                ("transports", models.JSONField(blank=True, default=list)),
                ("device_type", models.CharField(blank=True, max_length=32)),
                ("backed_up", models.BooleanField(default=False)),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                ("last_used_at", models.DateTimeField(blank=True, null=True)),
                ("user", models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name="trackit_passkeys", to=settings.AUTH_USER_MODEL)),
            ],
            options={"ordering": ["-created_at", "-id"]},
        ),
    ]
