"""What a stored provider ID can be used for.

Book searches fall back to the page URL, the control number or the title when a result has no ISBN. The
Kakao and National Library detail lookups only accept a single ISBN, so a work saved with one of those
IDs keeps the facts it was added with and is never fetched again.
"""

from .classification import single_isbn
from .registry import provider_definition

# Matches MediaItem.primary_provider_id, so a search result's ID is the one the work is saved under.
MAX_PROVIDER_ID_LENGTH = 120
ISBN_DETAIL_PROVIDERS = frozenset({"kakao-books", "national-library-korea"})


def supports_details(provider_key: str, provider_id: str) -> bool:
    definition = provider_definition(provider_key)
    if definition is None or "details" not in definition.capabilities or not provider_id:
        return False
    if provider_key in ISBN_DETAIL_PROVIDERS:
        return single_isbn(provider_id) is not None
    return True
