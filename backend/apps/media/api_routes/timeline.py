from ninja.errors import HttpError
from ninja.security import django_auth

from ..activity import decode_cursor, timeline_page
from ..api_schemas import TimelineOut
from . import router


@router.get("/timeline", response=TimelineOut, auth=django_auth)
def timeline(request, cursor: str | None = None, limit: int = 100):
    if limit < 1 or limit > 200:
        raise HttpError(400, "Limit must be between 1 and 200")
    try:
        decoded_cursor = decode_cursor(cursor)
    except ValueError as exc:
        raise HttpError(400, "Timeline cursor is invalid") from exc
    return timeline_page(request.user, cursor=decoded_cursor, limit=limit)
