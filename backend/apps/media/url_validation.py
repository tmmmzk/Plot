"""Basic checks for URLs stored on works and seasons."""
from django.core.exceptions import ValidationError
from django.core.validators import URLValidator
from apps.core.api_errors import ApiError

MAX_URL_LENGTH = 2048

http_url_validator = URLValidator(schemes=["http", "https"])


def normalize_optional_url(value: str, label: str) -> str:
    value = value.strip()
    if not value:
        return ""
    if len(value) > MAX_URL_LENGTH:
        raise ApiError(400, "invalid_request")
    try:
        http_url_validator(value)
    except ValidationError as exc:
        raise ApiError(400, "invalid_request") from exc
    return value
