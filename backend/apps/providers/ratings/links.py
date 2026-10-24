"""Which ID a rating source knows a work by."""

from apps.providers.ratings.types import RatingSource


def can_link(source: RatingSource, provider_key: str, media_type: str) -> bool:
    """Whether a provider's works of this kind can be linked to the source, which a screen knows without asking."""
    # A source reads the works of its own provider; other providers' works are not linked yet.
    return media_type in source.media_types and provider_key == source.provider_key


def source_id(source: RatingSource, provider_key: str, provider_id: str, media_type: str) -> str | None:
    """The source's ID of the work, or None when the work cannot be linked to it."""
    return provider_id if provider_id and can_link(source, provider_key, media_type) else None
