"""What the security routes share: the answers they build and what they read from a request."""

import base64
import io
from typing import Any
from urllib.parse import urlsplit

import qrcode
from django.conf import settings
from ninja.errors import HttpError
from webauthn import base64url_to_bytes
from webauthn.helpers import bytes_to_base64url

from .api_errors import ApiError
from .models import PasskeyCredential, UserSecurity
from .security import security_sudo_expires_at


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
