"""Which ID a rating source knows a work by."""

from apps.providers.adapters.arm import fetch_arm_ids
from apps.providers.cache import cache_get, cache_key, cache_set
from apps.providers.ratings.outages import guarded
from apps.providers.ratings.types import RatingSource

# Links hardly ever change, so ARM is asked about a work once a month.
LINK_CACHE_SECONDS = 30 * 86_400
# ARM's names for the providers whose anime it links; it links no other kind.
ARM_SITES = {"anilist": "anilist", "myanimelist": "myanimelist"}
ARM_MEDIA_TYPES = {"anime"}


def can_link(source: RatingSource, provider_key: str, media_type: str) -> bool:
    """Whether a provider's works of this kind can be linked to the source, which a screen knows without asking."""
    if media_type not in source.media_types:
        return False
    if provider_key == source.provider_key:
        return True
    return media_type in ARM_MEDIA_TYPES and provider_key in ARM_SITES and source.provider_key in ARM_SITES


def arm_ids(provider_key: str, provider_id: str) -> dict:
    """The work's IDs at other sites as ARM tells them; a work it does not know is kept for the month too."""
    key = cache_key("rating-links", "v1", "arm", provider_key, provider_id)
    cached = cache_get(key)
    if isinstance(cached, dict):
        return cached
    ids = guarded("arm", lambda: fetch_arm_ids(ARM_SITES[provider_key], provider_id))
    cache_set(key, ids, LINK_CACHE_SECONDS)
    return ids


def source_id(source: RatingSource, provider_key: str, provider_id: str, media_type: str) -> str | None:
    """The source's ID of the work, or None when the work cannot be linked to it."""
    if not provider_id or not can_link(source, provider_key, media_type):
        return None
    if provider_key == source.provider_key:
        return provider_id
    linked = arm_ids(provider_key, provider_id).get(ARM_SITES[source.provider_key])
    return str(linked) if linked is not None else None
