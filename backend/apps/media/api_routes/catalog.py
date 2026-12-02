import httpx
from pydantic import ValidationError
from ninja.security import django_auth

import apps.media.image_storage as media_images
import apps.providers.characters as providers_characters
import apps.providers.ratings as provider_ratings
import apps.providers.search as providers_search
import apps.providers.structure as providers_structure
from apps.core.api_errors import ApiError
from apps.media.contract import catalog_auth
from apps.media.credit_pages import CreditCollection, CreditPageError, credit_page, credit_preview
from apps.media.serializers import catalog_backdrop_url, catalog_facts, catalog_preview, catalog_result_payload
from apps.providers.classification import classification_out
from apps.core.models import get_user_preferences
from apps.media.api_schemas import (
    CatalogDetailOut,
    CharacterDetailOut,
    DeleteResponseOut,
    MediaStructureOut,
    PersonDetailOut,
    SearchResponseOut,
)
from apps.media.image_sources import ImageCacheError, public_image_payload
from apps.media.library_lookup import library_entry_ref, provider_records
from apps.media.image_storage import public_structure_payload, remote_artwork_point_color
from apps.media.models import MediaItem
from apps.media.publication import ingest_publication
from apps.media.release_providers.detail import next_episode_definition, next_release_from_definition
from apps.media.rate_limits import enforce_search_rate_limit
from apps.providers import cache as provider_cache
from apps.providers.cache import search_cache_namespace
from apps.providers.characters import CharacterDetailNotFound
from apps.providers.credit_types import CatalogCreditsOut, CharacterCreditPageOut, PerformerCreditPageOut
from apps.providers.credits import CreditsParseError, provider_credits
from apps.providers.identity import MAX_PROVIDER_ID_LENGTH
from apps.providers.models import ProviderConfig
from apps.providers.normalization import normalize_metadata
from apps.providers.parsing import normalize_search_query
from apps.providers.publication import MISSING, PUBLICATION_TYPES, publication_year_patch
from apps.providers.ratings.types import RatingOut
from apps.providers.titles import original_title
from apps.providers.types import (
    ProviderSearchError,
    ProviderUnavailableError,
    SearchCacheError,
    SearchCacheRateLimitError,
)

from . import router

MAX_QUERY_LENGTH = 200


@router.get("/search", response=SearchResponseOut, auth=catalog_auth, exclude_unset=True)
def search(request, query: str, media_type: str | None = None, page: int = 1):
    query = normalize_search_query(query)
    if not query or len(query) > MAX_QUERY_LENGTH:
        raise ApiError(400, "search_query_length", max_length=MAX_QUERY_LENGTH)
    if media_type is not None and media_type not in MediaItem.MediaType.values:
        raise ApiError(400, "invalid_request")
    if page < 1 or page > 10000:
        raise ApiError(400, "invalid_request")
    enforce_search_rate_limit(request.user.id)
    sources = get_user_preferences(request.user).search_sources
    namespace = search_cache_namespace(request.user.id)
    results, problems, has_next = providers_search.search_enabled_providers(
        query,
        media_type,
        cache_namespace=namespace,
        search_sources=sources,
        page=page,
    )
    pagination = results.pagination
    total_pages = None
    if pagination and not problems and all(info.get("total_pages") is not None for info in pagination):
        total_pages = min(10000, max(info["total_pages"] for info in pagination))
    owned = provider_records(
        request.user, ((result.provider_key, result.provider_id, result.media_type) for result in results.results)
    )
    return {
        "pagination": {"page": page, "total_pages": total_pages, "has_next": has_next and page < 10000},
        "results": [
            {**catalog_result_payload(result), "library_entry": library_entry_ref(
                owned.get((result.provider_key, result.provider_id, result.media_type))
            )}
            for result in results.results
        ],
        "problems": [problem.__dict__ for problem in problems],
    }


@router.delete("/search/cache", response=DeleteResponseOut, auth=django_auth)
def clear_search_cache(request):
    try:
        provider_cache.invalidate_search_cache(request.user.id)
        if request.user.is_staff:
            media_images.clear_proxy_image_cache()
    except SearchCacheRateLimitError as exc:
        raise ApiError(429, "search_cache_clear_limited") from exc
    except SearchCacheError as exc:
        raise ApiError(503, "search_cache_clear_failed") from exc
    except ImageCacheError as exc:
        raise ApiError(503, "image_cache_clear_failed") from exc
    return {"ok": True}


@router.get("/characters/detail", response=CharacterDetailOut | PersonDetailOut, auth=catalog_auth)
def character_detail(request, provider_key: str, entity_type: str, entity_id: str):
    expected_type = {"anilist": "character", "tmdb": "person"}.get(provider_key)
    if entity_type != expected_type or len(entity_id) > 120 or not entity_id.isascii() or not entity_id.isdigit() or int(entity_id) < 1:
        raise ApiError(400, "invalid_request")
    try:
        detail = providers_characters.fetch_character_detail(provider_key, entity_id=entity_id)
    except CharacterDetailNotFound as exc:
        raise ApiError(404, "character_not_found") from exc
    except (ProviderSearchError, httpx.HTTPError, ValueError, TypeError) as exc:
        raise ApiError(502, "character_load_failed") from exc
    return public_image_payload(detail)


def _catalog_provider_id(provider_key: str, provider_id: str, media_type: str) -> str:
    """Check a preview's work the way adding it does, so a previewed ID is the one it is saved under."""
    if media_type not in MediaItem.MediaType.values:
        raise ApiError(400, "invalid_request")
    provider = ProviderConfig.objects.filter(provider_key=provider_key, enabled=True).first()
    if not provider or media_type not in provider.media_types:
        raise ApiError(404, "provider_item_unavailable")
    provider_id = provider_id.strip()
    if not provider_id or len(provider_id) > MAX_PROVIDER_ID_LENGTH:
        raise ApiError(400, "invalid_request")
    return provider_id


@router.get("/catalog/detail", response=CatalogDetailOut, auth=catalog_auth, exclude_unset=True)
def catalog_detail(request, provider_key: str, provider_id: str, media_type: str, poster_url: str = ""):
    provider_id = _catalog_provider_id(provider_key, provider_id, media_type)
    try:
        raw = providers_search.fetch_provider_detail(provider_key, provider_id, media_type)
    except (ProviderSearchError, httpx.HTTPError, ValueError, TypeError) as exc:
        raise ApiError(502, "work_detail_load_failed") from exc
    saved = None
    if media_type in PUBLICATION_TYPES:
        saved = MediaItem.objects.filter(
            primary_provider=provider_key,
            primary_provider_id=provider_id,
            media_type=media_type,
        ).only("metadata", "release_year").first()
    metadata = normalize_metadata(provider_key, media_type, raw, include_publication=saved is None)
    year = MISSING
    if saved is not None:
        # Ingestion validates the merged value; do not parse a discarded preview first.
        year, updated = ingest_publication(
            saved.metadata or {}, provider_key, media_type, raw, provider_id,
            release_year=saved.release_year,
        )
        metadata["catalog"]["publication"] = updated["catalog"]["publication"]
    elif media_type in PUBLICATION_TYPES:
        publication = metadata["catalog"].get("publication")
        year = publication_year_patch(publication, publication)
    next_episode = next_episode_definition(provider_key, media_type, raw)
    return {
        **({"release_year": year} if year is not MISSING else {}),
        "source": {"rating_sources": provider_ratings.rating_sources(provider_key, media_type)},
        "original_title": original_title(provider_key, media_type, raw),
        "classification": classification_out(metadata),
        **catalog_facts(provider_key, metadata["catalog"], media_type),
        "preview": catalog_preview(metadata["catalog"]),
        "images": {
            "backdrop": {"url": catalog_backdrop_url(metadata["catalog"])},
            "point_color": remote_artwork_point_color(poster_url) if poster_url else "",
        },
        "next_release": next_release_from_definition(next_episode) if next_episode else None,
    }



def catalog_credit_page(provider_key: str, provider_id: str, media_type: str, collection: CreditCollection, cursor: str, query: str, group: str) -> dict:
    provider_id = _catalog_provider_id(provider_key, provider_id, media_type)
    group = group[:40]
    try:
        if group:
            # The season's own cast, the one its preview showed.
            stored = providers_structure.fetch_group_credits(provider_key, provider_id, media_type, group)
        else:
            # The same details the catalog screen showed, read the same way.
            raw = providers_search.fetch_provider_detail(provider_key, provider_id, media_type)
            stored = provider_credits(provider_key, media_type, raw)
    except (ProviderSearchError, httpx.HTTPError, CreditsParseError, ValidationError, ValueError, TypeError) as exc:
        raise ApiError(502, "credits_load_failed") from exc
    try:
        return credit_page(provider_key, provider_id, media_type, stored, collection, cursor=cursor, query=query, group=group)
    except CreditPageError as exc:
        raise ApiError(400, "credits_page_unavailable") from exc


@router.get("/catalog/credits/group", response=CatalogCreditsOut, auth=catalog_auth)
def catalog_group_credits(request, provider_key: str, provider_id: str, media_type: str, group: str):
    """A group's own cast preview: a TMDB season's. A group without one of its own has none."""
    provider_id = _catalog_provider_id(provider_key, provider_id, media_type)
    try:
        stored = providers_structure.fetch_group_credits(provider_key, provider_id, media_type, group[:40])
    except (ProviderSearchError, httpx.HTTPError, CreditsParseError, ValidationError, ValueError, TypeError) as exc:
        raise ApiError(502, "cast_load_failed") from exc
    return credit_preview(provider_key, media_type, stored)


@router.get("/catalog/credits/characters", response=CharacterCreditPageOut, auth=catalog_auth)
def catalog_characters(request, provider_key: str, provider_id: str, media_type: str, cursor: str = "", query: str = "", group: str = ""):
    return catalog_credit_page(provider_key, provider_id, media_type, "characters", cursor, query, group)


@router.get("/catalog/credits/performers", response=PerformerCreditPageOut, auth=catalog_auth)
def catalog_performers(request, provider_key: str, provider_id: str, media_type: str, cursor: str = "", query: str = "", group: str = ""):
    return catalog_credit_page(provider_key, provider_id, media_type, "performers", cursor, query, group)

@router.get("/catalog/rating", response=RatingOut, auth=catalog_auth)
def catalog_rating(request, source: str, provider_key: str, provider_id: str, media_type: str):
    """What one rating source tells of a work, for a library work and a catalog one alike."""
    provider_id = _catalog_provider_id(provider_key, provider_id, media_type)
    try:
        rating = provider_ratings.source_rating(source, provider_key, provider_id, media_type)
    except ProviderUnavailableError as exc:
        raise ApiError(502, "anilist_outage") from exc
    except (ProviderSearchError, httpx.HTTPError, ValidationError, ValueError, TypeError) as exc:
        raise ApiError(502, "rating_load_failed") from exc
    if rating is None:
        raise ApiError(404, "rating_not_found")
    return rating


@router.get("/catalog/structure", response=MediaStructureOut, auth=catalog_auth)
def catalog_structure(request, provider_key: str, provider_id: str, media_type: str, group: str = ""):
    provider_id = _catalog_provider_id(provider_key, provider_id, media_type)
    try:
        structure = providers_structure.fetch_provider_structure(
            provider_key,
            provider_id,
            media_type,
            group=group[:40],
        )
    except (ProviderSearchError, httpx.HTTPError, ValueError, TypeError) as exc:
        raise ApiError(502, "work_structure_load_failed") from exc
    return public_structure_payload(structure)
