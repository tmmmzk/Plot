import math

from ninja.errors import HttpError


def validate_focus_coordinate(value, label: str) -> float:
    try:
        coordinate = float(value)
    except (TypeError, ValueError) as exc:
        raise HttpError(400, f"{label} 초점 위치가 올바르지 않습니다") from exc
    if not math.isfinite(coordinate) or not 0 <= coordinate <= 1:
        raise HttpError(400, f"{label} 초점 위치는 0에서 1 사이여야 합니다")
    return coordinate
