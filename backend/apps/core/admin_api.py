import hashlib
import logging
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from typing import Any

import httpx
from django.contrib.auth import get_user_model
from django.contrib.auth.password_validation import validate_password
from django.core.cache import cache
from django.core.exceptions import ValidationError
from django.db import IntegrityError, transaction
from ninja import Router, Schema
from ninja.errors import HttpError
from ninja.security import django_auth

from apps.media.image_sources import (
    ImageCacheError,
    ImageFetchError,
    ImageSourceError,
    auth_poster_image_url,
    auth_poster_revision,
    auth_poster_source_url,
    public_image_url,
)
from apps.media.image_storage import cache_auth_poster, prune_auth_poster_cache
from apps.providers.credentials import missing_required_credentials
from apps.providers.models import ProviderConfig
from apps.providers.parsing import normalize_search_query
from apps.providers.search import popular_tmdb_cached, search_provider_cached
from apps.providers.types import ProviderSearchError

from .api_common import email_is_taken, normalize_email
from .csrf import require_csrf
from .field_errors import FieldError
from .login_service import (
    clear_failed_logins,
    login_is_limited,
    record_failed_login,
)
from .models import AuthPoster, UserPreferences, UserSecurity

router = Router(tags=["admin"])
User = get_user_model()
logger = logging.getLogger(__name__)
MAX_AUTH_POSTERS = 30
MAX_AUTH_POSTER_QUERY_LENGTH = 200
AUTH_POSTER_CACHE_WORKERS = 12


class ManagedUserOut(Schema):
    id: int
    username: str
    email: str
    avatar_data_url: str
    role: str
    is_active: bool
    last_login: datetime | None


class ManagedUserCreateIn(Schema):
    username: str
    email: str
    password: str
    current_password: str
    role: str = "user"


class ManagedUserUpdateIn(Schema):
    current_password: str
    is_active: bool | None = None
    role: str | None = None


class ManagedUserPasswordResetIn(Schema):
    current_password: str
    new_password: str
    reset_security: bool = False


class AuthPosterOut(Schema):
    tmdb_id: int
    media_type: str
    title: str
    year: int | None
    poster_path: str
    image_url: str


class AuthPosterSelectionIn(Schema):
    tmdb_id: int
    media_type: str
    title: str
    year: int | None = None
    poster_path: str


class AuthPostersUpdateIn(Schema):
    posters: list[AuthPosterSelectionIn]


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
        raise HttpError(403, "관리자 권한이 필요합니다")


def admin_reauthentication_key(request, user_id: int) -> str:
    address = str(request.META.get("REMOTE_ADDR") or "unknown")
    digest = hashlib.sha256(f"{address}:{user_id}".encode("utf-8")).hexdigest()
    return f"admin-reauth:{digest}"


def require_admin_password(request, user, password: str) -> None:
    key = admin_reauthentication_key(request, user.id)
    if login_is_limited(key):
        raise HttpError(429, "확인 시도가 너무 많습니다. 잠시 후 다시 시도해 주세요")
    if not user.check_password(password):
        record_failed_login(key)
        raise FieldError(400, "현재 관리자 비밀번호가 올바르지 않습니다", "current_password")
    clear_failed_logins(key)


def locked_actor(request, current_password: str):
    actor = User.objects.select_for_update().get(pk=request.user.pk)
    require_admin(actor)
    require_admin_password(request, actor, current_password)
    return actor


def locked_target(actor, user_id: int):
    target = User.objects.select_for_update().filter(pk=user_id).first()
    if target is None:
        raise HttpError(404, "사용자를 찾을 수 없습니다")
    if target.pk == actor.pk:
        raise HttpError(400, "현재 계정은 이 화면에서 변경할 수 없습니다")
    if target.is_superuser:
        raise HttpError(403, "소유자 계정은 다른 계정에서 변경할 수 없습니다")
    if target.is_staff and not actor.is_superuser:
        raise HttpError(403, "관리자 계정은 소유자만 변경할 수 있습니다")
    return target


def validate_username(username: str) -> str:
    normalized = username.strip()
    if not normalized:
        raise FieldError(400, "사용자 이름을 입력해 주세요", "username")
    try:
        User._meta.get_field("username").run_validators(normalized)
    except ValidationError as exc:
        raise FieldError(400, " ".join(exc.messages), "username") from exc
    return normalized


def validate_new_password(password: str, user, field: str) -> None:
    try:
        validate_password(password, user=user)
    except ValidationError as exc:
        raise FieldError(400, "\n".join(exc.messages), field) from exc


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
        raise HttpError(409, "TMDB 제공자를 먼저 활성화해 주세요")
    missing = missing_required_credentials(provider)
    if missing:
        raise HttpError(409, "TMDB API 키 또는 액세스 토큰을 먼저 설정해 주세요")
    return provider


def enforce_auth_poster_search_rate_limit(user_id: int) -> None:
    key = f"auth-poster-search-rate:{user_id}"
    try:
        if cache.add(key, 1, timeout=60):
            return
        if cache.incr(key) > 30:
            raise HttpError(429, "포스터 검색 요청이 너무 많습니다. 잠시 후 다시 시도해 주세요")
    except HttpError:
        raise
    except Exception:
        return


def validate_auth_poster_selection(payload: AuthPostersUpdateIn) -> list[AuthPosterSelectionIn]:
    if len(payload.posters) > MAX_AUTH_POSTERS:
        raise HttpError(400, f"로그인 포스터는 최대 {MAX_AUTH_POSTERS}장까지 선택할 수 있습니다")

    validated: list[AuthPosterSelectionIn] = []
    seen: set[tuple[str, int]] = set()
    for poster in payload.posters:
        title = poster.title.strip()
        key = (poster.media_type, poster.tmdb_id)
        if poster.media_type not in {AuthPoster.MediaType.MOVIE, AuthPoster.MediaType.TV}:
            raise HttpError(400, "영화와 TV 포스터만 선택할 수 있습니다")
        if poster.tmdb_id <= 0 or key in seen:
            raise HttpError(400, "중복되거나 올바르지 않은 TMDB 작품입니다")
        if not title or len(title) > 255:
            raise HttpError(400, "포스터 제목이 올바르지 않습니다")
        if poster.year is not None and not 1 <= poster.year <= 9999:
            raise HttpError(400, "포스터 연도가 올바르지 않습니다")
        try:
            auth_poster_source_url(poster.poster_path)
        except ImageSourceError as exc:
            raise HttpError(400, "TMDB 포스터 경로가 올바르지 않습니다") from exc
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
        raise HttpError(502, "TMDB 포스터를 서버에 저장하지 못했습니다. 잠시 후 다시 시도해 주세요") from exc


@router.get("/auth-posters", response=list[AuthPosterOut], auth=django_auth)
def list_auth_posters(request):
    require_admin(request.user)
    return [auth_poster_payload(poster) for poster in AuthPoster.objects.all()]


@router.get("/auth-posters/search", response=list[AuthPosterOut], auth=django_auth)
def search_auth_posters(request, query: str, media_type: str | None = None):
    require_admin(request.user)
    normalized_query = normalize_search_query(query)
    if not normalized_query or len(normalized_query) > MAX_AUTH_POSTER_QUERY_LENGTH:
        raise HttpError(400, f"검색어는 1자 이상 {MAX_AUTH_POSTER_QUERY_LENGTH}자 이하로 입력해 주세요")
    if media_type is not None and media_type not in {"movie", "tv"}:
        raise HttpError(400, "영화 또는 TV만 검색할 수 있습니다")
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
        raise HttpError(400, str(exc)) from exc
    except httpx.TimeoutException as exc:
        logger.warning("TMDB authentication poster search timed out actor_id=%s", request.user.id)
        raise HttpError(504, "TMDB 응답 시간이 초과되었습니다. 잠시 후 다시 시도해 주세요") from exc
    except httpx.HTTPError as exc:
        raise HttpError(502, "TMDB 검색 서버에 연결하지 못했습니다") from exc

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
        raise HttpError(400, str(exc)) from exc
    except httpx.TimeoutException as exc:
        logger.warning("TMDB authentication poster ranking timed out actor_id=%s", request.user.id)
        raise HttpError(504, "TMDB 응답 시간이 초과되었습니다. 잠시 후 다시 시도해 주세요") from exc
    except httpx.HTTPError as exc:
        raise HttpError(502, "TMDB 인기 순위를 불러오지 못했습니다") from exc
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


@router.get("/users", response=list[ManagedUserOut], auth=django_auth)
def list_managed_users(request):
    require_admin(request.user)
    users = User.objects.select_related("plot_preferences").order_by("-is_superuser", "-is_staff", "username", "id")
    return [managed_user_payload(user) for user in users]


@router.post("/users", response=ManagedUserOut, auth=django_auth)
def create_managed_user(request, payload: ManagedUserCreateIn):
    require_csrf(request)
    require_admin(request.user)
    username = validate_username(payload.username)
    email = normalize_email(payload.email)
    if payload.role not in {"user", "admin"}:
        raise HttpError(400, "선택할 수 없는 역할입니다")

    candidate = User(username=username, email=email)
    validate_new_password(payload.password, candidate, "password")

    try:
        with transaction.atomic():
            actor = locked_actor(request, payload.current_password)
            if payload.role == "admin" and not actor.is_superuser:
                raise HttpError(403, "관리자 지정은 소유자만 할 수 있습니다")
            if User.objects.filter(username__iexact=username).exists():
                raise FieldError(409, "이미 사용 중인 사용자 이름입니다", "username")
            if email_is_taken(email):
                raise FieldError(409, "이미 등록된 이메일입니다", "email")
            user = User.objects.create_user(
                username=username,
                email=email,
                password=payload.password,
                is_active=True,
                is_staff=payload.role == "admin",
                is_superuser=False,
            )
            UserPreferences.objects.create(user=user)
    except IntegrityError as exc:
        raise HttpError(409, "이미 사용 중인 사용자 이름 또는 이메일입니다") from exc

    logger.info(
        "Managed user created actor_id=%s target_id=%s role=%s",
        actor.id,
        user.id,
        managed_user_role(user),
    )
    return managed_user_payload(user)


@router.patch("/users/{user_id}", response=ManagedUserOut, auth=django_auth)
def update_managed_user(request, user_id: int, payload: ManagedUserUpdateIn):
    require_csrf(request)
    require_admin(request.user)
    if payload.is_active is None and payload.role is None:
        raise HttpError(400, "변경할 사용자 설정을 입력해 주세요")
    if payload.role is not None and payload.role not in {"user", "admin"}:
        raise HttpError(400, "선택할 수 없는 역할입니다")

    with transaction.atomic():
        actor = locked_actor(request, payload.current_password)
        target = locked_target(actor, user_id)
        update_fields: list[str] = []

        if payload.role is not None:
            if not actor.is_superuser:
                raise HttpError(403, "역할 변경은 소유자만 할 수 있습니다")
            target.is_staff = payload.role == "admin"
            update_fields.append("is_staff")

        if payload.is_active is not None:
            target.is_active = payload.is_active
            update_fields.append("is_active")

        target.save(update_fields=sorted(set(update_fields)))

    logger.info(
        "Managed user updated actor_id=%s target_id=%s role=%s active=%s",
        actor.id,
        target.id,
        managed_user_role(target),
        target.is_active,
    )
    return managed_user_payload(target)


@router.post("/users/{user_id}/reset-password", auth=django_auth)
def reset_managed_user_password(request, user_id: int, payload: ManagedUserPasswordResetIn):
    require_csrf(request)
    require_admin(request.user)

    with transaction.atomic():
        actor = locked_actor(request, payload.current_password)
        target = locked_target(actor, user_id)
        validate_new_password(payload.new_password, target, "new_password")
        target.set_password(payload.new_password)
        target.save(update_fields=["password"])

        if payload.reset_security:
            security = UserSecurity.objects.select_for_update().filter(user=target).first()
            if security is not None:
                security.totp_secret_encrypted = ""
                security.totp_confirmed_at = None
                security.totp_last_used_timecode = -1
                security.recovery_code_hashes = []
                security.save(
                    update_fields=[
                        "totp_secret_encrypted",
                        "totp_confirmed_at",
                        "totp_last_used_timecode",
                        "recovery_code_hashes",
                        "updated_at",
                    ]
                )
            target.plot_passkeys.all().delete()

    logger.info(
        "Managed user password reset actor_id=%s target_id=%s security_reset=%s",
        actor.id,
        target.id,
        payload.reset_security,
    )
    return {"ok": True, "security_reset": payload.reset_security}
