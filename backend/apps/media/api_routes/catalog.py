import httpx
from ninja.errors import HttpError
from ninja.security import django_auth

import apps.media.image_storage as media_images
import apps.providers.characters as providers_characters
import apps.providers.search as providers_search
import apps.providers.structure as providers_structure
from apps.media.contract import catalog_contract
from apps.core.models import get_user_preferences
from apps.media.api_schemas import (
    CatalogDetailOut,
    CharacterDetailOut,
    DeleteResponseOut,
    MediaStructureOut,
    SearchResponseOut,
)
from apps.media.image_sources import ImageCacheError, public_image_payload, public_image_url
from apps.media.image_storage import remote_artwork_point_color
from apps.media.models import MediaItem
from apps.media.rate_limits import enforce_search_rate_limit
from apps.providers import cache as provider_cache
from apps.providers.cache import search_cache_namespace
from apps.providers.characters import CharacterDetailNotFound
from apps.providers.classification import classify
from apps.providers.models import ProviderConfig
from apps.providers.normalization import national_library_creators, normalize_metadata
from apps.providers.parsing import normalize_search_query
from apps.providers.types import (
    ProviderSearchError,
    SearchCacheError,
    SearchCacheRateLimitError,
)

from . import router

MAX_QUERY_LENGTH = 200


@router.get("/search", response=SearchResponseOut, auth=django_auth)
@catalog_contract
def search(request, query: str, media_type: str | None = None, page: int = 1):
    query = normalize_search_query(query)
    if not query or len(query) > MAX_QUERY_LENGTH:
        raise HttpError(400, f"Query must be between 1 and {MAX_QUERY_LENGTH} characters")
    if media_type is not None and media_type not in MediaItem.MediaType.values:
        raise HttpError(400, "Invalid media type")
    if page < 1 or page > 10000:
        raise HttpError(400, "페이지는 1~10000 범위여야 합니다.")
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
    return {
        "pagination": {"page": page, "total_pages": total_pages, "has_next": has_next and page < 10000},
        "results": [
            {
                **result.__dict__,
                **classify(result.provider_key, result.media_type, result.raw),
                # Old search cache entries still contain the unparsed responsibility statement.
                "subtitle": ", ".join(national_library_creators(
                    result.raw.get("AUTHOR") or result.raw.get("author") or result.subtitle
                )) if result.provider_key == "national-library-korea" else result.subtitle,
                "poster_url": public_image_url(result.poster_url),
                "metadata": public_image_payload(
                    normalize_metadata(result.provider_key, result.media_type, result.raw)
                ),
            }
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
        raise HttpError(429, "검색 캐시는 60초에 한 번만 삭제할 수 있습니다") from exc
    except SearchCacheError as exc:
        raise HttpError(503, "검색 캐시를 삭제하지 못했습니다") from exc
    except ImageCacheError as exc:
        raise HttpError(503, "이미지 캐시를 삭제하지 못했습니다") from exc
    return {"ok": True}


@router.get("/characters/detail", response=CharacterDetailOut, auth=django_auth)
@catalog_contract
def character_detail(
    request,
    provider_key: str,
    media_id: str,
    media_type: str,
    character_name: str,
    entity_type: str,
    entity_id: str,
    role: str = "",
    credit_id: str = "",
    episode_count: int | None = None,
):
    expected_type = {"anilist": "character", "tmdb": "person"}.get(provider_key)
    if entity_type != expected_type or len(entity_id) > 120 or not entity_id.isascii() or not entity_id.isdigit() or int(entity_id) < 1:
        raise HttpError(400, "Invalid entity reference")
    if media_type not in MediaItem.MediaType.values:
        raise HttpError(400, "Invalid media type")
    if not character_name.strip() or len(character_name) > 200:
        raise HttpError(400, "Invalid character name")
    if len(media_id) > 120 or any(len(value) > 120 for value in (entity_id, credit_id)):
        raise HttpError(400, "Invalid character identifier")
    try:
        detail = providers_characters.fetch_character_detail(
            provider_key,
            entity_id=entity_id,
            media_id=media_id,
            media_type=media_type,
            character_name=character_name.strip(),
            role=role[:40],
            credit_id=credit_id,
            episode_count=episode_count,
        )
    except CharacterDetailNotFound as exc:
        raise HttpError(404, "캐릭터 상세 정보를 찾지 못했습니다") from exc
    except (ProviderSearchError, httpx.HTTPError, ValueError, TypeError) as exc:
        raise HttpError(502, "캐릭터 상세 정보를 불러오지 못했습니다") from exc
    return public_image_payload(detail)


@router.get("/catalog/detail", response=CatalogDetailOut, auth=django_auth)
@catalog_contract
def catalog_detail(request, provider_key: str, provider_id: str, media_type: str, poster_url: str = ""):
    if media_type not in MediaItem.MediaType.values:
        raise HttpError(400, "Invalid media type")
    provider = ProviderConfig.objects.filter(provider_key=provider_key, enabled=True).first()
    if not provider or media_type not in provider.media_types:
        raise HttpError(404, "Provider item not found")
    try:
        raw = providers_search.fetch_provider_detail(provider_key, provider_id[:120], media_type)
    except (ProviderSearchError, httpx.HTTPError, ValueError, TypeError) as exc:
        raise HttpError(502, "작품 상세 정보를 불러오지 못했습니다") from exc
    return {
        "raw": raw,
        "metadata": public_image_payload(normalize_metadata(provider_key, media_type, raw)),
        "artwork_point_color": remote_artwork_point_color(poster_url) if poster_url else "",
    }


@router.get("/catalog/structure", response=MediaStructureOut, auth=django_auth)
def catalog_structure(request, provider_key: str, provider_id: str, media_type: str, group: str = ""):
    if media_type not in MediaItem.MediaType.values:
        raise HttpError(400, "Invalid media type")
    provider = ProviderConfig.objects.filter(provider_key=provider_key, enabled=True).first()
    if not provider or media_type not in provider.media_types:
        raise HttpError(404, "Provider item not found")
    try:
        structure = providers_structure.fetch_provider_structure(
            provider_key,
            provider_id[:120],
            media_type,
            group=group[:40],
        )
    except (ProviderSearchError, httpx.HTTPError, ValueError, TypeError) as exc:
        raise HttpError(502, "작품 구성 정보를 불러오지 못했습니다") from exc
    return public_image_payload(structure)
