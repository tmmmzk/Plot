import json
from datetime import datetime
from typing import Any

import httpx
from ninja import Router, Schema
from ninja.errors import HttpError
from ninja.security import django_auth

from apps.providers.credentials import missing_required_credentials
from apps.providers.search import search_provider
from apps.providers.types import ProviderSearchError

from .models import ProviderConfig
from .registry import BUILTIN_PROVIDERS
from .search_sources import DEFAULT_SEARCH_SOURCES, SEARCH_SOURCES

router = Router(tags=["providers"])
MAX_PROVIDER_CONFIG_BYTES = 32_000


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


class SearchSourceOut(Schema):
    provider_key: str
    display_name: str
    available: bool


class SearchCategorySourcesOut(Schema):
    media_type: str
    default_sources: list[str]
    sources: list[SearchSourceOut]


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


def validate_config(value: dict[str, Any], label: str) -> dict[str, Any]:
    try:
        size = len(json.dumps(value, ensure_ascii=False).encode("utf-8"))
    except (TypeError, ValueError) as exc:
        raise HttpError(400, f"Invalid {label}") from exc
    if size > MAX_PROVIDER_CONFIG_BYTES:
        raise HttpError(400, f"{label.capitalize()} is too large")
    return value


@router.get("", response=list[ProviderOut], auth=django_auth)
def list_providers(request):
    require_staff(request)
    return [provider_payload(provider) for provider in ProviderConfig.objects.all()]


@router.get("/search-sources", response=list[SearchCategorySourcesOut], auth=django_auth)
def search_source_options(request):
    providers = {provider.provider_key: provider for provider in ProviderConfig.objects.all()}
    names = {definition.key: definition.display_name for definition in BUILTIN_PROVIDERS}
    available = {
        key: provider.enabled and "search" in provider.capabilities and not missing_required_credentials(provider)
        for key, provider in providers.items()
    }
    return [
        {
            "media_type": category,
            "default_sources": DEFAULT_SEARCH_SOURCES[category],
            "sources": [
                {
                    "provider_key": key,
                    "display_name": names[key],
                    "available": bool(available.get(key)) and any(
                        native_type in providers[key].media_types for native_type in native_types
                    ),
                }
                for key, native_types in sources.items()
            ],
        }
        for category, sources in SEARCH_SOURCES.items()
    ]


@router.patch("/{provider_key}", response=ProviderOut, auth=django_auth)
def update_provider(request, provider_key: str, payload: ProviderPatchIn):
    require_staff(request)
    provider = get_provider(provider_key)
    configuration_changed = False

    if payload.enabled is not None:
        configuration_changed = configuration_changed or provider.enabled != payload.enabled
        provider.enabled = payload.enabled
    if payload.priority is not None:
        priority = min(max(payload.priority, 0), 10_000)
        provider.priority = priority
    if payload.settings is not None:
        settings = validate_config(payload.settings, "settings")
        configuration_changed = configuration_changed or provider.settings != settings
        provider.settings = settings
    if payload.clear_credentials:
        configuration_changed = configuration_changed or provider.credentials_configured
        provider.set_credentials({})
    elif payload.credentials is not None:
        credentials = validate_config(payload.credentials, "credentials")
        updates = {key: value for key, value in credentials.items() if value not in (None, "")}
        if updates:
            provider.set_credentials({**provider.get_credentials(), **updates})
            configuration_changed = True

    if not provider.enabled:
        provider.mark_health(ProviderConfig.HealthStatus.DISABLED, "Provider is disabled")
    elif configuration_changed:
        provider.last_health_status = ProviderConfig.HealthStatus.UNKNOWN
        provider.last_health_message = ""
        provider.last_health_checked_at = None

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
            try:
                media_type = next(iter(provider.media_types), "")
                if not media_type:
                    raise ProviderSearchError("Provider has no media types")
                search_provider(provider, "test", [media_type])
                provider.mark_health(ProviderConfig.HealthStatus.HEALTHY, "Connection verified")
            except (ProviderSearchError, httpx.HTTPError, ValueError, TypeError) as exc:
                provider.mark_health(ProviderConfig.HealthStatus.UNHEALTHY, f"Connection failed: {exc.__class__.__name__}")
    provider.save(update_fields=["last_health_status", "last_health_message", "last_health_checked_at"])
    return provider_payload(provider)
