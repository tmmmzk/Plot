"""A work's scores at rating sources, read when a screen opens them.

Scores and rankings keep moving, so they are not stored with the work's details: a screen asks each source
when it needs it and the answer is kept for a day, so each work costs a source at most one request a day.
"""

import time

import httpx

from apps.providers import http_client
from apps.providers.cache import cache_get, cache_key, cache_set
from apps.providers.credentials import missing_required_credentials
from apps.providers.models import ProviderConfig
from apps.providers.ratings.links import can_link, source_id
from apps.providers.ratings.outages import guarded
from apps.providers.ratings.sources import RATING_SOURCES
from apps.providers.ratings.types import RatingOut, RatingSource, RatingSourceKey

RATING_CACHE_SECONDS = 86_400
# A score is extra on a screen, so a slow source is not waited on for long.
RATING_TIMEOUT_SECONDS = 4
# Kept in place of a rating for a work the source does not know.
NO_RATING = "none"


def _askable(provider_key: str, media_type: str) -> list[tuple[RatingSource, ProviderConfig]]:
    """The sources a work can be asked about now, with their providers, in the order a screen shows them.

    The one place that decides it, so the sources a screen is told of are the ones a request may ask.
    """
    candidates = [source for source in RATING_SOURCES if can_link(source, provider_key, media_type)]
    if not candidates:
        return []
    providers = {
        provider.provider_key: provider
        for provider in ProviderConfig.objects.filter(
            provider_key__in={provider_key} | {source.provider_key for source in candidates}, enabled=True,
        )
        if media_type in provider.media_types
    }
    # A work whose own provider is switched off is not read at all, as the catalog endpoints refuse it.
    if provider_key not in providers:
        return []
    return [
        (source, provider) for source in candidates
        if (provider := providers.get(source.provider_key)) and not missing_required_credentials(provider)
    ]


def rating_sources(provider_key: str, media_type: str) -> list[RatingSourceKey]:
    """The sources a screen may ask about a work; a switched-off or keyless one is left out."""
    return [source.key for source, _ in _askable(provider_key, media_type)]


def source_rating(source_key: str, provider_key: str, provider_id: str, media_type: str) -> dict | None:
    """What the source tells of the work, or None when it tells nothing."""
    source, provider = next(
        ((source, provider) for source, provider in _askable(provider_key, media_type) if source.key == source_key),
        (None, None),
    )
    if source is None:
        return None
    linked_id = source_id(source, provider_key, provider_id, media_type)
    if not linked_id:
        return None
    key = cache_key("rating", "v2", source.key, provider.updated_at.isoformat(), linked_id, media_type)
    cached = cache_get(key)
    if cached == NO_RATING:
        return None
    if isinstance(cached, dict):
        return cached
    try:
        with http_client.deadline(time.monotonic() + RATING_TIMEOUT_SECONDS):
            raw = guarded(source.key, lambda: source.fetch(provider, linked_id, media_type))
    except httpx.HTTPStatusError as exc:
        # Sources answer a work they do not know with a 404; AniList sometimes with no work at all.
        if exc.response.status_code != 404:
            raise
        raw = {}
    sites = source.read(raw) if raw else []
    rating = RatingOut.model_validate({"source": source.key, "sites": sites}).model_dump() if sites else None
    # A work the source does not know is kept for the day too, so asking again costs it nothing either.
    cache_set(key, NO_RATING if rating is None else rating, RATING_CACHE_SECONDS)
    return rating
