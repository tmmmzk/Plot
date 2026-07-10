import base64
import binascii
import hashlib
import re
from typing import Any

from django.conf import settings
from django.contrib.auth import authenticate, get_user_model, login, logout, update_session_auth_hash
from django.contrib.auth.password_validation import validate_password
from django.core.cache import cache
from django.core.exceptions import ValidationError
from django.core.validators import validate_email
from django.middleware.csrf import get_token
from ninja import Router, Schema
from ninja.errors import HttpError
from ninja.security import django_auth
from ninja.utils import check_csrf

from .models import UserPreferences, get_user_preferences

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
    username: str
    password: str


class ProfileUpdateIn(Schema):
    username: str


class PasswordChangeIn(Schema):
    current_password: str
    new_password: str


class PreferencesOut(Schema):
    date_format: str
    time_format: str
    week_starts_on: str
    locale: str
    set_finished_on_complete: bool
    set_started_on_progress: bool
    library_grouping: str
    duplicate_display: str
    avatar_data_url: str
    home_sections: list[dict[str, Any]]


class PreferencesPatchIn(Schema):
    date_format: str | None = None
    time_format: str | None = None
    week_starts_on: str | None = None
    locale: str | None = None
    set_finished_on_complete: bool | None = None
    set_started_on_progress: bool | None = None
    library_grouping: str | None = None
    duplicate_display: str | None = None
    avatar_data_url: str | None = None
    home_sections: list[dict[str, Any]] | None = None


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
        "date_format": preferences.date_format,
        "time_format": preferences.time_format,
        "week_starts_on": preferences.week_starts_on,
        "locale": preferences.locale,
        "set_finished_on_complete": preferences.set_finished_on_complete,
        "set_started_on_progress": preferences.set_started_on_progress,
        "library_grouping": preferences.library_grouping,
        "duplicate_display": preferences.duplicate_display,
        "avatar_data_url": preferences.avatar_data_url,
        "home_sections": preferences.home_sections,
    }


def require_csrf(request) -> None:
    response = check_csrf(request)
    if response is not None:
        raise HttpError(403, "CSRF verification failed")


def login_attempt_key(request, username: str) -> str:
    address = str(request.META.get("REMOTE_ADDR") or "unknown")
    digest = hashlib.sha256(f"{address}:{username.casefold()}".encode("utf-8")).hexdigest()
    return f"auth-attempt:{digest}"


def login_is_limited(key: str) -> bool:
    try:
        return int(cache.get(key, 0)) >= settings.TRACKIT_LOGIN_ATTEMPTS
    except Exception:
        return False


def record_failed_login(key: str) -> None:
    timeout = settings.TRACKIT_LOGIN_LOCK_SECONDS
    try:
        if not cache.add(key, 1, timeout=timeout):
            cache.incr(key)
            cache.touch(key, timeout=timeout)
    except Exception:
        return


def clear_failed_logins(key: str) -> None:
    try:
        cache.delete(key)
    except Exception:
        return


@router.get("/auth/csrf", auth=None)
def csrf(request):
    return {"csrfToken": get_token(request)}


@router.get("/auth/me", response=UserOut, auth=django_auth)
def me(request):
    return user_payload(request.user)


@router.patch("/auth/profile", response=UserOut, auth=django_auth)
def update_profile(request, payload: ProfileUpdateIn):
    require_csrf(request)
    username = payload.username.strip()
    if not username:
        raise HttpError(400, "Username is required")
    try:
        User._meta.get_field("username").run_validators(username)
    except ValidationError as exc:
        raise HttpError(400, " ".join(exc.messages)) from exc
    if User.objects.filter(username__iexact=username).exclude(id=request.user.id).exists():
        raise HttpError(409, "Username already exists")
    request.user.username = username
    request.user.save(update_fields=["username"])
    return user_payload(request.user)


@router.post("/auth/change-password", auth=django_auth)
def change_password(request, payload: PasswordChangeIn):
    require_csrf(request)
    if not request.user.check_password(payload.current_password):
        raise HttpError(400, "Current password is incorrect")
    try:
        validate_password(payload.new_password, user=request.user)
    except ValidationError as exc:
        raise HttpError(400, " ".join(exc.messages)) from exc
    request.user.set_password(payload.new_password)
    request.user.save(update_fields=["password"])
    update_session_auth_hash(request, request.user)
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
        "date_format": {value for value, _ in UserPreferences.DateFormat.choices},
        "time_format": {value for value, _ in UserPreferences.TimeFormat.choices},
        "week_starts_on": {value for value, _ in UserPreferences.WeekStartsOn.choices},
        "locale": {value for value, _ in UserPreferences.Locale.choices},
        "library_grouping": {value for value, _ in UserPreferences.LibraryGrouping.choices},
        "duplicate_display": {value for value, _ in UserPreferences.DuplicateDisplay.choices},
    }
    for field, allowed in choices.items():
        if field in payload_data and payload_data[field] not in allowed:
            raise HttpError(400, f"Invalid {field}")
    if "home_sections" in payload_data:
        payload_data["home_sections"] = validate_home_sections(payload_data["home_sections"])
    if "avatar_data_url" in payload_data:
        payload_data["avatar_data_url"] = validate_avatar_data_url(payload_data["avatar_data_url"] or "")
    for field, value in payload_data.items():
        setattr(preferences, field, value)
    preferences.save()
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
    if len(decoded) > 400_000:
        raise HttpError(400, "Avatar image must be smaller than 400 KB")
    return value


@router.post("/auth/register", response=UserOut, auth=None)
def register(request, payload: RegisterIn):
    require_csrf(request)
    username = payload.username.strip()
    email = payload.email.strip()
    if not username:
        raise HttpError(400, "Username is required")
    try:
        User._meta.get_field("username").run_validators(username)
        if email:
            validate_email(email)
    except ValidationError as exc:
        raise HttpError(400, " ".join(exc.messages)) from exc
    is_first_user = not User.objects.exists()

    if not is_first_user:
        if not settings.TRACKIT_ALLOW_REGISTRATION:
            raise HttpError(403, "Registration is closed")

    if User.objects.filter(username__iexact=username).exists():
        raise HttpError(409, "Username already exists")

    try:
        validate_password(payload.password)
    except ValidationError as exc:
        raise HttpError(400, " ".join(exc.messages)) from exc

    user = User.objects.create_user(
        username=username,
        email=email,
        password=payload.password,
        is_staff=is_first_user,
        is_superuser=is_first_user,
    )
    login(request, user)
    return user_payload(user)


@router.post("/auth/login", response=UserOut, auth=None)
def login_view(request, payload: LoginIn):
    require_csrf(request)
    username = payload.username.strip()
    attempt_key = login_attempt_key(request, username)
    if login_is_limited(attempt_key):
        raise HttpError(429, "Too many login attempts. Try again later")
    user = authenticate(request, username=username, password=payload.password)
    if user is None:
        record_failed_login(attempt_key)
        raise HttpError(401, "Invalid username or password")
    clear_failed_logins(attempt_key)
    login(request, user)
    return user_payload(user)


@router.post("/auth/logout", auth=django_auth)
def logout_view(request):
    require_csrf(request)
    logout(request)
    return {"ok": True}
