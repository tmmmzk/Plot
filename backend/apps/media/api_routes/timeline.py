from ninja.security import django_auth

from ..activity import timeline_records
from ..api_schemas import TimelineOut
from . import router


@router.get("/timeline", response=TimelineOut, auth=django_auth)
def timeline(request):
    return timeline_records(request.user)
