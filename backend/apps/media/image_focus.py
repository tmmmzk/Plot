import math

from apps.core.api_errors import ApiError


def validate_focus_coordinate(value, label: str) -> float:
    try:
        coordinate = float(value)
    except (TypeError, ValueError) as exc:
        raise ApiError(400, "invalid_request") from exc
    if not math.isfinite(coordinate) or not 0 <= coordinate <= 1:
        raise ApiError(400, "invalid_request")
    return coordinate
