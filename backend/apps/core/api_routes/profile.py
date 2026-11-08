from django.contrib.auth import get_user_model, update_session_auth_hash
from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError
from django.db import IntegrityError, transaction
from ninja.security import django_auth

from ..account_validation import password_error, username_error
from ..api_common import email_is_taken, normalize_email, user_payload
from ..api_errors import ApiError
from ..csrf import require_csrf
from ..api_schemas import PasswordChangeIn, ProfileUpdateIn, UserOut
from ..security import clear_security_sudo, security_sudo_expires_at
from .router import router

User = get_user_model()


@router.get("/auth/me", response=UserOut, auth=django_auth, operation_id="apps_core_api_me")
def me(request):
    return user_payload(request.user)


@router.patch("/auth/profile", response=UserOut, auth=django_auth, operation_id="apps_core_api_update_profile")
def update_profile(request, payload: ProfileUpdateIn):
    require_csrf(request)
    payload_data = payload.dict(exclude_unset=True)
    if not payload_data:
        raise ApiError(400, "username_or_email_required")

    update_fields: list[str] = []
    if "username" in payload_data:
        username = (payload_data["username"] or "").strip()
        if not username:
            raise ApiError(400, "username_required", field="username")
        try:
            User._meta.get_field("username").run_validators(username)
        except ValidationError as exc:
            raise username_error(exc, "username") from exc
        if User.objects.filter(username__iexact=username).exclude(id=request.user.id).exists():
            raise ApiError(409, "username_taken", field="username")
        request.user.username = username
        update_fields.append("username")

    if "email" in payload_data:
        email = normalize_email(payload_data["email"])
        email_changed = email != (request.user.email or "").strip().lower()
        if email_changed and security_sudo_expires_at(request) is None:
            raise ApiError(403, "email_change_reauth_required")
        if email_is_taken(email, excluding_user_id=request.user.id):
            raise ApiError(409, "email_taken", field="email")
        request.user.email = email
        update_fields.append("email")

    try:
        with transaction.atomic():
            request.user.save(update_fields=update_fields)
    except IntegrityError as exc:
        raise ApiError(409, "username_or_email_taken") from exc
    return user_payload(request.user)


@router.post("/auth/change-password", auth=django_auth, operation_id="apps_core_api_change_password")
def change_password(request, payload: PasswordChangeIn):
    require_csrf(request)
    if not request.user.check_password(payload.current_password):
        raise ApiError(400, "current_password_incorrect", field="current_password")
    try:
        validate_password(payload.new_password, user=request.user)
    except ValidationError as exc:
        raise password_error(exc, "new_password") from exc
    request.user.set_password(payload.new_password)
    request.user.save(update_fields=["password"])
    update_session_auth_hash(request, request.user)
    clear_security_sudo(request)
    return {"ok": True}
