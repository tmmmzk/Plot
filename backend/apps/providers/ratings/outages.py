"""A site that stops answering is left alone for a while, so a screen does not keep knocking on it."""

from collections.abc import Callable
from typing import TypeVar

import httpx

from apps.providers.cache import cache_get, cache_key, cache_set
from apps.providers.types import ProviderUnavailableError

OUTAGE_SECONDS = 300
T = TypeVar("T")


class RatingSourceDown(ProviderUnavailableError):
    """The site did not answer lately, so it is not asked."""


def _key(name: str) -> str:
    return cache_key("rating-outage", "v1", name)


def _down(exc: Exception) -> bool:
    if isinstance(exc, httpx.HTTPStatusError):
        return exc.response.status_code == 429 or exc.response.status_code >= 500
    return isinstance(exc, (httpx.TransportError, ProviderUnavailableError))


def guarded(name: str, call: Callable[[], T]) -> T:
    """The call's answer; a timeout, refusal or server error leaves the site alone for five minutes."""
    if cache_get(_key(name)):
        raise RatingSourceDown("평점 사이트가 응답하지 않습니다. 잠시 뒤 다시 시도해 주세요")
    try:
        return call()
    except Exception as exc:
        if _down(exc):
            cache_set(_key(name), True, OUTAGE_SECONDS)
        raise
