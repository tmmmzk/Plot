from ninja.utils import check_csrf

from .api_errors import ApiError


def require_csrf(request) -> None:
    response = check_csrf(request)
    if response is not None:
        raise ApiError(403, "csrf_failed")
