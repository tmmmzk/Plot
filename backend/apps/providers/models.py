from django.db import models
from django.utils import timezone

from .crypto import decrypt_json, encrypt_json


class ProviderConfig(models.Model):
    class HealthStatus(models.TextChoices):
        UNKNOWN = "unknown", "Unknown"
        HEALTHY = "healthy", "Healthy"
        UNHEALTHY = "unhealthy", "Unhealthy"
        DISABLED = "disabled", "Disabled"

    provider_key = models.SlugField(max_length=80, unique=True)
    display_name = models.CharField(max_length=120)
    enabled = models.BooleanField(default=True)
    priority = models.PositiveIntegerField(default=100)
    media_types = models.JSONField(default=list, blank=True)
    capabilities = models.JSONField(default=list, blank=True)
    settings = models.JSONField(default=dict, blank=True)
    encrypted_credentials = models.TextField(blank=True)
    last_health_status = models.CharField(
        max_length=20,
        choices=HealthStatus.choices,
        default=HealthStatus.UNKNOWN,
    )
    last_health_message = models.CharField(max_length=255, blank=True)
    last_health_checked_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["priority", "display_name"]

    def __str__(self) -> str:
        return self.display_name

    @property
    def credentials_configured(self) -> bool:
        return bool(self.encrypted_credentials)

    def set_credentials(self, credentials: dict) -> None:
        self.encrypted_credentials = encrypt_json(credentials) if credentials else ""

    def get_credentials(self) -> dict:
        return decrypt_json(self.encrypted_credentials)

    def mark_health(self, status: str, message: str = "") -> None:
        self.last_health_status = status
        self.last_health_message = message[:255]
        self.last_health_checked_at = timezone.now()
