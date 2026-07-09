import base64
import hashlib
import json
from typing import Any

from cryptography.fernet import Fernet, InvalidToken
from django.conf import settings


def fernet() -> Fernet:
    digest = hashlib.sha256(settings.TRACKIT_CREDENTIAL_SECRET.encode("utf-8")).digest()
    return Fernet(base64.urlsafe_b64encode(digest))


def encrypt_json(value: dict[str, Any]) -> str:
    payload = json.dumps(value, separators=(",", ":"), sort_keys=True).encode("utf-8")
    return fernet().encrypt(payload).decode("utf-8")


def decrypt_json(value: str) -> dict[str, Any]:
    if not value:
        return {}
    try:
        payload = fernet().decrypt(value.encode("utf-8"))
    except InvalidToken:
        return {}
    return json.loads(payload.decode("utf-8"))

