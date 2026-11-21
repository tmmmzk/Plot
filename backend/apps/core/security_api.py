import base64
import io
import logging
from datetime import datetime
from typing import Any
from urllib.parse import urlsplit

import pyotp
import qrcode
from django.conf import settings
from django.contrib.auth import get_user_model, login
from django.db import IntegrityError, transaction
from django.utils import timezone
from ninja import Router, Schema
from ninja.errors import HttpError
from ninja.security import django_auth
from webauthn import (
    base64url_to_bytes,
    generate_authentication_options,
    generate_registration_options,
    options_to_json,
    verify_authentication_response,
    verify_registration_response,
)
from webauthn.helpers import bytes_to_base64url
from webauthn.helpers.exceptions import InvalidAuthenticationResponse, InvalidRegistrationResponse
from webauthn.helpers.structs import (
    AuthenticatorSelectionCriteria,
    PublicKeyCredentialDescriptor,
    ResidentKeyRequirement,
    UserVerificationRequirement,
)

from .api_common import user_payload
from .api_errors import ApiError
from .csrf import require_csrf
from .login_service import (
    clear_failed_logins,
    login_attempt_key,
    login_is_limited,
    record_failed_login,
)
from .models import PasskeyCredential, UserSecurity, get_user_security
from .security import (
    PASSKEY_LOGIN_SESSION_KEY,
    PASSKEY_REGISTRATION_SESSION_KEY,
    PASSKEY_SUDO_SESSION_KEY,
    PENDING_TOTP_SETUP_SESSION_KEY,
    PENDING_TWO_FACTOR_SESSION_KEY,
    activate_security_sudo,
    challenge_payload,
    decrypt_secret,
    encode_challenge,
    encrypt_secret,
    get_timed_session_value,
    make_recovery_codes,
    matching_totp_timecode,
    normalize_security_code,
    put_timed_session_value,
    security_sudo_expires_at,
    verify_second_factor,
)


router = Router(tags=["security"])
User = get_user_model()
logger = logging.getLogger(__name__)


class SecuritySudoIn(Schema):
    current_password: str = ""
    code: str = ""


class CodeIn(Schema):
    code: str


class PasskeyRegistrationIn(Schema):
    name: str = ""
    credential: dict[str, Any]


class PasskeyAuthenticationIn(Schema):
    credential: dict[str, Any]


class PasskeyOut(Schema):
    id: int
    credential_id: str
    name: str
    created_at: datetime
    last_used_at: datetime | None
    backed_up: bool


class SecurityStatusOut(Schema):
    totp_enabled: bool
    recovery_codes_remaining: int
    passkeys: list[PasskeyOut]
    passkey_rp_id: str | None
    passkey_user_id: str | None
    sudo_mode_expires_at: datetime | None


def passkey_payload(passkey: PasskeyCredential) -> dict[str, Any]:
    return {
        "id": passkey.id,
        "credential_id": bytes_to_base64url(bytes(passkey.credential_id)),
        "name": passkey.name,
        "created_at": passkey.created_at,
        "last_used_at": passkey.last_used_at,
        "backed_up": passkey.backed_up,
    }


def security_payload(request) -> dict[str, Any]:
    user = request.user
    security = UserSecurity.objects.filter(user=user).first()
    # What the browser needs to tell a password manager which of this user's passkeys still count.
    try:
        rp_id, _ = webauthn_context(request)
    except HttpError:
        rp_id = None
    return {
        "totp_enabled": bool(security and security.totp_enabled),
        "recovery_codes_remaining": len(security.recovery_code_hashes) if security and security.totp_enabled else 0,
        "passkeys": [passkey_payload(passkey) for passkey in user.plot_passkeys.all()],
        "passkey_rp_id": rp_id,
        "passkey_user_id": bytes_to_base64url(bytes.fromhex(security.webauthn_user_handle)) if security else None,
        "sudo_mode_expires_at": security_sudo_expires_at(request),
    }


def require_security_sudo(request) -> None:
    if security_sudo_expires_at(request) is None:
        raise ApiError(403, "reauth_required")


def webauthn_context(request) -> tuple[str, str]:
    request_origin = f"{request.scheme}://{request.get_host()}"
    host = urlsplit(f"//{request.get_host()}").hostname or ""
    rp_id = settings.PLOT_WEBAUTHN_RP_ID or host
    origin = settings.PLOT_WEBAUTHN_ORIGIN or request_origin
    if not rp_id or not origin:
        raise ApiError(500, "passkey_domain_misconfigured")
    return rp_id, origin


def qr_code_data_url(value: str) -> str:
    output = io.BytesIO()
    qrcode.make(value).save(output, format="PNG")
    return f"data:image/png;base64,{base64.b64encode(output.getvalue()).decode('ascii')}"


def credential_id_from_payload(credential: dict[str, Any]) -> bytes:
    encoded = credential.get("rawId") or credential.get("id")
    if not isinstance(encoded, str) or not encoded:
        raise ApiError(400, "passkey_response_invalid")
    try:
        return base64url_to_bytes(encoded)
    except (TypeError, ValueError) as exc:
        raise ApiError(400, "passkey_id_invalid") from exc


@router.get("/auth/security", response=SecurityStatusOut, auth=django_auth)
def security_status(request):
    return security_payload(request)


@router.post("/auth/security/sudo", response=SecurityStatusOut, auth=django_auth)
def enter_security_sudo(request, payload: SecuritySudoIn):
    require_csrf(request)
    password = payload.current_password
    code = payload.code.strip()
    security = UserSecurity.objects.filter(user=request.user).first()
    totp_enabled = bool(security and security.totp_enabled)
    if not password:
        raise ApiError(400, "current_password_required")
    if totp_enabled and not code:
        raise ApiError(400, "password_and_code_required")

    attempt_key = login_attempt_key(request, f"security-sudo:{request.user.pk}")
    if login_is_limited(attempt_key):
        raise ApiError(429, "too_many_attempts")

    if not request.user.check_password(password):
        record_failed_login(attempt_key)
        raise ApiError(400, "credentials_invalid")

    if totp_enabled:
        verification = verify_second_factor(request.user, code)
        if not verification.valid:
            record_failed_login(attempt_key)
        if verification.reused_totp:
            raise ApiError(409, "code_already_used")
        if not verification.valid:
            raise ApiError(400, "credentials_invalid")

    clear_failed_logins(attempt_key)
    activate_security_sudo(request)
    return security_payload(request)


@router.post("/auth/security/sudo/passkeys/options", auth=django_auth)
def security_sudo_passkey_options(request):
    require_csrf(request)
    passkeys = list(request.user.plot_passkeys.all())
    if not passkeys:
        raise ApiError(400, "no_passkey_for_reauth")

    rp_id, origin = webauthn_context(request)
    options = generate_authentication_options(
        rp_id=rp_id,
        allow_credentials=[
            PublicKeyCredentialDescriptor(id=bytes(passkey.credential_id)) for passkey in passkeys
        ],
        user_verification=UserVerificationRequirement.REQUIRED,
    )
    put_timed_session_value(
        request,
        PASSKEY_SUDO_SESSION_KEY,
        {
            "user_id": request.user.pk,
            "challenge": encode_challenge(options.challenge),
            "rp_id": rp_id,
            "origin": origin,
            "allowed_passkey_ids": [passkey.id for passkey in passkeys],
        },
    )
    return challenge_payload(options_to_json(options))


@router.post("/auth/security/sudo/passkeys", response=SecurityStatusOut, auth=django_auth)
def enter_security_sudo_with_passkey(request, payload: PasskeyAuthenticationIn):
    require_csrf(request)
    attempt_key = login_attempt_key(request, f"security-sudo:{request.user.pk}")
    if login_is_limited(attempt_key):
        raise ApiError(429, "too_many_attempts")

    pending = get_timed_session_value(request, PASSKEY_SUDO_SESSION_KEY, consume=True)
    if pending is None or pending.get("user_id") != request.user.pk:
        raise ApiError(400, "passkey_challenge_expired")
    allowed_passkey_ids = pending.get("allowed_passkey_ids")
    if not isinstance(allowed_passkey_ids, list) or not all(isinstance(value, int) for value in allowed_passkey_ids):
        raise ApiError(400, "passkey_challenge_invalid")

    try:
        credential_id = credential_id_from_payload(payload.credential)
    except HttpError:
        record_failed_login(attempt_key)
        raise

    with transaction.atomic():
        passkey = (
            PasskeyCredential.objects.select_for_update()
            .filter(
                id__in=allowed_passkey_ids,
                user=request.user,
                credential_id=credential_id,
            )
            .first()
        )
        if passkey is None:
            record_failed_login(attempt_key)
            raise ApiError(400, "passkey_not_allowed")
        try:
            verification = verify_authentication_response(
                credential=payload.credential,
                expected_challenge=base64url_to_bytes(str(pending["challenge"])),
                expected_rp_id=str(pending["rp_id"]),
                expected_origin=str(pending["origin"]),
                credential_public_key=bytes(passkey.public_key),
                credential_current_sign_count=passkey.sign_count,
                require_user_verification=True,
            )
        except (InvalidAuthenticationResponse, KeyError, TypeError, ValueError) as exc:
            record_failed_login(attempt_key)
            raise ApiError(400, "passkey_verification_failed") from exc

        passkey.sign_count = verification.new_sign_count
        passkey.device_type = getattr(verification.credential_device_type, "value", str(verification.credential_device_type))
        passkey.backed_up = verification.credential_backed_up
        passkey.last_used_at = timezone.now()
        passkey.save(update_fields=["sign_count", "device_type", "backed_up", "last_used_at"])

    clear_failed_logins(attempt_key)
    activate_security_sudo(request)
    return security_payload(request)


@router.post("/auth/security/totp/setup", auth=django_auth)
def start_totp_setup(request):
    require_csrf(request)
    require_security_sudo(request)
    security = get_user_security(request.user)
    if security.totp_enabled:
        raise ApiError(409, "two_factor_already_enabled")

    secret = pyotp.random_base32()
    label = request.user.email or request.user.get_username()
    provisioning_uri = pyotp.TOTP(secret).provisioning_uri(
        name=label,
        issuer_name=settings.PLOT_WEBAUTHN_RP_NAME,
    )
    put_timed_session_value(
        request,
        PENDING_TOTP_SETUP_SESSION_KEY,
        {"secret": encrypt_secret(secret)},
    )
    return {
        "secret": secret,
        "provisioning_uri": provisioning_uri,
        "qr_code_data_url": qr_code_data_url(provisioning_uri),
    }


@router.post("/auth/security/totp/confirm", auth=django_auth)
def confirm_totp_setup(request, payload: CodeIn):
    require_csrf(request)
    require_security_sudo(request)
    pending = get_timed_session_value(request, PENDING_TOTP_SETUP_SESSION_KEY)
    if pending is None:
        raise ApiError(400, "two_factor_setup_expired")
    secret = decrypt_secret(str(pending.get("secret") or ""))
    code = normalize_security_code(payload.code)
    matched_timecode = matching_totp_timecode(secret, code, at_time=timezone.now())
    if matched_timecode is None:
        raise ApiError(400, "two_factor_code_invalid", field="code")

    recovery_codes, recovery_hashes = make_recovery_codes()
    with transaction.atomic():
        security = UserSecurity.objects.select_for_update().get(user=request.user)
        if security.totp_enabled:
            raise ApiError(409, "two_factor_already_enabled")
        security.totp_secret_encrypted = encrypt_secret(secret)
        security.totp_confirmed_at = timezone.now()
        security.totp_last_used_timecode = matched_timecode
        security.recovery_code_hashes = recovery_hashes
        security.save()
    request.session.pop(PENDING_TOTP_SETUP_SESSION_KEY, None)
    return {"recovery_codes": recovery_codes}


@router.post("/auth/security/totp/disable", response=SecurityStatusOut, auth=django_auth)
def disable_totp(request):
    require_csrf(request)
    require_security_sudo(request)
    security = get_user_security(request.user)
    security.totp_secret_encrypted = ""
    security.totp_confirmed_at = None
    security.totp_last_used_timecode = -1
    security.recovery_code_hashes = []
    security.save()
    return security_payload(request)


@router.post("/auth/security/totp/recovery-codes", auth=django_auth)
def regenerate_recovery_codes(request):
    require_csrf(request)
    require_security_sudo(request)
    recovery_codes, recovery_hashes = make_recovery_codes()
    security = get_user_security(request.user)
    security.recovery_code_hashes = recovery_hashes
    security.save(update_fields=["recovery_code_hashes", "updated_at"])
    return {"recovery_codes": recovery_codes}


@router.post("/auth/security/passkeys/register/options", auth=django_auth)
def passkey_registration_options(request):
    require_csrf(request)
    require_security_sudo(request)
    security = get_user_security(request.user)
    rp_id, origin = webauthn_context(request)
    passkeys = list(request.user.plot_passkeys.all())
    options = generate_registration_options(
        rp_id=rp_id,
        rp_name=settings.PLOT_WEBAUTHN_RP_NAME,
        user_id=bytes.fromhex(security.webauthn_user_handle),
        user_name=request.user.email or request.user.get_username(),
        user_display_name=request.user.get_username(),
        exclude_credentials=[
            PublicKeyCredentialDescriptor(id=bytes(passkey.credential_id)) for passkey in passkeys
        ],
        authenticator_selection=AuthenticatorSelectionCriteria(
            resident_key=ResidentKeyRequirement.REQUIRED,
            user_verification=UserVerificationRequirement.REQUIRED,
        ),
    )
    put_timed_session_value(
        request,
        PASSKEY_REGISTRATION_SESSION_KEY,
        {"challenge": encode_challenge(options.challenge), "rp_id": rp_id, "origin": origin},
    )
    return challenge_payload(options_to_json(options))


@router.post("/auth/security/passkeys/register", auth=django_auth)
def register_passkey(request, payload: PasskeyRegistrationIn):
    require_csrf(request)
    require_security_sudo(request)
    pending = get_timed_session_value(request, PASSKEY_REGISTRATION_SESSION_KEY, consume=True)
    if pending is None:
        raise ApiError(400, "passkey_registration_expired")
    # An unnamed passkey keeps no name; the screen names it in its language.
    name = payload.name.strip()
    if len(name) > 80:
        raise ApiError(400, "passkey_name_too_long", max_length=80)
    try:
        verification = verify_registration_response(
            credential=payload.credential,
            expected_challenge=base64url_to_bytes(str(pending["challenge"])),
            expected_rp_id=str(pending["rp_id"]),
            expected_origin=str(pending["origin"]),
            require_user_verification=True,
        )
    except (InvalidRegistrationResponse, KeyError, TypeError, ValueError) as exc:
        logger.warning("Passkey registration refused: %s", exc)
        raise ApiError(400, "passkey_registration_failed") from exc

    response = payload.credential.get("response")
    transports = response.get("transports", []) if isinstance(response, dict) else []
    try:
        passkey = PasskeyCredential.objects.create(
            user=request.user,
            credential_id=verification.credential_id,
            public_key=verification.credential_public_key,
            sign_count=verification.sign_count,
            name=name,
            transports=[str(value) for value in transports if isinstance(value, str)],
            device_type=getattr(verification.credential_device_type, "value", str(verification.credential_device_type)),
            backed_up=verification.credential_backed_up,
        )
    except IntegrityError as exc:
        raise ApiError(409, "passkey_already_registered") from exc
    return passkey_payload(passkey)


@router.delete("/auth/security/passkeys/{passkey_id}", response=SecurityStatusOut, auth=django_auth)
def delete_passkey(request, passkey_id: int):
    require_csrf(request)
    require_security_sudo(request)
    deleted, _ = PasskeyCredential.objects.filter(id=passkey_id, user=request.user).delete()
    if not deleted:
        raise ApiError(404, "passkey_not_found")
    return security_payload(request)


@router.post("/auth/passkeys/login/options", auth=None)
def passkey_login_options(request):
    require_csrf(request)
    rp_id, origin = webauthn_context(request)
    options = generate_authentication_options(
        rp_id=rp_id,
        user_verification=UserVerificationRequirement.REQUIRED,
    )
    put_timed_session_value(
        request,
        PASSKEY_LOGIN_SESSION_KEY,
        {"challenge": encode_challenge(options.challenge), "rp_id": rp_id, "origin": origin},
    )
    return challenge_payload(options_to_json(options))


@router.post("/auth/passkeys/login", auth=None)
def passkey_login(request, payload: PasskeyAuthenticationIn):
    require_csrf(request)
    pending = get_timed_session_value(request, PASSKEY_LOGIN_SESSION_KEY, consume=True)
    if pending is None:
        raise ApiError(400, "passkey_login_expired")
    credential_id = credential_id_from_payload(payload.credential)
    with transaction.atomic():
        passkey = (
            PasskeyCredential.objects.select_for_update()
            .select_related("user")
            .filter(credential_id=credential_id)
            .first()
        )
        if passkey is None:
            # The code lets the browser tell the password manager to drop the passkey.
            raise ApiError(401, "unknown_passkey")
        if not passkey.user.is_active:
            raise ApiError(401, "passkey_account_inactive")
        try:
            verification = verify_authentication_response(
                credential=payload.credential,
                expected_challenge=base64url_to_bytes(str(pending["challenge"])),
                expected_rp_id=str(pending["rp_id"]),
                expected_origin=str(pending["origin"]),
                credential_public_key=bytes(passkey.public_key),
                credential_current_sign_count=passkey.sign_count,
                require_user_verification=True,
            )
        except (InvalidAuthenticationResponse, KeyError, TypeError, ValueError) as exc:
            raise ApiError(401, "passkey_verification_failed") from exc

        passkey.sign_count = verification.new_sign_count
        passkey.device_type = getattr(verification.credential_device_type, "value", str(verification.credential_device_type))
        passkey.backed_up = verification.credential_backed_up
        passkey.last_used_at = timezone.now()
        passkey.save(update_fields=["sign_count", "device_type", "backed_up", "last_used_at"])
    request.session.pop(PENDING_TWO_FACTOR_SESSION_KEY, None)
    login(request, passkey.user, backend="django.contrib.auth.backends.ModelBackend")
    return user_payload(passkey.user)


@router.post("/auth/two-factor", auth=None)
def complete_two_factor_login(request, payload: CodeIn):
    require_csrf(request)
    pending = get_timed_session_value(request, PENDING_TWO_FACTOR_SESSION_KEY)
    if pending is None:
        raise ApiError(400, "login_challenge_expired")
    user = User.objects.filter(pk=pending.get("user_id"), is_active=True).first()
    if user is None:
        request.session.pop(PENDING_TWO_FACTOR_SESSION_KEY, None)
        raise ApiError(401, "login_challenge_invalid")
    attempt_key = login_attempt_key(request, user.email or user.get_username())
    if login_is_limited(attempt_key):
        raise ApiError(429, "too_many_login_attempts")
    verification = verify_second_factor(user, payload.code)
    if verification.reused_totp:
        raise ApiError(409, "code_already_used")
    if not verification.valid:
        record_failed_login(attempt_key)
        raise ApiError(401, "two_factor_code_incorrect")
    clear_failed_logins(attempt_key)
    request.session.pop(PENDING_TWO_FACTOR_SESSION_KEY, None)
    login(request, user, backend="django.contrib.auth.backends.ModelBackend")
    return {**user_payload(user), "used_recovery_code": verification.used_recovery_code}
