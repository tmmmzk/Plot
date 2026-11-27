"""The numbers the timeline and the stats screen show, counted in SQL.

Only grouped rows come back to Python: one per day, month or work, never one per watch or event.
"""

from __future__ import annotations

from collections import Counter, defaultdict
from datetime import date, datetime, time, timedelta
from typing import Any

from django.db.models import Avg, Case, Count, DateField, F, FloatField, Func, IntegerField, Q, Sum, Value, When
from django.db.models.functions import Cast, Coalesce, ExtractHour, Round, TruncDate, TruncMonth
from django.utils import timezone

from apps.providers.normalization import PROGRESS_UNITS

from .activity import activity_events, completion_entries, has_seasons
from .categories import effective_category_expression
from .library_list import library_page_rows
from .models import EpisodeWatch, TrackingEntry


STATS_ACTIVITY_DAYS = 371


class _Row(Func):
    function = "ROW"


def watch_activities():
    """Watches counted as activities: those of one record saved at the same moment are one, as on the timeline
    (`ActivityCandidate.activity_key`)."""
    return Count(_Row(F("entry_id"), F("watched_at")), distinct=True)


def dated_watches(user):
    # A watch with a time is never marked unknown (`episode_watch_date_state_valid`).
    return EpisodeWatch.objects.filter(entry__user=user, watched_at__isnull=False)


def day_start(day: date) -> datetime:
    """The moment the day begins in the server's zone."""
    return timezone.make_aware(datetime.combine(day, time.min), timezone.get_current_timezone())


def within_days(rows, field: str, start_date: date, end_date: date):
    """The rows whose `field` falls between the two days, both included, in the server's zone."""
    return rows.filter(**{f"{field}__gte": day_start(start_date), f"{field}__lt": day_start(end_date + timedelta(days=1))})


def activity_counts_by_hour(user, *, start_date: date, end_date: date) -> dict[tuple[date, int | None], int]:
    """Activities in each hour of each day in the server's zone, as the timeline lists them. A finish is dated by its day
    alone, so its hour is none."""
    watch_hours = (
        within_days(dated_watches(user), "watched_at", start_date, end_date)
        .values(day=TruncDate("watched_at"), hour=ExtractHour("watched_at"))
        .annotate(count=watch_activities())
        .order_by()
    )
    event_hours = (
        within_days(activity_events(user), "occurred_at", start_date, end_date)
        .values(day=TruncDate("occurred_at"), hour=ExtractHour("occurred_at"))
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
    counts: Counter[tuple[date, int | None]] = Counter()
    for rows in (watch_hours, event_hours, completion_days):
        for row in rows:
            counts[row["day"], row.get("hour")] += row["count"]
    return dict(counts)


def activity_counts_by_day(user, *, start_date: date, end_date: date) -> dict[date, int]:
    """Activities on each day in the server's zone, as the timeline lists them."""
    return days_of(activity_counts_by_hour(user, start_date=start_date, end_date=end_date))


def days_of(hours: dict[tuple[date, int | None], int]) -> dict[date, int]:
    """The activities of each hour (`activity_counts_by_hour`) added up by day."""
    counts: Counter[date] = Counter()
    for (day, _hour), count in hours.items():
        counts[day] += count
    return dict(counts)


def _current_streak(counts: dict[date, int], today: date) -> int:
    """Days in a row with activity up to today, or up to yesterday while today has none yet."""
    day = today if counts.get(today) else today - timedelta(days=1)
    streak = 0
    while counts.get(day):
        streak += 1
        day -= timedelta(days=1)
    return streak


def most_active_weekday(counts: dict[date, int]) -> int | None:
    """The ISO weekday (1 Monday – 7 Sunday) with the most activity; a tie goes to the one active most recently."""
    totals: Counter[int] = Counter()
    latest: dict[int, date] = {}
    for day in sorted(counts):
        totals[day.isoweekday()] += counts[day]
        latest[day.isoweekday()] = day
    return max(totals, key=lambda weekday: (totals[weekday], latest[weekday]), default=None)


def active_day_rows(counts: dict[date, int]) -> list[dict[str, Any]]:
    """The days with activity, earliest first, for a heatmap; it draws the days left out as none."""
    return [{"date": day, "count": counts[day]} for day in sorted(counts)]


def activity_overview(user) -> dict[str, Any]:
    end_date = timezone.localdate()
    start_date = end_date - timedelta(days=STATS_ACTIVITY_DAYS - 1)
    counts = activity_counts_by_day(user, start_date=start_date, end_date=end_date)
    return {
        "start_date": start_date,
        "end_date": end_date,
        "total_count": sum(counts.values()),
        "active_days": len(counts),
        "max_count": max(counts.values(), default=0),
        "current_streak": _current_streak(counts, end_date),
        "most_active_weekday": most_active_weekday(counts),
        "days": active_day_rows(counts),
    }


def month_counts(user, start_date: date | None = None, end_date: date | None = None):
    """Each month's activities, each work's share of them, and the episodes watched, between the two days when given.

    Each source is grouped by month and work, so a month's works come from the same rows as its activities.
    """
    watches = dated_watches(user)
    events = activity_events(user)
    completions = completion_entries(user)
    if start_date is not None and end_date is not None:
        watches = within_days(watches, "watched_at", start_date, end_date)
        events = within_days(events, "occurred_at", start_date, end_date)
        completions = completions.filter(finished_on__range=(start_date, end_date))
    watches = (
        watches.values(month=TruncMonth("watched_at", output_field=DateField()), work=F("entry__media_id"))
        .annotate(activities=watch_activities(), episodes=Count("id"))
        .order_by()
    )
    events = (
        events.values(month=TruncMonth("occurred_at", output_field=DateField()), work=F("entry__media_id"))
        .annotate(activities=Count("id"))
        .order_by()
    )
    completions = (
        completions.values(month=TruncMonth("finished_on"), work=F("media_id"))
        .annotate(activities=Count("id"))
        .order_by()
    )
    activities: Counter[date] = Counter()
    episodes: Counter[date] = Counter()
    works: defaultdict[date, Counter[int]] = defaultdict(Counter)
    for rows in (watches, events, completions):
        for row in rows:
            activities[row["month"]] += row["activities"]
            episodes[row["month"]] += row.get("episodes", 0)
            works[row["month"]][row["work"]] += row["activities"]
    return activities, works, episodes


def month_row(month: date, activities, works, episodes) -> dict[str, Any]:
    return {
        "month": month.strftime("%Y-%m"),
        "activity_count": activities[month],
        "work_count": len(works[month]),
        "episode_count": episodes[month],
    }


def timeline_months(user) -> list[dict[str, Any]]:
    """Each month with activity, newest first: its activities, the works they were of, and the episodes watched."""
    activities, works, episodes = month_counts(user)
    return [month_row(month, activities, works, episodes) for month in sorted(activities, reverse=True)]


def latest_per_work(records):
    """Each work's latest record: its highest playthrough, which no two of its records share, as the library shows the work."""
    latest = records.order_by("media_id", "-playthrough", "-id").distinct("media_id").values("id")
    return TrackingEntry.objects.filter(id__in=latest)


def minutes_per_progress(media: str = "media", *, games: bool = True):
    """One unit of progress as time: an hour for games, the runtime for what is watched, nothing for what is read.
    `games=False` leaves the hours out, for a span of time: they are typed in by hand until they can be synced, often
    years of playing at once, which would all fall on the day they were typed."""
    hour_types = [kind for kind, unit in PROGRESS_UNITS.items() if unit == "hour"] if games else []
    runtime_types = [kind for kind, unit in PROGRESS_UNITS.items() if unit in {"item", "episode"}]
    return Case(
        When(**{f"{media}__media_type__in": hour_types}, then=Value(60.0)),
        When(**{f"{media}__media_type__in": runtime_types}, then=Coalesce(Cast(f"{media}__duration_minutes", FloatField()), Value(0.0))),
        default=Value(0.0),
    )


def _recorded_minutes(user) -> float:
    """Progress as time. Every playthrough counts, and a TV series by its seasons where it has them."""
    per_progress = minutes_per_progress()
    tv = Q(media__media_type="tv")
    records = TrackingEntry.objects.filter(user=user).filter(
        (tv & (Q(season_number__isnull=False) | ~has_seasons())) | (~tv & Q(season_number__isnull=True))
    )
    return records.aggregate(total=Sum(Cast("progress", FloatField()) * per_progress))["total"] or 0.0


def scored_works(user):
    """Each work's latest record with a score, seasons aside: what the average, the distribution and the ranking read."""
    return latest_per_work(TrackingEntry.objects.filter(user=user, season_number__isnull=True, score__isnull=False))


def summary_overview(user) -> dict[str, Any]:
    """The stats screen's numbers. Works count once, by their latest record; scores by the latest record with one."""
    works = TrackingEntry.objects.filter(user=user, season_number__isnull=True)
    latest = latest_per_work(works).annotate(category=effective_category_expression())
    scored = scored_works(user).annotate(category=effective_category_expression())
    totals = latest.aggregate(work_count=Count("id"), completed_count=Count("id", filter=Q(status=TrackingEntry.Status.COMPLETED)))
    return {
        **totals,
        "average_score": scored.aggregate(average=Avg(Cast("score", FloatField())))["average"],
        "recorded_minutes": _recorded_minutes(user),
        "status_counts": list(latest.values("category", "status").annotate(count=Count("id")).order_by()),
        "score_distribution": list(
            scored.values("category", score_point=Cast(Round("score"), IntegerField())).annotate(count=Count("id")).order_by()
        ),
    }


def score_ranking(user, *, category: str | None = None, offset: int = 0, limit: int = 10) -> dict[str, Any]:
    """A page of the works ranked by the user's score, each by its latest record with one, as the summary scores them:
    highest first, ties to the record changed last. With a category, only that category's works."""
    scored = scored_works(user)
    if category:
        scored = scored.alias(category=effective_category_expression()).filter(category=category)
    ordered = scored.order_by("-score", "-updated_at", "-id")
    page = list(ordered.only("id", "media_id", "score")[offset : offset + limit + 1])
    more = len(page) > limit
    page = page[:limit]
    scores = {entry.id: float(entry.score) for entry in page}
    return {
        "items": [{"record": row, "score": scores[row["id"]]} for row in library_page_rows(user, page)],
        "total": ordered.count(),
        "next_offset": offset + limit if more else None,
    }
