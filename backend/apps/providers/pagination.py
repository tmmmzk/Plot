from __future__ import annotations

from apps.providers.models import ProviderConfig


def search_page_info(provider, page, size, *, total=None, total_pages=None, media_type=None):
    def number(value):
        try:
            return max(0, int(value)) if value is not None else None
        except (ValueError, TypeError):
            return None
    total = number(total)
    total_pages = number(total_pages)
    if total_pages is None and total is not None:
        total_pages = (total + size - 1) // size
    return {"provider_key": provider.provider_key, "provider_name": provider.display_name,
            "media_type": media_type, "page": page, "page_size": size,
            "total_results": total, "total_pages": total_pages}


def max_results(provider: ProviderConfig) -> int:
    value = provider.settings.get("max_results", 20)
    try:
        return max(1, min(int(value), 20))
    except (TypeError, ValueError):
        return 20
