import hashlib
import logging
from datetime import datetime

from django.contrib.auth import get_user_model
from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError
from django.db import IntegrityError, transaction
from ninja import Router, Schema
from ninja.errors import HttpError
from ninja.security import django_auth

from .api import (
    clear_failed_logins,
    email_is_taken,
    login_is_limited,
    normalize_email,
    record_failed_login,
    require_csrf,
)
from .models import UserSecurity


router = Router(tags=["admin"])
User = get_user_model()
logger = logging.getLogger(__name__)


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
        raise HttpError(400, "현재 관리자 비밀번호가 올바르지 않습니다")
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
        raise HttpError(400, "사용자 이름을 입력해 주세요")
    try:
        User._meta.get_field("username").run_validators(normalized)
    except ValidationError as exc:
        raise HttpError(400, " ".join(exc.messages)) from exc
    return normalized


def validate_new_password(password: str, user) -> None:
    try:
        validate_password(password, user=user)
    except ValidationError as exc:
        raise HttpError(400, "\n".join(exc.messages)) from exc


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
    validate_new_password(payload.password, candidate)

    try:
        with transaction.atomic():
            actor = locked_actor(request, payload.current_password)
            if payload.role == "admin" and not actor.is_superuser:
                raise HttpError(403, "관리자 지정은 소유자만 할 수 있습니다")
            if User.objects.filter(username__iexact=username).exists():
                raise HttpError(409, "이미 사용 중인 사용자 이름입니다")
            if email_is_taken(email):
                raise HttpError(409, "이미 등록된 이메일입니다")
            user = User.objects.create_user(
                username=username,
                email=email,
                password=payload.password,
                is_active=True,
                is_staff=payload.role == "admin",
                is_superuser=False,
            )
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
        validate_new_password(payload.new_password, target)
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
