"""Basic checks for URLs stored on works and seasons."""
from django.core.exceptions import ValidationError
from django.core.validators import URLValidator
from ninja.errors import HttpError

MAX_URL_LENGTH = 2048

http_url_validator = URLValidator(schemes=["http", "https"])


def normalize_optional_url(value: str, label: str) -> str:
    value = value.strip()
    if not value:
        return ""
    if len(value) > MAX_URL_LENGTH:
        raise HttpError(400, f"{label} is too long")
    try:
        http_url_validator(value)
    except ValidationError as exc:
        raise HttpError(400, f"Invalid {label.lower()}") from exc
    return value
