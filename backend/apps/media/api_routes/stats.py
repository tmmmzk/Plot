from ninja.security import django_auth

from ..api_schemas import StatsActivityOut
from ..stats import stats_activity as activity_stats
from . import router


@router.get("/stats/activity", response=StatsActivityOut, auth=django_auth)
def stats_activity(request):
    return activity_stats(request.user)
