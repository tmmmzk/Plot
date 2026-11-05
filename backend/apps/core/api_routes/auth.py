from django.conf import settings
from django.contrib.auth import authenticate, get_user_model, login, logout
from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError
from django.db import IntegrityError, transaction
from ninja.errors import HttpError
from ninja.security import django_auth

from ..api_common import email_is_taken, normalize_email, user_payload
from ..csrf import require_csrf
from ..api_schemas import LoginIn, RegisterIn, UserOut
from ..login_service import (
    clear_failed_logins, lock_registration_bootstrap, refresh_login_attempt,
    release_login_attempt, reserve_login_attempt,
)
from ..models import UserPreferences
from ..security import begin_two_factor_login, totp_is_enabled
from .router import router

User = get_user_model()
LOGIN_IDENTIFIER_MAX_LENGTH = max(
    User._meta.get_field("email").max_length or 254,
    User._meta.get_field("username").max_length or 150,
)
LOGIN_PASSWORD_MAX_LENGTH = 128


@router.post("/auth/register", response=UserOut, auth=None, operation_id="apps_core_api_register")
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
            language = payload.language if payload.language in UserPreferences.Language.values else UserPreferences.Language.KOREAN
            UserPreferences.objects.create(user=user, language=language)
    except IntegrityError as exc:
        raise HttpError(409, "이미 사용 중인 사용자 이름 또는 이메일입니다") from exc
    login(request, user)
    return user_payload(user)


@router.post("/auth/login", auth=None, operation_id="apps_core_api_login_view")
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


@router.post("/auth/logout", auth=django_auth, operation_id="apps_core_api_logout_view")
def logout_view(request):
    require_csrf(request)
    logout(request)
    return {"ok": True}
