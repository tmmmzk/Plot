"""Activity counts, made in SQL from the activities `activity.py` defines.

Only grouped rows come back to Python: one per day or month, never one per watch or event.
"""

from __future__ import annotations

from collections import Counter, defaultdict
from datetime import date, datetime, time, timedelta
from typing import Any

from django.db.models import Count, DateField, F, Func
from django.db.models.functions import TruncDate, TruncMonth
from django.utils import timezone

from .activity import activity_events, completion_entries
from .models import EpisodeWatch


STATS_ACTIVITY_DAYS = 371


class _Row(Func):
    """A record and a moment, counted with DISTINCT: watches saved together are one activity, as on the timeline
    (`ActivityCandidate.activity_key`)."""

    function = "ROW"


def _dated_watches(user):
    return EpisodeWatch.objects.filter(entry__user=user, watched_at__isnull=False, watched_at_unknown=False)


def _within(rows, field: str, start_date: date, end_date: date):
    """The rows whose `field` falls between the two days, both included, in the server's zone."""
    zone = timezone.get_current_timezone()
    start = timezone.make_aware(datetime.combine(start_date, time.min), zone)
    end = timezone.make_aware(datetime.combine(end_date + timedelta(days=1), time.min), zone)
    return rows.filter(**{f"{field}__gte": start, f"{field}__lt": end})


def activity_counts_by_day(user, *, start_date: date, end_date: date) -> dict[date, int]:
    """Activities on each day in the server's zone, as the timeline lists them."""
    watch_days = (
        _within(_dated_watches(user), "watched_at", start_date, end_date)
        .values(day=TruncDate("watched_at"))
        .annotate(count=Count(_Row(F("entry_id"), F("watched_at")), distinct=True))
        .order_by()
    )
    event_days = (
        _within(activity_events(user), "occurred_at", start_date, end_date)
        .values(day=TruncDate("occurred_at"))
        .annotate(count=Count("id"))
        .order_by()
    )
    completion_days = (
        completion_entries(user)
        .filter(finished_on__range=(start_date, end_date))
        .values(day=F("finished_on"))
        .annotate(count=Count("id"))
        .order_by()
    )
    counts: Counter[date] = Counter()
    for rows in (watch_days, event_days, completion_days):
        for row in rows:
            counts[row["day"]] += row["count"]
    return dict(counts)


def _current_streak(counts: dict[date, int], today: date) -> int:
    """Days in a row with activity up to today, or up to yesterday while today has none yet."""
    day = today if counts.get(today) else today - timedelta(days=1)
    streak = 0
    while counts.get(day):
        streak += 1
        day -= timedelta(days=1)
    return streak


def _most_active_weekday(counts: dict[date, int]) -> int | None:
    """The ISO weekday (1 Monday – 7 Sunday) with the most activity; a tie goes to the one active most recently."""
    totals: Counter[int] = Counter()
    latest: dict[int, date] = {}
    for day in sorted(counts):
        totals[day.isoweekday()] += counts[day]
        latest[day.isoweekday()] = day
    return max(totals, key=lambda weekday: (totals[weekday], latest[weekday]), default=None)


def activity_overview(user) -> dict[str, Any]:
    end_date = timezone.localdate()
    start_date = end_date - timedelta(days=STATS_ACTIVITY_DAYS - 1)
    counts = activity_counts_by_day(user, start_date=start_date, end_date=end_date)
    days = [start_date + timedelta(days=offset) for offset in range(STATS_ACTIVITY_DAYS)]
    return {
        "start_date": start_date,
        "end_date": end_date,
        "total_count": sum(counts.values()),
        "active_days": len(counts),
        "max_count": max(counts.values(), default=0),
        "current_streak": _current_streak(counts, end_date),
        "most_active_weekday": _most_active_weekday(counts),
        "days": [{"date": day, "count": counts.get(day, 0)} for day in days],
    }


def timeline_months(user) -> list[dict[str, Any]]:
    """Each month with activity, newest first: its activities, the works they were of, and the episodes watched.

    Each source is grouped by month and work, so a month's works come from the same rows as its activities.
    """
    watches = (
        _dated_watches(user)
        .values(month=TruncMonth("watched_at", output_field=DateField()), work=F("entry__media_id"))
        .annotate(activities=Count(_Row(F("entry_id"), F("watched_at")), distinct=True), episodes=Count("id"))
        .order_by()
    )
    events = (
        activity_events(user)
        .values(month=TruncMonth("occurred_at", output_field=DateField()), work=F("entry__media_id"))
        .annotate(activities=Count("id"))
        .order_by()
    )
    completions = (
        completion_entries(user)
        .values(month=TruncMonth("finished_on"), work=F("media_id"))
        .annotate(activities=Count("id"))
        .order_by()
    )
    activities: Counter[date] = Counter()
    episodes: Counter[date] = Counter()
    works: defaultdict[date, set[int]] = defaultdict(set)
    for rows in (watches, events, completions):
        for row in rows:
            activities[row["month"]] += row["activities"]
            episodes[row["month"]] += row.get("episodes", 0)
            works[row["month"]].add(row["work"])
    return [
        {
            "month": month.strftime("%Y-%m"),
            "activity_count": activities[month],
            "work_count": len(works[month]),
            "episode_count": episodes[month],
        }
        for month in sorted(activities, reverse=True)
    ]
