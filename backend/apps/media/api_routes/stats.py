from ninja import Query
from ninja.security import django_auth

from ..api_schemas import StatsActivityOut, StatsReplayOut, StatsSummaryOut
from ..replay import replay_overview
from ..stats import activity_overview, summary_overview
from . import router


@router.get("/stats/activity", response=StatsActivityOut, auth=django_auth)
def stats_activity(request):
    return activity_overview(request.user)


@router.get("/stats/summary", response=StatsSummaryOut, auth=django_auth)
def stats_summary(request):
    return summary_overview(request.user)


@router.get("/stats/replay", response=StatsReplayOut, auth=django_auth)
def stats_replay(request, year: int = Query(..., ge=1, le=9999)):
    return replay_overview(request.user, year)
