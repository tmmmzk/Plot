from datetime import datetime
from typing import Any

from ninja import Router, Schema
from ninja.errors import HttpError
from ninja.security import django_auth

from .models import ProviderConfig
from .search import missing_required_credentials

router = Router(tags=["providers"])


class ProviderOut(Schema):
    provider_key: str
    display_name: str
    enabled: bool
    priority: int
    media_types: list[str]
    capabilities: list[str]
    settings: dict[str, Any]
    credentials_configured: bool
    last_health_status: str
    last_health_message: str
    last_health_checked_at: datetime | None


class ProviderPatchIn(Schema):
    enabled: bool | None = None
    priority: int | None = None
    settings: dict[str, Any] | None = None
    credentials: dict[str, Any] | None = None
    clear_credentials: bool = False


def require_staff(request) -> None:
    if not request.user.is_staff:
        raise HttpError(403, "Staff access required")


def provider_payload(provider: ProviderConfig) -> dict:
    return {
        "provider_key": provider.provider_key,
        "display_name": provider.display_name,
        "enabled": provider.enabled,
        "priority": provider.priority,
        "media_types": provider.media_types,
        "capabilities": provider.capabilities,
        "settings": provider.settings,
        "credentials_configured": provider.credentials_configured,
        "last_health_status": provider.last_health_status,
        "last_health_message": provider.last_health_message,
        "last_health_checked_at": provider.last_health_checked_at,
    }


def get_provider(provider_key: str) -> ProviderConfig:
    try:
        return ProviderConfig.objects.get(provider_key=provider_key)
    except ProviderConfig.DoesNotExist as exc:
        raise HttpError(404, "Provider not found") from exc


@router.get("", response=list[ProviderOut], auth=django_auth)
def list_providers(request):
    return [provider_payload(provider) for provider in ProviderConfig.objects.all()]


@router.patch("/{provider_key}", response=ProviderOut, auth=django_auth)
def update_provider(request, provider_key: str, payload: ProviderPatchIn):
    require_staff(request)
    provider = get_provider(provider_key)

    if payload.enabled is not None:
        provider.enabled = payload.enabled
    if payload.priority is not None:
        provider.priority = max(payload.priority, 0)
    if payload.settings is not None:
        provider.settings = payload.settings
    if payload.clear_credentials:
        provider.set_credentials({})
    elif payload.credentials is not None:
        provider.set_credentials(payload.credentials)

    provider.save()
    return provider_payload(provider)


@router.post("/{provider_key}/healthcheck", response=ProviderOut, auth=django_auth)
def healthcheck_provider(request, provider_key: str):
    require_staff(request)
    provider = get_provider(provider_key)
    if not provider.enabled:
        provider.mark_health(ProviderConfig.HealthStatus.DISABLED, "Provider is disabled")
    else:
        missing_credentials = missing_required_credentials(provider)
        if missing_credentials:
            provider.mark_health(ProviderConfig.HealthStatus.UNHEALTHY, missing_credentials)
        else:
            provider.mark_health(ProviderConfig.HealthStatus.HEALTHY, "Provider is ready")
    provider.save(update_fields=["last_health_status", "last_health_message", "last_health_checked_at"])
    return provider_payload(provider)
