from ..api import (
    AUTOMATED_ACTIVITY_SOURCES,
    Count,
    STATS_ACTIVITY_DAYS,
    StatsActivityOut,
    TrackingEvent,
    TruncDate,
    datetime,
    django_auth,
    time,
    timedelta,
    timezone,
)
from . import router


@router.get("/stats/activity", response=StatsActivityOut, auth=django_auth)
def stats_activity(request):
    current_timezone = timezone.get_current_timezone()
    end_date = timezone.localdate()
    start_date = end_date - timedelta(days=STATS_ACTIVITY_DAYS - 1)
    start_at = timezone.make_aware(datetime.combine(start_date, time.min), current_timezone)
    end_at = timezone.make_aware(datetime.combine(end_date + timedelta(days=1), time.min), current_timezone)
    rows = (
        TrackingEvent.objects.filter(
            entry__user=request.user,
            occurred_at__gte=start_at,
            occurred_at__lt=end_at,
        )
        .exclude(payload__source__in=AUTOMATED_ACTIVITY_SOURCES)
        .annotate(day=TruncDate("occurred_at", tzinfo=current_timezone))
        .values("day")
        .annotate(count=Count("id"))
        .order_by("day")
    )
    counts = {row["day"]: row["count"] for row in rows}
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
