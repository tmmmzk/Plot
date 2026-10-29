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
from .csrf import require_csrf
from .field_errors import FieldError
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


class UnknownPasskey(HttpError):
    """A passkey Plot holds no record of, such as one deleted here but still kept by a password manager."""

    def __init__(self) -> None:
        super().__init__(401, "등록된 패스키를 찾을 수 없습니다")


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
        raise HttpError(403, "보안 인증이 필요합니다")


def webauthn_context(request) -> tuple[str, str]:
    request_origin = f"{request.scheme}://{request.get_host()}"
    host = urlsplit(f"//{request.get_host()}").hostname or ""
    rp_id = settings.PLOT_WEBAUTHN_RP_ID or host
    origin = settings.PLOT_WEBAUTHN_ORIGIN or request_origin
    if not rp_id or not origin:
        raise HttpError(500, "패스키 도메인 설정이 올바르지 않습니다")
    return rp_id, origin


def qr_code_data_url(value: str) -> str:
    output = io.BytesIO()
    qrcode.make(value).save(output, format="PNG")
    return f"data:image/png;base64,{base64.b64encode(output.getvalue()).decode('ascii')}"


def credential_id_from_payload(credential: dict[str, Any]) -> bytes:
    encoded = credential.get("rawId") or credential.get("id")
    if not isinstance(encoded, str) or not encoded:
        raise HttpError(400, "패스키 응답이 올바르지 않습니다")
    try:
        return base64url_to_bytes(encoded)
    except (TypeError, ValueError) as exc:
        raise HttpError(400, "패스키 식별자가 올바르지 않습니다") from exc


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
        raise HttpError(400, "현재 비밀번호를 입력해 주세요")
    if totp_enabled and not code:
        raise HttpError(400, "현재 비밀번호와 2단계 인증 코드를 모두 입력해 주세요")

    attempt_key = login_attempt_key(request, f"security-sudo:{request.user.pk}")
    if login_is_limited(attempt_key):
        raise HttpError(429, "확인 시도가 너무 많습니다. 잠시 후 다시 시도해 주세요")

    if not request.user.check_password(password):
        record_failed_login(attempt_key)
        raise HttpError(400, "인증 정보가 올바르지 않습니다")

    if totp_enabled:
        verification = verify_second_factor(request.user, code)
        if not verification.valid:
            record_failed_login(attempt_key)
        if verification.reused_totp:
            raise HttpError(409, "이미 사용한 인증 코드입니다. 새 코드가 생성되면 다시 시도해 주세요.")
        if not verification.valid:
            raise HttpError(400, "인증 정보가 올바르지 않습니다")

    clear_failed_logins(attempt_key)
    activate_security_sudo(request)
    return security_payload(request)


@router.post("/auth/security/sudo/passkeys/options", auth=django_auth)
def security_sudo_passkey_options(request):
    require_csrf(request)
    passkeys = list(request.user.plot_passkeys.all())
    if not passkeys:
        raise HttpError(400, "보안 인증에 사용할 패스키가 없습니다")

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
        raise HttpError(429, "확인 시도가 너무 많습니다. 잠시 후 다시 시도해 주세요")

    pending = get_timed_session_value(request, PASSKEY_SUDO_SESSION_KEY, consume=True)
    if pending is None or pending.get("user_id") != request.user.pk:
        raise HttpError(400, "패스키 인증 시간이 만료되었습니다. 다시 시도해 주세요")
    allowed_passkey_ids = pending.get("allowed_passkey_ids")
    if not isinstance(allowed_passkey_ids, list) or not all(isinstance(value, int) for value in allowed_passkey_ids):
        raise HttpError(400, "패스키 인증 정보가 올바르지 않습니다")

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
            raise HttpError(400, "이 작업에 사용할 수 없는 패스키입니다")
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
            raise HttpError(400, "패스키를 확인하지 못했습니다") from exc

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
        raise HttpError(409, "2단계 인증이 이미 설정되어 있습니다")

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
        raise HttpError(400, "2단계 인증 설정 시간이 만료되었습니다. 다시 시작해 주세요")
    secret = decrypt_secret(str(pending.get("secret") or ""))
    code = normalize_security_code(payload.code)
    matched_timecode = matching_totp_timecode(secret, code, at_time=timezone.now())
    if matched_timecode is None:
        raise FieldError(400, "인증 코드가 올바르지 않습니다", "code")

    recovery_codes, recovery_hashes = make_recovery_codes()
    with transaction.atomic():
        security = UserSecurity.objects.select_for_update().get(user=request.user)
        if security.totp_enabled:
            raise HttpError(409, "2단계 인증이 이미 설정되어 있습니다")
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
        raise HttpError(400, "패스키 등록 시간이 만료되었습니다. 다시 시도해 주세요")
    name = payload.name.strip() or "내 패스키"
    if len(name) > 80:
        raise HttpError(400, "패스키 이름은 80자 이하로 입력해 주세요")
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
        raise HttpError(400, "패스키 등록을 확인하지 못했습니다") from exc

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
        raise HttpError(409, "이미 등록된 패스키입니다") from exc
    return passkey_payload(passkey)


@router.delete("/auth/security/passkeys/{passkey_id}", response=SecurityStatusOut, auth=django_auth)
def delete_passkey(request, passkey_id: int):
    require_csrf(request)
    require_security_sudo(request)
    deleted, _ = PasskeyCredential.objects.filter(id=passkey_id, user=request.user).delete()
    if not deleted:
        raise HttpError(404, "패스키를 찾을 수 없습니다")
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
        raise HttpError(400, "패스키 로그인 시간이 만료되었습니다. 다시 시도해 주세요")
    credential_id = credential_id_from_payload(payload.credential)
    with transaction.atomic():
        passkey = (
            PasskeyCredential.objects.select_for_update()
            .select_related("user")
            .filter(credential_id=credential_id)
            .first()
        )
        if passkey is None:
            raise UnknownPasskey()
        if not passkey.user.is_active:
            raise HttpError(401, "등록된 패스키를 찾을 수 없습니다")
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
            raise HttpError(401, "패스키를 확인하지 못했습니다") from exc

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
        raise HttpError(400, "로그인 인증 시간이 만료되었습니다. 다시 로그인해 주세요")
    user = User.objects.filter(pk=pending.get("user_id"), is_active=True).first()
    if user is None:
        request.session.pop(PENDING_TWO_FACTOR_SESSION_KEY, None)
        raise HttpError(401, "로그인 정보를 확인할 수 없습니다")
    attempt_key = login_attempt_key(request, user.email or user.get_username())
    if login_is_limited(attempt_key):
        raise HttpError(429, "로그인 시도가 너무 많습니다. 잠시 후 다시 시도해 주세요")
    verification = verify_second_factor(user, payload.code)
    if verification.reused_totp:
        raise HttpError(409, "이미 사용한 인증 코드입니다. 새 코드가 생성되면 다시 시도해 주세요.")
    if not verification.valid:
        record_failed_login(attempt_key)
        raise HttpError(401, "인증 코드 또는 복구 코드가 올바르지 않습니다")
    clear_failed_logins(attempt_key)
    request.session.pop(PENDING_TWO_FACTOR_SESSION_KEY, None)
    login(request, user, backend="django.contrib.auth.backends.ModelBackend")
    return {**user_payload(user), "used_recovery_code": verification.used_recovery_code}
