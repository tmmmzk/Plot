import base64
import binascii
import hashlib
import io
import ipaddress
import json
import re
import warnings
from typing import Any

from PIL import Image, ImageOps, UnidentifiedImageError
from django.conf import settings
from django.contrib.auth import authenticate, get_user_model, login, logout, update_session_auth_hash
from django.contrib.auth.password_validation import validate_password
from django.core.cache import cache
from django.core.exceptions import ValidationError
from django.core.serializers.json import DjangoJSONEncoder
from django.core.validators import validate_email
from django.db import IntegrityError, connection, transaction
from django.http import HttpResponse, JsonResponse
from django.middleware.csrf import get_token
from django.utils import timezone
from django.utils.cache import get_conditional_response
from ninja import File, Router, Schema, UploadedFile
from ninja.errors import HttpError
from ninja.security import django_auth
from ninja.utils import check_csrf

from .data_transfer import export_user_data, import_user_data
from apps.media.images import (
    ImageCacheError,
    ImageSourceError,
    auth_poster_image_url,
    home_background_image_url,
    prune_home_background,
    store_home_background,
)
from apps.providers.search_sources import resolved_search_sources, validate_search_sources

from .models import AuthPoster, UserPreferences, get_user_preferences
from .security import (
    begin_two_factor_login,
    clear_security_sudo,
    security_sudo_expires_at,
    totp_is_enabled,
)

router = Router(tags=["auth"])
User = get_user_model()


class UserOut(Schema):
    id: int
    username: str
    email: str
    is_staff: bool
    is_superuser: bool


class RegisterIn(Schema):
    username: str
    email: str = ""
    password: str


class LoginIn(Schema):
    password: str
    email: str = ""
    # Kept as a transition path for accounts created before email became the
    # login identifier and for rolling frontend/backend deployments.
    username: str = ""


class ProfileUpdateIn(Schema):
    username: str | None = None
    email: str | None = None


class PasswordChangeIn(Schema):
    current_password: str
    new_password: str


class PreferencesOut(Schema):
    theme: str
    setup_completed: bool
    search_sources: dict[str, list[str]]
    date_format: str
    time_format: str
    week_starts_on: str
    locale: str
    set_finished_on_complete: bool
    set_started_on_progress: bool
    complete_all_tv_seasons: bool
    library_grouping: str
    duplicate_display: str
    library_sort: str
    related_link_behavior: str
    avatar_data_url: str
    home_background_url: str
    home_sections: list[dict[str, Any]]


class PreferencesPatchIn(Schema):
    theme: str | None = None
    setup_completed: bool | None = None
    search_sources: dict[str, list[str]] | None = None
    date_format: str | None = None
    time_format: str | None = None
    week_starts_on: str | None = None
    locale: str | None = None
    set_finished_on_complete: bool | None = None
    set_started_on_progress: bool | None = None
    complete_all_tv_seasons: bool | None = None
    library_grouping: str | None = None
    duplicate_display: str | None = None
    library_sort: str | None = None
    related_link_behavior: str | None = None
    avatar_data_url: str | None = None
    home_sections: list[dict[str, Any]] | None = None


class DataImportOut(Schema):
    media_count: int
    tracking_count: int
    episode_watch_count: int
    event_count: int


HOME_SECTION_KEYS = {
    "in_progress",
    "planned",
    "recent",
    "completed",
    "highly_rated",
    "movie",
    "tv",
    "anime",
    "manga",
    "game",
    "book",
}

AVATAR_INPUT_MAX_BYTES = 10 * 1024 * 1024
AVATAR_INPUT_MAX_PIXELS = 40_000_000
AVATAR_OUTPUT_SIZE = 256
AVATAR_FORMATS = {"JPEG", "PNG", "WEBP"}
HOME_BACKGROUND_INPUT_MAX_BYTES = 15 * 1024 * 1024
DATA_IMPORT_MAX_BYTES = 25 * 1024 * 1024
REGISTRATION_ADVISORY_LOCK_ID = 0x545241434B4954
LOGIN_IDENTIFIER_MAX_LENGTH = max(
    User._meta.get_field("email").max_length or 254,
    User._meta.get_field("username").max_length or 150,
)
LOGIN_PASSWORD_MAX_LENGTH = 128


def validate_home_sections(value: Any) -> list[dict[str, int | str]]:
    if not isinstance(value, list) or len(value) > 12:
        raise HttpError(400, "Invalid home sections")
    sections: list[dict[str, int | str]] = []
    seen: set[str] = set()
    for item in value:
        if not isinstance(item, dict):
            raise HttpError(400, "Invalid home section")
        key = str(item.get("key") or "")
        if key not in HOME_SECTION_KEYS or key in seen:
            raise HttpError(400, "Invalid or duplicate home section")
        try:
            limit = int(item.get("limit", 12))
        except (TypeError, ValueError) as exc:
            raise HttpError(400, "Invalid home section limit") from exc
        if not 1 <= limit <= 30:
            raise HttpError(400, "Home section limit must be between 1 and 30")
        seen.add(key)
        sections.append({"key": key, "limit": limit})
    return sections


def user_payload(user) -> dict:
    return {
        "id": user.id,
        "username": user.username,
        "email": user.email,
        "is_staff": user.is_staff,
        "is_superuser": user.is_superuser,
    }


def preferences_payload(preferences: UserPreferences) -> dict:
    return {
        "theme": preferences.theme,
        "setup_completed": preferences.setup_completed,
        "search_sources": resolved_search_sources(preferences.search_sources),
        "date_format": preferences.date_format,
        "time_format": preferences.time_format,
        "week_starts_on": preferences.week_starts_on,
        "locale": preferences.locale,
        "set_finished_on_complete": preferences.set_finished_on_complete,
        "set_started_on_progress": preferences.set_started_on_progress,
        "complete_all_tv_seasons": preferences.complete_all_tv_seasons,
        "library_grouping": preferences.library_grouping,
        "duplicate_display": preferences.duplicate_display,
        "library_sort": preferences.library_sort,
        "related_link_behavior": preferences.related_link_behavior,
        "avatar_data_url": preferences.avatar_data_url,
        "home_background_url": home_background_image_url(preferences.home_background_revision),
        "home_sections": preferences.home_sections,
    }


def normalize_email(value: str | None, *, required: bool = True) -> str:
    email = (value or "").strip().lower()
    if not email:
        if required:
            raise HttpError(400, "이메일을 입력해 주세요")
        return ""
    max_length = User._meta.get_field("email").max_length or 254
    if len(email) > max_length:
        raise HttpError(400, f"이메일은 {max_length}자 이하로 입력해 주세요")
    try:
        validate_email(email)
    except ValidationError as exc:
        raise HttpError(400, " ".join(exc.messages)) from exc
    return email


def email_is_taken(email: str, *, excluding_user_id: int | None = None) -> bool:
    users = User.objects.filter(email__iexact=email)
    if excluding_user_id is not None:
        users = users.exclude(id=excluding_user_id)
    return users.exists()


def require_csrf(request) -> None:
    response = check_csrf(request)
    if response is not None:
        raise HttpError(403, "보안 인증에 실패했습니다. 페이지를 새로고침한 뒤 다시 시도해 주세요")


def client_address(request) -> str:
    remote_address = str(request.META.get("REMOTE_ADDR") or "unknown").strip()
    address = remote_address
    trusted_proxy_hops = settings.PLOT_TRUSTED_PROXY_HOPS
    if trusted_proxy_hops:
        forwarded = [
            item.strip()
            for item in str(request.META.get("HTTP_X_FORWARDED_FOR") or "").split(",")
            if item.strip()
        ]
        if len(forwarded) >= trusted_proxy_hops:
            address = forwarded[-trusted_proxy_hops]
    try:
        return ipaddress.ip_address(address).compressed
    except ValueError:
        try:
            return ipaddress.ip_address(remote_address).compressed
        except ValueError:
            return "unknown"


def login_attempt_key(request, username: str) -> str:
    address = client_address(request)
    digest = hashlib.sha256(f"{address}:{username.casefold()}".encode("utf-8")).hexdigest()
    return f"auth-attempt:{digest}"


def login_ip_attempt_key(request) -> str:
    digest = hashlib.sha256(client_address(request).encode("utf-8")).hexdigest()
    return f"auth-attempt-ip:{digest}"


def login_is_limited(key: str) -> bool:
    try:
        return int(cache.get(key, 0)) >= settings.PLOT_LOGIN_ATTEMPTS
    except Exception:
        return False


def increment_login_attempt(key: str) -> int:
    timeout = settings.PLOT_LOGIN_LOCK_SECONDS
    for _ in range(2):
        try:
            if cache.add(key, 1, timeout=timeout):
                return 1
            count = int(cache.incr(key))
            cache.touch(key, timeout=timeout)
            return count
        except ValueError:
            continue
        except Exception:
            return 0
    return 0


def reserve_login_attempt_slot(key: str, limit: int) -> bool:
    timeout = settings.PLOT_LOGIN_LOCK_SECONDS
    for _ in range(2):
        try:
            if cache.add(key, 1, timeout=timeout):
                return True
            count = int(cache.incr(key))
            if count <= limit:
                return True
            cache.decr(key)
            return False
        except ValueError:
            continue
        except Exception:
            return True
    return True


def refresh_login_attempt(key: str) -> None:
    try:
        cache.touch(key, timeout=settings.PLOT_LOGIN_LOCK_SECONDS)
    except Exception:
        return


def release_login_attempt(key: str) -> None:
    try:
        cache.decr(key)
    except (TypeError, ValueError):
        return
    except Exception:
        return


def reserve_login_attempt(request, username: str) -> tuple[str, str, bool]:
    identifier_key = login_attempt_key(request, username)
    ip_key = login_ip_attempt_key(request)
    identifier_reserved = reserve_login_attempt_slot(identifier_key, settings.PLOT_LOGIN_ATTEMPTS)
    ip_reserved = reserve_login_attempt_slot(ip_key, settings.PLOT_LOGIN_IP_ATTEMPTS)
    limited = not identifier_reserved or not ip_reserved
    if limited:
        if identifier_reserved:
            release_login_attempt(identifier_key)
        if ip_reserved:
            release_login_attempt(ip_key)
    return identifier_key, ip_key, limited


def record_failed_login(key: str) -> None:
    increment_login_attempt(key)


def clear_failed_logins(key: str) -> None:
    try:
        cache.delete(key)
    except Exception:
        return


def lock_registration_bootstrap() -> None:
    if connection.vendor != "postgresql":
        return
    with connection.cursor() as cursor:
        cursor.execute("SELECT pg_advisory_xact_lock(%s)", [REGISTRATION_ADVISORY_LOCK_ID])


@router.get("/auth/csrf", auth=None)
def csrf(request):
    return {"csrfToken": get_token(request)}


@router.get("/auth/posters", auth=None)
def auth_posters(request):
    poster_urls: list[str] = []
    items: list[dict[str, Any]] = []
    for poster in AuthPoster.objects.only("poster_path", "tmdb_id", "media_type", "title", "year").order_by("position"):
        try:
            image_url = auth_poster_image_url(poster.poster_path)
        except ImageSourceError:
            continue
        poster_urls.append(image_url)
        items.append({
            "tmdb_id": poster.tmdb_id,
            "media_type": poster.media_type,
            "title": poster.title,
            "year": poster.year,
            "image_url": image_url,
        })
    registration_open = settings.PLOT_ALLOW_REGISTRATION or not User.objects.exists()
    payload = {"posters": poster_urls, "items": items, "registration_open": registration_open}
    etag_value = json.dumps(payload, sort_keys=True)
    etag = f'"{hashlib.sha256(etag_value.encode()).hexdigest()}"'
    response = JsonResponse(payload)
    response["Cache-Control"] = "public, max-age=60, stale-while-revalidate=300"
    response["ETag"] = etag
    response["X-Content-Type-Options"] = "nosniff"
    return get_conditional_response(request, etag=etag, response=response)


@router.get("/auth/me", response=UserOut, auth=django_auth)
def me(request):
    return user_payload(request.user)


@router.patch("/auth/profile", response=UserOut, auth=django_auth)
def update_profile(request, payload: ProfileUpdateIn):
    require_csrf(request)
    payload_data = payload.dict(exclude_unset=True)
    if not payload_data:
        raise HttpError(400, "사용자 이름 또는 이메일을 입력해 주세요")

    update_fields: list[str] = []
    if "username" in payload_data:
        username = (payload_data["username"] or "").strip()
        if not username:
            raise HttpError(400, "사용자 이름을 입력해 주세요")
        try:
            User._meta.get_field("username").run_validators(username)
        except ValidationError as exc:
            raise HttpError(400, " ".join(exc.messages)) from exc
        if User.objects.filter(username__iexact=username).exclude(id=request.user.id).exists():
            raise HttpError(409, "이미 사용 중인 사용자 이름입니다")
        request.user.username = username
        update_fields.append("username")

    if "email" in payload_data:
        email = normalize_email(payload_data["email"])
        email_changed = email != (request.user.email or "").strip().lower()
        if email_changed and security_sudo_expires_at(request) is None:
            raise HttpError(403, "이메일을 변경하려면 보안 인증이 필요합니다")
        if email_is_taken(email, excluding_user_id=request.user.id):
            raise HttpError(409, "이미 등록된 이메일입니다")
        request.user.email = email
        update_fields.append("email")

    try:
        with transaction.atomic():
            request.user.save(update_fields=update_fields)
    except IntegrityError as exc:
        raise HttpError(409, "이미 사용 중인 사용자 이름 또는 이메일입니다") from exc
    return user_payload(request.user)


@router.post("/auth/change-password", auth=django_auth)
def change_password(request, payload: PasswordChangeIn):
    require_csrf(request)
    if not request.user.check_password(payload.current_password):
        raise HttpError(400, "현재 비밀번호가 올바르지 않습니다")
    try:
        validate_password(payload.new_password, user=request.user)
    except ValidationError as exc:
        raise HttpError(400, "\n".join(exc.messages)) from exc
    request.user.set_password(payload.new_password)
    request.user.save(update_fields=["password"])
    update_session_auth_hash(request, request.user)
    clear_security_sudo(request)
    return {"ok": True}


@router.get("/auth/preferences", response=PreferencesOut, auth=django_auth)
def preferences(request):
    return preferences_payload(get_user_preferences(request.user))


@router.patch("/auth/preferences", response=PreferencesOut, auth=django_auth)
def update_preferences(request, payload: PreferencesPatchIn):
    require_csrf(request)
    preferences = get_user_preferences(request.user)
    payload_data = payload.dict(exclude_unset=True)
    choices = {
        "theme": {value for value, _ in UserPreferences.Theme.choices},
        "date_format": {value for value, _ in UserPreferences.DateFormat.choices},
        "time_format": {value for value, _ in UserPreferences.TimeFormat.choices},
        "week_starts_on": {value for value, _ in UserPreferences.WeekStartsOn.choices},
        "locale": {value for value, _ in UserPreferences.Locale.choices},
        "library_grouping": {value for value, _ in UserPreferences.LibraryGrouping.choices},
        "duplicate_display": {value for value, _ in UserPreferences.DuplicateDisplay.choices},
        "library_sort": {value for value, _ in UserPreferences.LibrarySort.choices},
        "related_link_behavior": {value for value, _ in UserPreferences.RelatedLinkBehavior.choices},
    }
    for field, allowed in choices.items():
        if field in payload_data and payload_data[field] not in allowed:
            raise HttpError(400, f"Invalid {field}")
    if "home_sections" in payload_data:
        payload_data["home_sections"] = validate_home_sections(payload_data["home_sections"])
    if "search_sources" in payload_data:
        payload_data["search_sources"] = {
            **preferences.search_sources,
            **validate_search_sources(payload_data["search_sources"]),
        }
    if "avatar_data_url" in payload_data:
        payload_data["avatar_data_url"] = validate_avatar_data_url(payload_data["avatar_data_url"] or "")
    for field, value in payload_data.items():
        setattr(preferences, field, value)
    if payload_data:
        preferences.save(update_fields=[*payload_data.keys(), "updated_at"])
    return preferences_payload(preferences)


def validate_avatar_data_url(value: str) -> str:
    if not value:
        return ""
    match = re.fullmatch(r"data:image/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)", value)
    if not match:
        raise HttpError(400, "Avatar must be a PNG, JPEG, or WebP image")
    try:
        decoded = base64.b64decode(match.group(2), validate=True)
    except (binascii.Error, ValueError) as exc:
        raise HttpError(400, "Invalid avatar image") from exc
    return normalize_avatar_image(decoded)


def normalize_avatar_image(content: bytes) -> str:
    if not content:
        raise HttpError(400, "Avatar image is empty")
    if len(content) > AVATAR_INPUT_MAX_BYTES:
        raise HttpError(400, "Avatar image must be 10 MB or smaller")

    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            with Image.open(io.BytesIO(content)) as candidate:
                if candidate.format not in AVATAR_FORMATS:
                    raise HttpError(400, "Avatar must be a PNG, JPEG, or WebP image")
                width, height = candidate.size
                if width <= 0 or height <= 0 or width * height > AVATAR_INPUT_MAX_PIXELS:
                    raise HttpError(400, "Avatar image dimensions are too large")
                candidate.verify()

            with Image.open(io.BytesIO(content)) as source:
                source.seek(0)
                source.load()
                normalized = ImageOps.exif_transpose(source)
                if normalized.mode not in {"RGB", "RGBA"}:
                    normalized = normalized.convert("RGBA" if "transparency" in normalized.info else "RGB")
                avatar = ImageOps.fit(
                    normalized,
                    (AVATAR_OUTPUT_SIZE, AVATAR_OUTPUT_SIZE),
                    method=Image.Resampling.LANCZOS,
                    centering=(0.5, 0.5),
                )
                output = io.BytesIO()
                avatar.save(output, format="WEBP", quality=84, method=6)
    except HttpError:
        raise
    except (Image.DecompressionBombError, Image.DecompressionBombWarning, UnidentifiedImageError, OSError, ValueError) as exc:
        raise HttpError(400, "Avatar image could not be decoded") from exc

    encoded = base64.b64encode(output.getvalue()).decode("ascii")
    return f"data:image/webp;base64,{encoded}"


@router.post("/auth/avatar", response=PreferencesOut, auth=django_auth)
def upload_avatar(request, file: File[UploadedFile]):
    require_csrf(request)
    if file.size and file.size > AVATAR_INPUT_MAX_BYTES:
        raise HttpError(400, "Avatar image must be 10 MB or smaller")
    try:
        content = file.read(AVATAR_INPUT_MAX_BYTES + 1)
    except OSError as exc:
        raise HttpError(400, "Avatar image could not be read") from exc
    preferences = get_user_preferences(request.user)
    preferences.avatar_data_url = normalize_avatar_image(content)
    preferences.save(update_fields=["avatar_data_url", "updated_at"])
    return preferences_payload(preferences)


@router.delete("/auth/avatar", response=PreferencesOut, auth=django_auth)
def delete_avatar(request):
    require_csrf(request)
    preferences = get_user_preferences(request.user)
    preferences.avatar_data_url = ""
    preferences.save(update_fields=["avatar_data_url", "updated_at"])
    return preferences_payload(preferences)


@router.post("/auth/home-background", response=PreferencesOut, auth=django_auth)
@transaction.atomic
def upload_home_background(request, file: File[UploadedFile]):
    require_csrf(request)
    if file.size and file.size > HOME_BACKGROUND_INPUT_MAX_BYTES:
        raise HttpError(400, "배경 이미지는 15MB 이하여야 합니다")
    try:
        content = file.read(HOME_BACKGROUND_INPUT_MAX_BYTES + 1)
    except OSError as exc:
        raise HttpError(400, "배경 이미지를 읽지 못했습니다") from exc
    if len(content) > HOME_BACKGROUND_INPUT_MAX_BYTES:
        raise HttpError(400, "배경 이미지는 15MB 이하여야 합니다")
    # Serialize the file write with preference changes and post-commit cleanup.
    preferences, _ = UserPreferences.objects.select_for_update().get_or_create(user=request.user)
    try:
        revision = store_home_background(request.user.id, content)
    except ImageSourceError as exc:
        messages = {
            "Image is empty": "빈 이미지 파일은 사용할 수 없습니다",
            "Image must be 15 MB or smaller": "배경 이미지는 15MB 이하여야 합니다",
            "Image must be a PNG, JPEG, or WebP file": "PNG, JPEG, WebP 이미지만 사용할 수 있습니다",
            "Image dimensions are too large": "이미지 크기가 너무 큽니다",
            "Image could not be decoded": "배경 이미지를 처리하지 못했습니다",
        }
        raise HttpError(400, messages.get(str(exc), "배경 이미지를 처리하지 못했습니다")) from exc
    except (ImageCacheError, OSError) as exc:
        raise HttpError(503, "배경 이미지를 저장하지 못했습니다. 잠시 후 다시 시도해 주세요") from exc

    preferences.home_background_revision = revision
    preferences.save(update_fields=["home_background_revision", "updated_at"])
    transaction.on_commit(lambda: prune_home_background(request.user.id))
    return preferences_payload(preferences)


@router.delete("/auth/home-background", response=PreferencesOut, auth=django_auth)
@transaction.atomic
def delete_home_background(request):
    require_csrf(request)
    preferences, _ = UserPreferences.objects.select_for_update().get_or_create(user=request.user)
    preferences.home_background_revision = ""
    preferences.save(update_fields=["home_background_revision", "updated_at"])
    transaction.on_commit(lambda: prune_home_background(request.user.id))
    return preferences_payload(preferences)


@router.get("/auth/data/export", auth=django_auth)
def export_data(request):
    content = json.dumps(export_user_data(request.user), cls=DjangoJSONEncoder, ensure_ascii=False, indent=2)
    response = HttpResponse(content, content_type="application/json; charset=utf-8")
    response["Content-Disposition"] = f'attachment; filename="plot-backup-{timezone.localdate().isoformat()}.json"'
    return response


@router.post("/auth/data/import", response=DataImportOut, auth=django_auth)
def import_data(request, file: File[UploadedFile]):
    require_csrf(request)
    if file.size and file.size > DATA_IMPORT_MAX_BYTES:
        raise HttpError(400, "백업 파일은 25MB 이하여야 합니다")
    try:
        content = file.read(DATA_IMPORT_MAX_BYTES + 1)
    except OSError as exc:
        raise HttpError(400, "백업 파일을 읽지 못했습니다") from exc
    if len(content) > DATA_IMPORT_MAX_BYTES:
        raise HttpError(400, "백업 파일은 25MB 이하여야 합니다")
    try:
        payload = json.loads(content.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise HttpError(400, "올바른 JSON 백업 파일이 아닙니다") from exc
    return import_user_data(
        request.user,
        payload,
        validate_home_sections=validate_home_sections,
        validate_avatar=validate_avatar_data_url,
    )


@router.post("/auth/register", response=UserOut, auth=None)
def register(request, payload: RegisterIn):
    require_csrf(request)
    username = payload.username.strip()
    email = normalize_email(payload.email)
    if not username:
        raise HttpError(400, "사용자 이름을 입력해 주세요")
    try:
        User._meta.get_field("username").run_validators(username)
    except ValidationError as exc:
        raise HttpError(400, " ".join(exc.messages)) from exc
    try:
        validate_password(payload.password)
    except ValidationError as exc:
        raise HttpError(400, "\n".join(exc.messages)) from exc

    try:
        with transaction.atomic():
            lock_registration_bootstrap()
            is_first_user = not User.objects.exists()
            if not is_first_user and not settings.PLOT_ALLOW_REGISTRATION:
                raise HttpError(403, "현재는 새 계정을 만들 수 없습니다")
            if User.objects.filter(username__iexact=username).exists():
                raise HttpError(409, "이미 사용 중인 사용자 이름입니다")
            if email_is_taken(email):
                raise HttpError(409, "이미 등록된 이메일입니다")
            user = User.objects.create_user(
                username=username,
                email=email,
                password=payload.password,
                is_staff=is_first_user,
                is_superuser=is_first_user,
            )
            UserPreferences.objects.create(user=user)
    except IntegrityError as exc:
        raise HttpError(409, "이미 사용 중인 사용자 이름 또는 이메일입니다") from exc
    login(request, user)
    return user_payload(user)


@router.post("/auth/login", auth=None)
def login_view(request, payload: LoginIn):
    require_csrf(request)
    email = payload.email.strip().lower()
    legacy_identifier = payload.username.strip()
    identifier = email or legacy_identifier
    if len(identifier) > LOGIN_IDENTIFIER_MAX_LENGTH:
        raise HttpError(400, f"로그인 식별자는 {LOGIN_IDENTIFIER_MAX_LENGTH}자 이하로 입력해 주세요")
    if len(payload.password) > LOGIN_PASSWORD_MAX_LENGTH:
        raise HttpError(400, f"비밀번호는 {LOGIN_PASSWORD_MAX_LENGTH}자 이하로 입력해 주세요")
    attempt_key, ip_attempt_key, limited = reserve_login_attempt(request, identifier)
    if limited:
        raise HttpError(429, "로그인 시도가 너무 많습니다. 잠시 후 다시 시도해 주세요")

    candidate = None
    if identifier:
        candidate = User.objects.filter(email__iexact=identifier).first()
        if candidate is None and email:
            candidate = User.objects.filter(username__iexact=identifier, email="").first()
    if candidate is not None:
        user = authenticate(request, username=candidate.get_username(), password=payload.password)
    elif not email and legacy_identifier:
        user = authenticate(request, username=legacy_identifier, password=payload.password)
    else:
        User().set_password(payload.password)
        user = None
    if user is None:
        refresh_login_attempt(attempt_key)
        refresh_login_attempt(ip_attempt_key)
        raise HttpError(401, "이메일 또는 비밀번호가 올바르지 않습니다")
    clear_failed_logins(attempt_key)
    release_login_attempt(ip_attempt_key)
    if totp_is_enabled(user):
        begin_two_factor_login(request, user)
        return {"requires_two_factor": True}
    login(request, user)
    return user_payload(user)


@router.post("/auth/logout", auth=django_auth)
def logout_view(request):
    require_csrf(request)
    logout(request)
    return {"ok": True}
