"""Counts the stats screen and the timeline show, made in SQL from the activities `activity.py` defines.

Only the grouped results come back to Python: a row per day or month, never one per watch or event.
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
    """A (record, moment) pair to count with DISTINCT: a record's watches saved at the same moment are one activity,
    as `ActivityCandidate.activity_key` groups them on the timeline."""

    function = "ROW"


def _day_start(day: date) -> datetime:
    return timezone.make_aware(datetime.combine(day, time.min), timezone.get_current_timezone())


def _within(rows, field: str, start_date: date | None, end_date: date | None):
    """The rows whose `field` falls on the given days in the server's zone; a missing end is open."""
    if start_date is not None:
        rows = rows.filter(**{f"{field}__gte": _day_start(start_date)})
    if end_date is not None:
        rows = rows.filter(**{f"{field}__lt": _day_start(end_date + timedelta(days=1))})
    return rows


def _dated_watches(user, start_date: date | None, end_date: date | None):
    watches = EpisodeWatch.objects.filter(entry__user=user, watched_at__isnull=False, watched_at_unknown=False)
    return _within(watches, "watched_at", start_date, end_date)


def _events(user, start_date: date | None, end_date: date | None):
    return _within(activity_events(user), "occurred_at", start_date, end_date)


def activity_counts_by_day(user, *, start_date: date | None = None, end_date: date | None = None) -> dict[date, int]:
    """Activities on each day in the server's zone, as the timeline lists them.

    Watches saved at the same moment for the same record are one activity, as the timeline groups them.
    """
    counts: Counter[date] = Counter()
    watch_days = (
        _dated_watches(user, start_date, end_date)
        .annotate(day=TruncDate("watched_at"))
        .values("day")
        .annotate(count=Count(_Row(F("entry_id"), F("watched_at")), distinct=True))
        .order_by()
    )
    event_days = (
        _events(user, start_date, end_date)
        .annotate(day=TruncDate("occurred_at"))
        .values("day")
        .annotate(count=Count("id"))
        .order_by()
    )
    completion_days = (
        completion_entries(user, start_date=start_date, end_date=end_date)
        .values(day=F("finished_on"))
        .annotate(count=Count("id"))
        .order_by()
    )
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
    for day, count in counts.items():
        if count > 0:
            totals[day.isoweekday()] += count
            latest[day.isoweekday()] = max(day, latest.get(day.isoweekday(), day))
    return max(totals, key=lambda weekday: (totals[weekday], latest[weekday]), default=None)


def activity_overview(user) -> dict[str, Any]:
    end_date = timezone.localdate()
    start_date = end_date - timedelta(days=STATS_ACTIVITY_DAYS - 1)
    counts = activity_counts_by_day(user, start_date=start_date, end_date=end_date)
    days = [start_date + timedelta(days=offset) for offset in range(STATS_ACTIVITY_DAYS)]
    active = [count for count in counts.values() if count > 0]
    return {
        "start_date": start_date,
        "end_date": end_date,
        "total_count": sum(active),
        "active_days": len(active),
        "max_count": max(active, default=0),
        "current_streak": _current_streak(counts, end_date),
        "most_active_weekday": _most_active_weekday(counts),
        "days": [{"date": day, "count": counts.get(day, 0)} for day in days],
    }


def timeline_months(user) -> list[dict[str, Any]]:
    """Each month with activity, newest first: its activities, the works they were of, and the episodes watched.

    Each source is grouped by month and work, so a month's works come from the same rows as its activities.
    """
    watches = (
        _dated_watches(user, None, None)
        .values(month=TruncMonth("watched_at", output_field=DateField()), work=F("entry__media_id"))
        .annotate(activities=Count(_Row(F("entry_id"), F("watched_at")), distinct=True), episodes=Count("id"))
        .order_by()
    )
    events = (
        _events(user, None, None)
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
