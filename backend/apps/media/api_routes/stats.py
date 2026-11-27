from ninja import Query
from ninja.security import django_auth

from apps.media.contract import catalog_auth

from ..api_schemas import StatsActivityOut, StatsRankingOut, StatsReplayOut, StatsSummaryOut
from ..tracking_schemas import LibraryCategory
from ..replay import replay_overview
from ..stats import activity_overview, score_ranking, summary_overview
from . import router


@router.get("/stats/activity", response=StatsActivityOut, auth=django_auth)
def stats_activity(request):
    return activity_overview(request.user)


@router.get("/stats/summary", response=StatsSummaryOut, auth=catalog_auth)
def stats_summary(request):
    return summary_overview(request.user)


@router.get("/stats/ranking", response=StatsRankingOut, auth=catalog_auth)
def stats_ranking(
    request,
    category: LibraryCategory | None = None,
    offset: int = Query(0, ge=0),
    limit: int = Query(10, ge=1, le=100),
):
    return score_ranking(request.user, category=category, offset=offset, limit=limit)


@router.get("/stats/replay", response=StatsReplayOut, auth=catalog_auth)
def stats_replay(request, year: int = Query(..., ge=1, le=9998)):
    # A year is counted up to the day after it, which 9999 does not have.
    return replay_overview(request.user, year)
