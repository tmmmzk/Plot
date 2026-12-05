"""Stubs and base test cases shared by the provider tests."""

import httpx
from django.core.cache import cache
from django.test import TestCase, override_settings

from apps.providers.contributors import is_creative
from apps.providers.types import ProviderSearchResult

from .models import ProviderConfig


def creator_names(metadata):
    """Creative people in a response, as the creator filter reads them."""
    return [person["person"]["name"] for person in metadata["catalog"]["contributors"]["people"]["items"] if is_creative(person)]


def company_names(metadata, role):
    return [company["name"] for company in metadata["catalog"]["contributors"]["companies"]["items"] if role in company["roles"]]


class StubResponse:
    def __init__(self, payload):
        self.payload = payload

    def json(self):
        return self.payload

    def raise_for_status(self):
        return None


class StubClient:
    def __init__(self, *payloads):
        self.responses = [payload if isinstance(payload, BaseException) else StubResponse(payload) for payload in payloads]
        self.calls = []

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc, traceback):
        return False

    def get(self, url, **kwargs):
        self.calls.append(("GET", url, kwargs))
        response = self.responses.pop(0)
        if isinstance(response, BaseException):
            raise response
        return response

    def post(self, url, **kwargs):
        self.calls.append(("POST", url, kwargs))
        response = self.responses.pop(0)
        if isinstance(response, BaseException):
            raise response
        return response


LOCAL_CACHE = {"default": {"BACKEND": "django.core.cache.backends.locmem.LocMemCache"}}


def found(title, *, provider_key="cache-test", media_type="book"):
    return ProviderSearchResult(provider_key=provider_key, provider_name="Cache test", provider_id="1", media_type=media_type, title=title)


def status_error(status):
    request = httpx.Request("GET", "https://example.com")
    return httpx.HTTPStatusError("upstream error", request=request, response=httpx.Response(status, request=request))


class CacheTestCase(TestCase):
    def setUp(self):
        cache.clear()
        self.provider = ProviderConfig.objects.create(
            provider_key="cache-test",
            display_name="Cache test",
            media_types=["book"],
            capabilities=["search"],
        )


@override_settings(CACHES=LOCAL_CACHE)
class AdapterTestCase(TestCase):
    def setUp(self):
        cache.clear()

    def provider(self, key: str, media_types: list[str], credentials: dict | None = None):
        provider, _ = ProviderConfig.objects.update_or_create(
            provider_key=key,
            defaults={
                "display_name": key,
                "enabled": True,
                "media_types": media_types,
                "capabilities": ["search", "details"],
            },
        )
        if credentials is not None:
            provider.set_credentials(credentials)
            provider.save()
        return provider
