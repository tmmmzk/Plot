from datetime import timedelta

from django.utils import timezone
from ninja.security import django_auth

from ..activity import STATS_ACTIVITY_DAYS, activity_counts_by_day
from ..api_schemas import StatsActivityOut
from . import router


@router.get("/stats/activity", response=StatsActivityOut, auth=django_auth)
def stats_activity(request):
    end_date = timezone.localdate()
    start_date = end_date - timedelta(days=STATS_ACTIVITY_DAYS - 1)
    counts = activity_counts_by_day(request.user, start_date=start_date, end_date=end_date)
    days = [
        {"date": start_date + timedelta(days=offset), "count": counts.get(start_date + timedelta(days=offset), 0)}
        for offset in range(STATS_ACTIVITY_DAYS)
    ]
    nonzero_counts = [day["count"] for day in days if day["count"] > 0]
    return {
        "start_date": start_date,
        "end_date": end_date,
        "total_count": sum(nonzero_counts),
        "active_days": len(nonzero_counts),
        "max_count": max(nonzero_counts, default=0),
        "days": days,
    }
