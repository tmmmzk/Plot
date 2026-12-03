"""What the admin routes share: who may act on which account, the checks on what is sent and the answers they build."""

import hashlib
from concurrent.futures import ThreadPoolExecutor
from typing import Any

from django.contrib.auth import get_user_model
from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError

from apps.media.image_sources import (
    ImageCacheError,
    ImageFetchError,
    ImageSourceError,
    auth_poster_image_url,
    auth_poster_source_url,
    public_image_url,
)
from apps.media.image_storage import cache_auth_poster, prune_auth_poster_cache
from apps.media.rate_limits import seconds_over_minute_limit
from apps.providers.credentials import missing_required_credentials
from apps.providers.models import ProviderConfig

from .account_validation import password_error, username_error
from .api_errors import ApiError
from .api_schemas import AuthPosterSelectionIn, AuthPostersUpdateIn
from .login_service import clear_failed_logins, login_is_limited, record_failed_login
from .models import AuthPoster

User = get_user_model()
MAX_AUTH_POSTERS = 30
MAX_AUTH_POSTER_QUERY_LENGTH = 200
AUTH_POSTER_CACHE_WORKERS = 12
AUTH_POSTER_SEARCHES_PER_MINUTE = 30


def managed_user_role(user) -> str:
    if user.is_superuser:
        return "owner"
    if user.is_staff:
        return "admin"
    return "user"


def managed_user_payload(user) -> dict:
    preferences = getattr(user, "plot_preferences", None)
    return {
        "id": user.id,
        "username": user.username,
        "email": user.email,
        "avatar_data_url": preferences.avatar_data_url if preferences is not None else "",
        "role": managed_user_role(user),
        "is_active": user.is_active,
        "last_login": user.last_login,
    }


def require_admin(user) -> None:
    if not user.is_active or not user.is_staff:
        raise ApiError(403, "admin_required")


def admin_reauthentication_key(request, user_id: int) -> str:
    address = str(request.META.get("REMOTE_ADDR") or "unknown")
    digest = hashlib.sha256(f"{address}:{user_id}".encode("utf-8")).hexdigest()
    return f"admin-reauth:{digest}"


def require_admin_password(request, user, password: str) -> None:
    key = admin_reauthentication_key(request, user.id)
    if login_is_limited(key):
        raise ApiError(429, "too_many_attempts")
    if not user.check_password(password):
        record_failed_login(key)
        raise ApiError(400, "admin_password_incorrect", field="current_password")
    clear_failed_logins(key)


def locked_actor(request, current_password: str):
    actor = User.objects.select_for_update().get(pk=request.user.pk)
    require_admin(actor)
    require_admin_password(request, actor, current_password)
    return actor


def locked_target(actor, user_id: int):
    target = User.objects.select_for_update().filter(pk=user_id).first()
    if target is None:
        raise ApiError(404, "user_not_found")
    if target.pk == actor.pk:
        raise ApiError(400, "cannot_change_own_account")
    if target.is_superuser:
        raise ApiError(403, "owner_account_protected")
    if target.is_staff and not actor.is_superuser:
        raise ApiError(403, "admin_change_owner_only")
    return target


def validate_username(username: str) -> str:
    normalized = username.strip()
    if not normalized:
        raise ApiError(400, "username_required", field="username")
    try:
        User._meta.get_field("username").run_validators(normalized)
    except ValidationError as exc:
        raise username_error(exc, "username") from exc
    return normalized


def validate_new_password(password: str, user, field: str) -> None:
    try:
        validate_password(password, user=user)
    except ValidationError as exc:
        raise password_error(exc, field) from exc


def auth_poster_payload(poster: AuthPoster | AuthPosterSelectionIn) -> dict[str, Any]:
    return {
        "tmdb_id": poster.tmdb_id,
        "media_type": poster.media_type,
        "title": poster.title,
        "year": poster.year,
        "poster_path": poster.poster_path,
        "image_url": auth_poster_image_url(poster.poster_path),
    }


def auth_poster_search_payload(result) -> dict[str, Any] | None:
    if result.media_type not in {AuthPoster.MediaType.MOVIE, AuthPoster.MediaType.TV}:
        return None
    try:
        tmdb_id = int(result.provider_id)
        poster_path = str(result.raw.get("poster_path") or "").strip()
        source_url = auth_poster_source_url(poster_path)
    except (AttributeError, TypeError, ValueError, ImageSourceError):
        return None
    if tmdb_id <= 0:
        return None
    return {
        "tmdb_id": tmdb_id,
        "media_type": result.media_type,
        "title": result.title,
        "year": result.year,
        "poster_path": poster_path,
        "image_url": public_image_url(source_url),
    }


def get_tmdb_provider() -> ProviderConfig:
    provider = ProviderConfig.objects.filter(provider_key="tmdb", enabled=True).first()
    if provider is None:
        raise ApiError(409, "tmdb_provider_disabled")
    missing = missing_required_credentials(provider)
    if missing:
        raise ApiError(409, "tmdb_credentials_missing")
    return provider


def enforce_auth_poster_search_rate_limit(user_id: int) -> None:
    if seconds_over_minute_limit("auth-poster-search-rate:v2", user_id, AUTH_POSTER_SEARCHES_PER_MINUTE) is not None:
        raise ApiError(429, "too_many_poster_searches")


def validate_auth_poster_selection(payload: AuthPostersUpdateIn) -> list[AuthPosterSelectionIn]:
    if len(payload.posters) > MAX_AUTH_POSTERS:
        raise ApiError(400, "too_many_auth_posters", max_count=MAX_AUTH_POSTERS)

    validated: list[AuthPosterSelectionIn] = []
    seen: set[tuple[str, int]] = set()
    for poster in payload.posters:
        title = poster.title.strip()
        key = (poster.media_type, poster.tmdb_id)
        if poster.media_type not in {AuthPoster.MediaType.MOVIE, AuthPoster.MediaType.TV}:
            raise ApiError(400, "auth_poster_media_type_invalid")
        if poster.tmdb_id <= 0 or key in seen:
            raise ApiError(400, "auth_poster_work_invalid")
        if not title or len(title) > 255:
            raise ApiError(400, "auth_poster_title_invalid")
        if poster.year is not None and not 1 <= poster.year <= 9999:
            raise ApiError(400, "auth_poster_year_invalid")
        try:
            auth_poster_source_url(poster.poster_path)
        except ImageSourceError as exc:
            raise ApiError(400, "auth_poster_path_invalid") from exc
        seen.add(key)
        validated.append(
            AuthPosterSelectionIn(
                tmdb_id=poster.tmdb_id,
                media_type=poster.media_type,
                title=title,
                year=poster.year,
                poster_path=poster.poster_path.strip(),
            )
        )
    return validated


def warm_auth_poster_cache(posters: list[AuthPosterSelectionIn]) -> None:
    if not posters:
        return
    try:
        with ThreadPoolExecutor(max_workers=min(AUTH_POSTER_CACHE_WORKERS, len(posters))) as executor:
            list(executor.map(lambda poster: cache_auth_poster(poster.poster_path), posters))
    except (ImageFetchError, ImageCacheError, ImageSourceError, OSError) as exc:
        prune_auth_poster_cache(list(AuthPoster.objects.values_list("poster_path", flat=True)))
        raise ApiError(502, "auth_poster_save_failed") from exc
