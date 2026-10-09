from apps.media.contract import catalog_auth

from ..activity import timeline_records
from ..api_schemas import TimelineOut
from ..stats import timeline_months
from . import router


@router.get("/timeline", response=TimelineOut, auth=catalog_auth)
def timeline(request):
    return {**timeline_records(request.user), "months": timeline_months(request.user)}
