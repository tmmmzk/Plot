"""The accounts an admin manages: listing, adding, changing and resetting their passwords."""

import logging

from django.db import IntegrityError, transaction
from ninja.security import django_auth

from ..admin_common import (
    User,
    locked_actor,
    locked_target,
    managed_user_payload,
    managed_user_role,
    require_admin,
    validate_new_password,
    validate_username,
)
from ..api_common import email_is_taken, normalize_email
from ..api_errors import ApiError
from ..api_schemas import ManagedUserCreateIn, ManagedUserOut, ManagedUserPasswordResetIn, ManagedUserUpdateIn
from ..csrf import require_csrf
from ..models import UserPreferences, UserSecurity
from .router import admin_router as router

logger = logging.getLogger(__name__)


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
        raise ApiError(400, "role_invalid")

    candidate = User(username=username, email=email)
    validate_new_password(payload.password, candidate, "password")

    try:
        with transaction.atomic():
            actor = locked_actor(request, payload.current_password)
            if payload.role == "admin" and not actor.is_superuser:
                raise ApiError(403, "admin_grant_owner_only")
            if User.objects.filter(username__iexact=username).exists():
                raise ApiError(409, "username_taken", field="username")
            if email_is_taken(email):
                raise ApiError(409, "email_taken", field="email")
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
        raise ApiError(409, "username_or_email_taken") from exc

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
        raise ApiError(400, "user_update_empty")
    if payload.role is not None and payload.role not in {"user", "admin"}:
        raise ApiError(400, "role_invalid")

    with transaction.atomic():
        actor = locked_actor(request, payload.current_password)
        target = locked_target(actor, user_id)
        update_fields: list[str] = []

        if payload.role is not None:
            if not actor.is_superuser:
                raise ApiError(403, "role_change_owner_only")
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
