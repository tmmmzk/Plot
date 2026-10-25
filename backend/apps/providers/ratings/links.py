"""Which ID a rating source knows a work by."""

from apps.providers.ratings.types import RatingSource
from apps.providers.search import fetch_provider_detail


def _mal_id_at_anilist(provider_id: str, media_type: str) -> str | None:
    # AniList keeps each work's MAL ID itself; its details are read as the work's screen reads them, so a screen
    # that already showed the work costs AniList nothing more.
    mal_id = fetch_provider_detail("anilist", provider_id, media_type).get("idMal")
    return str(mal_id) if type(mal_id) is int and mal_id > 0 else None


# How a provider's work is linked to a source it is not, by (provider, source).
LINKS = {("anilist", "myanimelist"): _mal_id_at_anilist}


def can_link(source: RatingSource, provider_key: str, media_type: str) -> bool:
    """Whether a provider's works of this kind can be linked to the source, which a screen knows without asking."""
    if media_type not in source.media_types:
        return False
    return provider_key == source.provider_key or (provider_key, source.provider_key) in LINKS


def source_id(source: RatingSource, provider_key: str, provider_id: str, media_type: str) -> str | None:
    """The source's ID of the work, or None when the work cannot be linked to it."""
    if not provider_id or not can_link(source, provider_key, media_type):
        return None
    if provider_key == source.provider_key:
        return provider_id
    return LINKS[provider_key, source.provider_key](provider_id, media_type)
