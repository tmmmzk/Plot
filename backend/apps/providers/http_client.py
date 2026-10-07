from __future__ import annotations

import httpx

from apps.providers.models import ProviderConfig

# Some providers turn away the HTTP library's own name.
USER_AGENT = "Plot/1.0"


def client(provider: ProviderConfig) -> httpx.Client:
    try:
        timeout = float(provider.settings.get("timeout_seconds", 8))
    except (TypeError, ValueError):
        timeout = 8
    timeout = max(2, min(timeout, 30))
    return httpx.Client(timeout=timeout, follow_redirects=False, headers={"User-Agent": USER_AGENT})
