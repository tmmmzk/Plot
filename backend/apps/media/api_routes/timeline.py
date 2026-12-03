from apps.core.api_errors import ApiError
from apps.media.contract import catalog_auth

from ..activity import TimelineCursorError, timeline_records
from ..api_schemas import TimelineOut
from ..stats import timeline_months
from . import router


@router.get("/timeline", response=TimelineOut, auth=catalog_auth)
def timeline(request, cursor: str = ""):
    try:
        page = timeline_records(request.user, cursor)
    except TimelineCursorError as exc:
        raise ApiError(400, "invalid_request") from exc
    return {**page, "months": None if cursor else timeline_months(request.user)}
