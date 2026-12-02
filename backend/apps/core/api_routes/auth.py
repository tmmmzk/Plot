from django.conf import settings
from django.contrib.auth import authenticate, get_user_model, login, logout
from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError
from django.db import IntegrityError, transaction
from ninja.security import django_auth

from ..api_common import email_is_taken, normalize_email, user_payload
from ..account_validation import password_error, username_error
from ..api_errors import ApiError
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
        raise ApiError(400, "username_required")
    try:
        User._meta.get_field("username").run_validators(username)
    except ValidationError as exc:
        raise username_error(exc) from exc
    try:
        # The account to be, so the password is also checked against its name and email as everywhere else.
        validate_password(payload.password, user=User(username=username, email=email))
    except ValidationError as exc:
        raise password_error(exc) from exc

    try:
        with transaction.atomic():
            lock_registration_bootstrap()
            is_first_user = not User.objects.exists()
            if not is_first_user and not settings.PLOT_ALLOW_REGISTRATION:
                raise ApiError(403, "registration_closed")
            if User.objects.filter(username__iexact=username).exists():
                raise ApiError(409, "username_taken")
            if email_is_taken(email):
                raise ApiError(409, "email_taken")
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
        raise ApiError(409, "username_or_email_taken") from exc
    login(request, user)
    return user_payload(user)


@router.post("/auth/login", auth=None, operation_id="apps_core_api_login_view")
def login_view(request, payload: LoginIn):
    require_csrf(request)
    email = payload.email.strip().lower()
    legacy_identifier = payload.username.strip()
    identifier = email or legacy_identifier
    if len(identifier) > LOGIN_IDENTIFIER_MAX_LENGTH:
        raise ApiError(400, "login_identifier_too_long", max_length=LOGIN_IDENTIFIER_MAX_LENGTH)
    if len(payload.password) > LOGIN_PASSWORD_MAX_LENGTH:
        raise ApiError(400, "password_too_long", max_length=LOGIN_PASSWORD_MAX_LENGTH)
    attempt_key, ip_attempt_key, limited = reserve_login_attempt(request, identifier)
    if limited:
        raise ApiError(429, "too_many_login_attempts")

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
        raise ApiError(401, "login_failed")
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
