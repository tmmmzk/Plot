from ninja.security import django_auth

from ..api_schemas import StatsActivityOut, StatsSummaryOut
from ..stats import activity_overview, summary_overview
from . import router


@router.get("/stats/activity", response=StatsActivityOut, auth=django_auth)
def stats_activity(request):
    return activity_overview(request.user)


@router.get("/stats/summary", response=StatsSummaryOut, auth=django_auth)
def stats_summary(request):
    return summary_overview(request.user)
