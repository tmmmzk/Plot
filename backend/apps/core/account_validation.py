"""Django's username and password checks as coded API errors, naming the first reason given."""

from django.core.exceptions import ValidationError

from .api_errors import ApiError


def username_error(exc: ValidationError, field: str | None = None) -> ApiError:
    error = exc.error_list[0]
    if error.code == "max_length":
        return ApiError(400, "username_too_long", field=field, max_length=error.params["limit_value"])
    return ApiError(400, "username_invalid", field=field)


def password_error(exc: ValidationError, field: str | None = None) -> ApiError:
    # Validators run in AUTH_PASSWORD_VALIDATORS order, so the first reason is the one to fix first.
    error = exc.error_list[0]
    if error.code == "password_too_short":
        return ApiError(400, "password_too_short", field=field, min_length=error.params["min_length"])
    if error.code == "password_too_long":
        return ApiError(400, "password_too_long", field=field, max_length=error.params["max_length"])
    if error.code == "password_too_similar":
        return ApiError(400, "password_too_similar", field=field)
    if error.code == "password_too_common":
        return ApiError(400, "password_too_common", field=field)
    if error.code == "password_entirely_numeric":
        return ApiError(400, "password_entirely_numeric", field=field)
    return ApiError(400, "password_rejected", field=field)
