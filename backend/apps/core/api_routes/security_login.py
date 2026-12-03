"""Signing in with a passkey, and the second step of a password sign-in with two-factor codes."""

from django.contrib.auth import get_user_model, login
from django.db import transaction
from django.utils import timezone
from webauthn import base64url_to_bytes, generate_authentication_options, options_to_json, verify_authentication_response
from webauthn.helpers.exceptions import InvalidAuthenticationResponse
from webauthn.helpers.structs import UserVerificationRequirement

from ..api_common import user_payload
from ..api_errors import ApiError
from ..api_schemas import CodeIn, PasskeyAuthenticationIn
from ..csrf import require_csrf
from ..login_service import clear_failed_logins, login_attempt_key, login_is_limited, record_failed_login
from ..models import PasskeyCredential
from ..security import (
    PASSKEY_LOGIN_SESSION_KEY,
    PENDING_TWO_FACTOR_SESSION_KEY,
    challenge_payload,
    encode_challenge,
    get_timed_session_value,
    put_timed_session_value,
    verify_second_factor,
)
from ..security_common import credential_id_from_payload, webauthn_context
from .router import security_router as router

User = get_user_model()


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
