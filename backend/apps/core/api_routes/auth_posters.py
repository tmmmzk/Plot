"""The posters behind the sign-in screen, which an admin picks from TMDB."""

import logging

import httpx
from django.db import transaction
from ninja.security import django_auth

from apps.media.image_sources import auth_poster_revision
from apps.media.image_storage import prune_auth_poster_cache
from apps.providers.parsing import normalize_search_query
from apps.providers.search import popular_tmdb_cached, search_provider_cached
from apps.providers.types import ProviderSearchError

from ..admin_common import (
    MAX_AUTH_POSTER_QUERY_LENGTH,
    MAX_AUTH_POSTERS,
    auth_poster_payload,
    auth_poster_search_payload,
    enforce_auth_poster_search_rate_limit,
    get_tmdb_provider,
    require_admin,
    validate_auth_poster_selection,
    warm_auth_poster_cache,
)
from ..api_errors import ApiError
from ..api_schemas import AuthPosterOut, AuthPostersUpdateIn
from ..csrf import require_csrf
from ..models import AuthPoster
from .router import admin_router as router

logger = logging.getLogger(__name__)


@router.get("/auth-posters", response=list[AuthPosterOut], auth=django_auth)
def list_auth_posters(request):
    require_admin(request.user)
    return [auth_poster_payload(poster) for poster in AuthPoster.objects.all()]


@router.get("/auth-posters/search", response=list[AuthPosterOut], auth=django_auth)
def search_auth_posters(request, query: str, media_type: str | None = None):
    require_admin(request.user)
    normalized_query = normalize_search_query(query)
    if not normalized_query or len(normalized_query) > MAX_AUTH_POSTER_QUERY_LENGTH:
        raise ApiError(400, "search_query_length", max_length=MAX_AUTH_POSTER_QUERY_LENGTH)
    if media_type is not None and media_type not in {"movie", "tv"}:
        raise ApiError(400, "auth_poster_search_media_type_invalid")
    enforce_auth_poster_search_rate_limit(request.user.id)
    provider = get_tmdb_provider()
    try:
        results = search_provider_cached(
            provider,
            normalized_query,
            [media_type] if media_type else ["movie", "tv"],
            cache_namespace="auth-posters",
        )
    except ProviderSearchError as exc:
        raise ApiError(400, "invalid_request") from exc
    except httpx.TimeoutException as exc:
        logger.warning("TMDB authentication poster search timed out actor_id=%s", request.user.id)
        raise ApiError(504, "tmdb_timeout") from exc
    except httpx.HTTPError as exc:
        raise ApiError(502, "tmdb_search_failed") from exc

    return [payload for result in results.results if (payload := auth_poster_search_payload(result)) is not None]


@router.get("/auth-posters/ranking", response=list[AuthPosterOut], auth=django_auth)
def rank_auth_posters(request):
    require_admin(request.user)
    enforce_auth_poster_search_rate_limit(request.user.id)
    provider = get_tmdb_provider()
    try:
        results = popular_tmdb_cached(
            provider,
            ["movie", "tv"],
            limit=MAX_AUTH_POSTERS,
        )
    except ProviderSearchError as exc:
        raise ApiError(400, "invalid_request") from exc
    except httpx.TimeoutException as exc:
        logger.warning("TMDB authentication poster ranking timed out actor_id=%s", request.user.id)
        raise ApiError(504, "tmdb_timeout") from exc
    except httpx.HTTPError as exc:
        raise ApiError(502, "tmdb_ranking_failed") from exc
    return [payload for result in results if (payload := auth_poster_search_payload(result)) is not None]


@router.put("/auth-posters", response=list[AuthPosterOut], auth=django_auth)
def update_auth_posters(request, payload: AuthPostersUpdateIn):
    require_csrf(request)
    require_admin(request.user)
    posters = validate_auth_poster_selection(payload)
    warm_auth_poster_cache(posters)

    with transaction.atomic():
        AuthPoster.objects.all().delete()
        AuthPoster.objects.bulk_create(
            [
                AuthPoster(
                    tmdb_id=poster.tmdb_id,
                    media_type=poster.media_type,
                    title=poster.title,
                    year=poster.year,
                    poster_path=poster.poster_path,
                    revision=auth_poster_revision(poster.poster_path),
                    position=position,
                )
                for position, poster in enumerate(posters)
            ]
        )
        transaction.on_commit(lambda: prune_auth_poster_cache([poster.poster_path for poster in posters]))

    logger.info("Authentication posters updated actor_id=%s count=%s", request.user.id, len(posters))
    return [auth_poster_payload(poster) for poster in AuthPoster.objects.all()]
