from __future__ import annotations

import time
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from contextvars import ContextVar

import httpx

from apps.providers.models import ProviderConfig

# Some providers turn away the HTTP library's own name.
USER_AGENT = "Plot/1.0"

# When the work that makes these provider requests must be done by, on the time.monotonic() clock. A search sets
# it so that no request outlives the answer it was made for.
_deadline: ContextVar[float | None] = ContextVar("provider_deadline", default=None)


class DeadlineExceeded(httpx.TimeoutException):
    """The work this request was made for has no time left, so the request is not sent."""


@contextmanager
def deadline(at: float) -> Iterator[None]:
    """Provider clients made inside give each request no more time than is left until `at`."""
    token = _deadline.set(at)
    try:
        yield
    finally:
        _deadline.reset(token)


def _cap_to(at: float) -> Callable[[httpx.Request], None]:
    # Runs before every request the client sends, retries and redirects included.
    def cap(request: httpx.Request) -> None:
        remaining = at - time.monotonic()
        if remaining <= 0:
            raise DeadlineExceeded("No time is left for this request", request=request)
        timeouts = request.extensions.get("timeout") or {}
        request.extensions["timeout"] = {
            key: remaining if value is None else min(value, remaining) for key, value in timeouts.items()
        }
    return cap


def client(provider: ProviderConfig) -> httpx.Client:
    try:
        timeout = float(provider.settings.get("timeout_seconds", 8))
    except (TypeError, ValueError):
        timeout = 8
    timeout = max(2, min(timeout, 30))
    at = _deadline.get()
    return httpx.Client(
        timeout=timeout,
        follow_redirects=False,
        headers={"User-Agent": USER_AGENT},
        event_hooks={"request": [_cap_to(at)]} if at is not None else {},
    )
