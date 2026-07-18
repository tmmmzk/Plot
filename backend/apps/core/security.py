import base64
import hashlib
import json
import secrets
from dataclasses import dataclass
from datetime import datetime, timezone as datetime_timezone
from enum import Enum
from typing import Any

import pyotp
from cryptography.fernet import Fernet, InvalidToken
from django.conf import settings
from django.contrib.auth.hashers import check_password, make_password
from django.db import transaction
from django.utils import timezone

from .models import UserSecurity


PENDING_TWO_FACTOR_SESSION_KEY = "plot_pending_two_factor"
PENDING_TOTP_SETUP_SESSION_KEY = "plot_pending_totp_setup"
PASSKEY_REGISTRATION_SESSION_KEY = "plot_passkey_registration"
PASSKEY_LOGIN_SESSION_KEY = "plot_passkey_login"
PASSKEY_SUDO_SESSION_KEY = "plot_passkey_sudo"
SECURITY_SUDO_SESSION_KEY = "plot_security_sudo"
RECOVERY_CODE_COUNT = 8
SECURITY_SUDO_SECONDS = 300


class TotpVerificationResult(str, Enum):
    VALID = "valid"
    REUSED = "reused"
    INVALID = "invalid"


@dataclass(frozen=True)
class SecondFactorVerification:
    valid: bool
    used_recovery_code: bool = False
    reused_totp: bool = False


def _fernet() -> Fernet:
    digest = hashlib.sha256(settings.PLOT_CREDENTIAL_SECRET.encode("utf-8")).digest()
    return Fernet(base64.urlsafe_b64encode(digest))


def encrypt_secret(secret: str) -> str:
    return _fernet().encrypt(secret.encode("utf-8")).decode("ascii")


def decrypt_secret(value: str) -> str:
    try:
        return _fernet().decrypt(value.encode("ascii")).decode("utf-8")
    except (InvalidToken, ValueError, UnicodeDecodeError):
        return ""


def make_recovery_codes() -> tuple[list[str], list[str]]:
    raw_codes = [secrets.token_hex(5).upper() for _ in range(RECOVERY_CODE_COUNT)]
    codes = [f"{code[:5]}-{code[5:]}" for code in raw_codes]
    return codes, [make_password(code) for code in raw_codes]


def normalize_security_code(value: str) -> str:
    return "".join(character for character in value.upper() if character.isalnum())


def totp_is_enabled(user) -> bool:
    try:
        return user.plot_security.totp_enabled
    except UserSecurity.DoesNotExist:
        return False


def begin_two_factor_login(request, user) -> None:
    request.session.cycle_key()
    request.session[PENDING_TWO_FACTOR_SESSION_KEY] = {
        "user_id": user.pk,
        "issued_at": int(timezone.now().timestamp()),
    }


def get_timed_session_value(
    request,
    key: str,
    *,
    consume: bool = False,
    max_age_seconds: int | None = None,
) -> dict[str, Any] | None:
    value = request.session.get(key)
    if not isinstance(value, dict):
        return None
    try:
        issued_at = int(value["issued_at"])
    except (KeyError, TypeError, ValueError):
        request.session.pop(key, None)
        return None
    age = int(timezone.now().timestamp()) - issued_at
    max_age = settings.PLOT_AUTH_CHALLENGE_SECONDS if max_age_seconds is None else max_age_seconds
    if age < 0 or age > max_age:
        request.session.pop(key, None)
        return None
    if consume:
        request.session.pop(key, None)
    return value


def matching_totp_timecode(secret: str, code: str, *, at_time: datetime | None = None) -> int | None:
    normalized = normalize_security_code(code)
    if not secret or len(normalized) != 6 or not normalized.isdigit():
        return None

    totp = pyotp.TOTP(secret)
    reference_time = at_time or datetime.now(datetime_timezone.utc)
    current = totp.timecode(reference_time)
    for offset in (0, -1, 1):
        timecode = current + offset
        if pyotp.utils.strings_equal(totp.at(datetime.fromtimestamp(timecode * totp.interval, datetime_timezone.utc)), normalized):
            return timecode
    return None


def verify_totp_for_security(
    security: UserSecurity,
    code: str,
    *,
    at_time: datetime | None = None,
) -> TotpVerificationResult:
    secret = decrypt_secret(security.totp_secret_encrypted)
    timecode = matching_totp_timecode(secret, code, at_time=at_time)
    if timecode is None:
        return TotpVerificationResult.INVALID
    if timecode <= security.totp_last_used_timecode:
        return TotpVerificationResult.REUSED
    security.totp_last_used_timecode = timecode
    security.save(update_fields=["totp_last_used_timecode", "updated_at"])
    return TotpVerificationResult.VALID


@transaction.atomic
def verify_second_factor(user, code: str) -> SecondFactorVerification:
    security = UserSecurity.objects.select_for_update().filter(user=user).first()
    if security is None or not security.totp_enabled:
        return SecondFactorVerification(valid=False)
    totp_result = verify_totp_for_security(security, code)
    if totp_result == TotpVerificationResult.VALID:
        return SecondFactorVerification(valid=True)
    if totp_result == TotpVerificationResult.REUSED:
        return SecondFactorVerification(valid=False, reused_totp=True)

    normalized = normalize_security_code(code)
    for index, code_hash in enumerate(security.recovery_code_hashes):
        if check_password(normalized, code_hash):
            hashes = list(security.recovery_code_hashes)
            hashes.pop(index)
            security.recovery_code_hashes = hashes
            security.save(update_fields=["recovery_code_hashes", "updated_at"])
            return SecondFactorVerification(valid=True, used_recovery_code=True)
    return SecondFactorVerification(valid=False)


def put_timed_session_value(request, key: str, value: dict[str, Any]) -> None:
    request.session[key] = {**value, "issued_at": int(timezone.now().timestamp())}


def security_sudo_context(request) -> dict[str, Any] | None:
    value = get_timed_session_value(
        request,
        SECURITY_SUDO_SESSION_KEY,
        max_age_seconds=SECURITY_SUDO_SECONDS,
    )
    if value is None or value.get("user_id") != request.user.pk:
        request.session.pop(SECURITY_SUDO_SESSION_KEY, None)
        return None
    return value


def security_sudo_expires_at(request) -> datetime | None:
    value = security_sudo_context(request)
    if value is None:
        return None
    return datetime.fromtimestamp(
        int(value["issued_at"]) + SECURITY_SUDO_SECONDS,
        tz=datetime_timezone.utc,
    )


def activate_security_sudo(request) -> datetime:
    request.session.cycle_key()
    put_timed_session_value(
        request,
        SECURITY_SUDO_SESSION_KEY,
        {"user_id": request.user.pk},
    )
    expires_at = security_sudo_expires_at(request)
    if expires_at is None:
        raise RuntimeError("Failed to activate security sudo mode")
    return expires_at


def clear_security_sudo(request) -> None:
    request.session.pop(SECURITY_SUDO_SESSION_KEY, None)


def encode_challenge(value: bytes) -> str:
    return base64.urlsafe_b64encode(value).rstrip(b"=").decode("ascii")


def challenge_payload(options_json: str) -> dict[str, Any]:
    return json.loads(options_json)
