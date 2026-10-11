"""The numbers the timeline and the stats screen show, counted in SQL.

Only grouped rows come back to Python: one per day, month or work, never one per watch or event.
"""

from __future__ import annotations

from collections import Counter, defaultdict
from datetime import date, datetime, time, timedelta
from typing import Any

from django.db.models import (
    Avg, Case, Count, DateField, DurationField, Exists, ExpressionWrapper, F, FloatField, Func, IntegerField, OuterRef, Q,
    Max, Min, Subquery, Sum, TextField, Value, When,
)
from django.db.models.fields.json import KT
from django.db.models.functions import Cast, Coalesce, ExtractYear, Greatest, Least, NullIf, Round, TruncDate, TruncMonth
from django.utils import timezone

from apps.providers.normalization import PROGRESS_UNITS

from .activity import AUTOMATED_ACTIVITY_SOURCES, activity_events, completion_entries, has_seasons
from .artwork_service import stored_media_point_color
from .models import EpisodeWatch, MediaFacet, MediaItem, MediaList, TrackingEntry, TrackingEvent, UserMediaArtwork


STATS_ACTIVITY_DAYS = 371


class _Row(Func):
    """A record and a moment, counted with DISTINCT: watches saved together are one activity, as on the timeline
    (`ActivityCandidate.activity_key`)."""

    function = "ROW"


def _dated_watches(user):
    # A watch with a time is never marked unknown (`episode_watch_date_state_valid`).
    return EpisodeWatch.objects.filter(entry__user=user, watched_at__isnull=False)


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


def _month_counts(user, start_date: date | None = None, end_date: date | None = None):
    """Each month's activities, each work's share of them, and the episodes watched, between the two days when given.

    Each source is grouped by month and work, so a month's works come from the same rows as its activities.
    """
    watches = _dated_watches(user)
    events = activity_events(user)
    completions = completion_entries(user)
    if start_date is not None and end_date is not None:
        watches = _within(watches, "watched_at", start_date, end_date)
        events = _within(events, "occurred_at", start_date, end_date)
        completions = completions.filter(finished_on__range=(start_date, end_date))
    watches = (
        watches.values(month=TruncMonth("watched_at", output_field=DateField()), work=F("entry__media_id"))
        .annotate(activities=Count(_Row(F("entry_id"), F("watched_at")), distinct=True), episodes=Count("id"))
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


def _month_row(month: date, activities, works, episodes) -> dict[str, Any]:
    return {
        "month": month.strftime("%Y-%m"),
        "activity_count": activities[month],
        "work_count": len(works[month]),
        "episode_count": episodes[month],
    }


def timeline_months(user) -> list[dict[str, Any]]:
    """Each month with activity, newest first: its activities, the works they were of, and the episodes watched."""
    activities, works, episodes = _month_counts(user)
    return [_month_row(month, activities, works, episodes) for month in sorted(activities, reverse=True)]


def _latest_per_work(records):
    """Each work's latest record: its highest playthrough, which no two of its records share, as the library shows the work."""
    latest = records.order_by("media_id", "-playthrough", "-id").distinct("media_id").values("id")
    return TrackingEntry.objects.filter(id__in=latest)


def _category():
    # The work's category as the library gives it: the record's override, or the work's own.
    return Coalesce(NullIf("library_category", Value("")), NullIf("media__library_category", Value("")), "media__media_type")


def _minutes_per_progress(media: str = "media"):
    """One unit of progress as time: an hour for games, the runtime for what is watched, nothing for what is read."""
    hour_types = [kind for kind, unit in PROGRESS_UNITS.items() if unit == "hour"]
    runtime_types = [kind for kind, unit in PROGRESS_UNITS.items() if unit in {"item", "episode"}]
    return Case(
        When(**{f"{media}__media_type__in": hour_types}, then=Value(60.0)),
        When(**{f"{media}__media_type__in": runtime_types}, then=Coalesce(Cast(f"{media}__duration_minutes", FloatField()), Value(0.0))),
        default=Value(0.0),
    )


def _recorded_minutes(user) -> float:
    """Progress as time. Every playthrough counts, and a TV series by its seasons where it has them."""
    per_progress = _minutes_per_progress()
    tv = Q(media__media_type="tv")
    records = TrackingEntry.objects.filter(user=user).filter(
        (tv & (Q(season_number__isnull=False) | ~has_seasons())) | (~tv & Q(season_number__isnull=True))
    )
    return records.aggregate(total=Sum(Cast("progress", FloatField()) * per_progress))["total"] or 0.0


def summary_overview(user) -> dict[str, Any]:
    """The stats screen's numbers. Works count once, by their latest record; scores by the latest record with one."""
    works = TrackingEntry.objects.filter(user=user, season_number__isnull=True)
    latest = _latest_per_work(works).annotate(category=_category())
    scored = _latest_per_work(works.filter(score__isnull=False)).annotate(category=_category())
    totals = latest.aggregate(work_count=Count("id"), completed_count=Count("id", filter=Q(status=TrackingEntry.Status.COMPLETED)))
    return {
        **totals,
        "average_score": scored.aggregate(average=Avg(Cast("score", FloatField())))["average"],
        "recorded_minutes": _recorded_minutes(user),
        "status_counts": list(latest.values("category", "status").annotate(count=Count("id")).order_by()),
        "score_distribution": list(
            scored.values("category", score_point=Cast(Round("score"), IntegerField())).annotate(count=Count("id")).order_by()
        ),
        "score_ranking": list(scored.order_by("-score", "-updated_at", "-id").values("id", "score")),
    }


def _longest_streak(counts: dict[date, int]) -> int:
    longest = streak = 0
    previous = None
    for day in sorted(counts):
        streak = streak + 1 if previous is not None and day - previous == timedelta(days=1) else 1
        longest = max(longest, streak)
        previous = day
    return longest


def _user_progress_changes():
    """Progress changes the user made: not metadata updates, and not a series record copying its season."""
    return (
        TrackingEvent.objects.filter(kind="progress_changed")
        .annotate(change_source=Coalesce(KT("payload__source"), Value(""), output_field=TextField()))
        .exclude(change_source__in=AUTOMATED_ACTIVITY_SOURCES)
        .exclude(change_source__startswith="season_")
    )


def _records_made(user, start_date: date, end_date: date):
    """The records but TV seasons and series with seasons, each with the progress it made between the two days (`made`).

    A record counts the changes the user made to its progress in the range, never below nothing; a record whose
    progress never changed after it was added (a film added as watched) counts it all on its finishing day.
    Progress added with a record that is not finished, or finished on a day nobody knows, was made before Plot
    knew of it and is left out. TV seasons count their watches instead.
    """
    changes = _user_progress_changes().filter(entry_id=OuterRef("pk"))
    change_in_range = Subquery(
        _within(changes, "occurred_at", start_date, end_date)
        .values("entry_id")
        .annotate(net=Sum(
            Coalesce(Cast(KT("payload__to"), FloatField()), Value(0.0))
            - Coalesce(Cast(KT("payload__from"), FloatField()), Value(0.0))
        ))
        .values("net"),
        output_field=FloatField(),
    )
    made = Case(
        When(Exists(changes), then=Greatest(Coalesce(change_in_range, Value(0.0)), Value(0.0))),
        When(finished_on__range=(start_date, end_date), then=Cast("progress", FloatField())),
        default=Value(0.0),
    )
    tv = Q(media__media_type="tv")
    return TrackingEntry.objects.filter(user=user).exclude(tv & (Q(season_number__isnull=False) | has_seasons())).annotate(made=made)


def _progress_made(user, start_date: date, end_date: date) -> tuple[dict[str, float], float]:
    """The progress made between the two days, by unit, and as time: TV seasons by the watches dated in the range,
    other records as `_records_made` counts them."""
    watches = (
        _within(_dated_watches(user), "watched_at", start_date, end_date)
        .values(media_type=F("entry__media__media_type"))
        .annotate(amount=Count("id"), minutes=Sum(_minutes_per_progress("entry__media")))
        .order_by()
    )
    records = (
        _records_made(user, start_date, end_date)
        .values(media_type=F("media__media_type"))
        .annotate(amount=Sum("made"), minutes=Sum(F("made") * _minutes_per_progress()))
        .order_by()
    )
    amounts: Counter[str] = Counter()
    minutes = 0.0
    for rows in (watches, records):
        for row in rows:
            amounts[PROGRESS_UNITS.get(row["media_type"], "item")] += float(row["amount"] or 0)
            minutes += float(row["minutes"] or 0)
    return dict(amounts), minutes


def replay_years(user) -> list[int]:
    """The years with anything to look back on, newest first, and always this year."""
    records = TrackingEntry.objects.filter(user=user)
    # One query: each source's years, in the server's zone, merged by the database.
    sources = [
        records.filter(finished_on__isnull=False).annotate(year=ExtractYear("finished_on")),
        records.filter(started_on__isnull=False).annotate(year=ExtractYear("started_on")),
        _dated_watches(user).annotate(year=ExtractYear("watched_at")),
        activity_events(user).annotate(year=ExtractYear("occurred_at")),
    ]
    first, *rest = (rows.order_by().values_list("year", flat=True) for rows in sources)
    return sorted({timezone.localdate().year, *first.union(*rest)}, reverse=True)


def _days_between(start: str, end: str):
    return ExpressionWrapper(F(end) - F(start), output_field=DurationField())


def _replay_binge(user, start_date: date, end_date: date) -> dict[str, Any] | None:
    """The most episodes of one work watched in one day: a TV season's watches, or an anime's episodes counted up one
    step at a time that day. A progress typed in at once may be catching up on past viewing, so it does not count.
    Three or more make a binge."""
    watched = (
        _within(_dated_watches(user), "watched_at", start_date, end_date)
        .values(media_id=F("entry__media_id"), day=TruncDate("watched_at")).annotate(episodes=Count("id"))
        .order_by("-episodes", "day").first()
    )
    progressed = (
        _within(
            _user_progress_changes().filter(entry__user=user, entry__media__media_type=MediaItem.MediaType.ANIME, change_source="progress_adjustment"),
            "occurred_at", start_date, end_date,
        )
        .annotate(step=Greatest(
            Coalesce(Cast(KT("payload__to"), FloatField()), Value(0.0)) - Coalesce(Cast(KT("payload__from"), FloatField()), Value(0.0)),
            Value(0.0),
        ))
        .values(media_id=F("entry__media_id"), day=TruncDate("occurred_at")).annotate(episodes=Sum("step"))
        .order_by("-episodes", "day").first()
    )
    best = max((row for row in (watched, progressed) if row), key=lambda row: (row["episodes"], row["day"]), default=None)
    if not best or best["episodes"] < 3:
        return None
    return {"media_id": best["media_id"], "date": best["day"], "episodes": int(best["episodes"])}


def _replay_highlights(user, start_date: date, end_date: date, counts: dict[date, int], months) -> dict[str, Any]:
    """The year's records worth a card: its first and last finish, the quickest and the longest, the longest wait,
    rewatches, drops, the biggest change of heart, the busiest day and month, and the game played most."""
    finished = TrackingEntry.objects.filter(user=user, finished_on__range=(start_date, end_date))
    by_finish = finished.order_by("finished_on", "id").values("media_id", "finished_on")
    first, last = by_finish.first(), by_finish.reverse().first()
    dated = finished.filter(started_on__isnull=False).annotate(span=_days_between("started_on", "finished_on"))
    # A film is watched in a day; the quickest is a work with more than one part to it.
    quick = (
        dated.exclude(media__media_type="movie").filter(progress__gt=1)
        .order_by("span", "-progress", "id").values("media_id", "span", "progress", media_type=F("media__media_type")).first()
    )
    long = dated.order_by("-span", "id").values("media_id", "span").first()
    # Wished for: added as planned, finished in the year; the wait runs from adding it to finishing it.
    added_as_planned = TrackingEvent.objects.filter(entry_id=OuterRef("pk"), kind="created", payload__to__status=TrackingEntry.Status.PLANNED)
    waited = (
        finished.filter(Exists(added_as_planned))
        .annotate(added_on=TruncDate("created_at"))
        .annotate(wait=ExpressionWrapper(F("finished_on") - F("added_on"), output_field=DurationField()))
        .filter(wait__gt=timedelta(0))
        .order_by("-wait", "id").values("media_id", "wait").first()
    )
    # A work once, by its highest playthrough finished in the year; its seasons are its own records.
    rewatched = (
        finished.filter(playthrough__gt=1).values("media_id").annotate(playthrough=Max("playthrough"), last=Max("finished_on"))
        .order_by("last", "media_id").values("media_id", "playthrough")
    )
    user_events = TrackingEvent.objects.filter(entry__user=user).annotate(
        change_source=Coalesce(KT("payload__source"), Value(""), output_field=TextField()),
    ).exclude(change_source__in=AUTOMATED_ACTIVITY_SOURCES).exclude(change_source__startswith="season_")
    in_year = _within(user_events, "occurred_at", start_date, end_date)
    dropped = (
        in_year.filter(kind="status_changed", payload__to=TrackingEntry.Status.DROPPED)
        .values_list("entry__media_id", flat=True).distinct()
    )
    json_type = lambda key: Func(F(f"payload__{key}"), function="jsonb_typeof", output_field=TextField())
    rescored = (
        in_year.filter(kind="score_changed")
        .annotate(from_type=json_type("from"), to_type=json_type("to"))
        .filter(from_type="number", to_type="number")
        .annotate(before=Cast(KT("payload__from"), FloatField()), after=Cast(KT("payload__to"), FloatField()))
        .annotate(change=Func(F("after") - F("before"), function="ABS", output_field=FloatField()))
        .filter(change__gt=0)
        .order_by("-change", "-occurred_at").values("before", "after", media_id=F("entry__media_id")).first()
    )
    game = (
        _records_made(user, start_date, end_date).filter(media__media_type="game", made__gt=0)
        .order_by("-made", "id").values("media_id", "made").first()
    )
    binge = _replay_binge(user, start_date, end_date)
    busiest_day = max(counts, key=lambda day: (counts[day], day), default=None)
    busiest_month = max((month for month in months if months[month]), key=lambda month: (months[month], month), default=None)
    return {
        "first_finished": first and {"media_id": first["media_id"], "date": first["finished_on"]},
        "last_finished": last and {"media_id": last["media_id"], "date": last["finished_on"]},
        "quickest": quick and {
            "media_id": quick["media_id"], "days": quick["span"].days + 1, "amount": float(quick["progress"]),
            "unit": PROGRESS_UNITS.get(quick["media_type"], "item"),
        },
        "longest": long and long["span"].days > 0 and {"media_id": long["media_id"], "days": long["span"].days + 1} or None,
        "longest_wait": waited and {"media_id": waited["media_id"], "days": waited["wait"].days},
        "rewatched": list(rewatched),
        "dropped": list(dropped),
        "change_of_heart": rescored and {"media_id": rescored["media_id"], "before": rescored["before"], "after": rescored["after"]},
        "busiest_day": busiest_day and {"date": busiest_day, "count": counts[busiest_day]},
        "busiest_month": busiest_month and busiest_month.strftime("%Y-%m"),
        "longest_game": game and {"media_id": game["media_id"], "hours": game["made"]},
        "binge": binge,
    }


def _replay_versus(scored) -> dict[str, Any]:
    """The user's scores against the provider's average for the same works, both out of ten: on average, the works
    they differ on most, and how the user's scores spread."""
    compared = scored.filter(media__average_score__isnull=False).annotate(
        provider=F("media__average_score"), gap=Cast("score", FloatField()) - F("media__average_score"),
    )
    totals = compared.aggregate(average_gap=Avg("gap"), count=Count("id"))
    widest = (
        compared.annotate(distance=Func(F("gap"), function="ABS", output_field=FloatField()))
        .order_by("-distance", "id").values("media_id", "score", "provider")[:6]
    )
    gaps = [{"media_id": row["media_id"], "score": float(row["score"]), "provider_score": row["provider"]} for row in widest]
    score_counts = scored.values(score_point=Cast(Round("score"), IntegerField())).annotate(count=Count("id")).order_by("score_point")
    return {**totals, "gaps": gaps, "score_counts": list(score_counts)}


def _quickest_new_release(user, works, year: int) -> dict[str, Any] | None:
    """The year's own release the user got to soonest: days from its release day to the first day they started or
    finished it. Only works with a whole release date count; the year's releases are few, so they are compared here."""
    released = dict(
        works.filter(release_year=year, release_date__regex=r"^\d{4}-\d{2}-\d{2}$").values_list("id", "release_date")
    )
    firsts = (
        TrackingEntry.objects.filter(user=user, media_id__in=list(released))
        .values("media_id").annotate(first=Least(Min("started_on"), Min("finished_on"))).order_by()
    )
    best = None
    for row in firsts:
        try:
            days = (row["first"] - date.fromisoformat(released[row["media_id"]])).days if row["first"] else -1
        except ValueError:
            continue
        if days >= 0 and (best is None or (days, row["media_id"]) < (best["days"], best["media_id"])):
            best = {"media_id": row["media_id"], "days": days}
    return best


def _replay_eras(user, works, year: int) -> dict[str, Any]:
    """How old the year's works were when the user got to them, the year's release they got to soonest, and the anime
    seasons it followed."""
    dated = works.filter(release_year__isnull=False)
    totals = dated.aggregate(
        new_count=Count("id", filter=Q(release_year=year)),
        old_count=Count("id", filter=Q(release_year__lt=year)),
        average_age=Avg(Value(year) - F("release_year"), filter=Q(release_year__lte=year), output_field=FloatField()),
    )
    oldest = dated.order_by("release_year", "id").values("id", "release_year")[:2]
    release_years = dated.filter(release_year__lte=year).values("release_year").annotate(count=Count("id")).order_by("release_year")
    seasons = (
        works.filter(media_type=MediaItem.MediaType.ANIME, release_year=year).exclude(season="")
        .values("season").annotate(count=Count("id")).order_by()
    )
    return {
        **totals,
        "oldest": [{"media_id": row["id"], "release_year": row["release_year"]} for row in oldest],
        "release_years": [{"year": row["release_year"], "count": row["count"]} for row in release_years],
        "quickest_new": _quickest_new_release(user, works, year),
        "anime_seasons": list(seasons),
    }


def _top_keys(rows, field: str, limit: int = 5) -> list[dict[str, Any]]:
    """The most shared values of a field, most first, ties by the value."""
    top = rows.values(field).annotate(count=Count("id")).order_by("-count", field)[:limit]
    return [{"key": row[field], "count": row["count"]} for row in top]


def _first_met(facets, earlier, kind: str) -> list[str]:
    """The year's most shared values of a kind that none of the works before it had."""
    before = MediaFacet.objects.filter(media__in=earlier, kind=kind).values("key")
    return [row["key"] for row in _top_keys(facets.filter(kind=kind).exclude(key__in=before), "key")]


def _replay_taste(works, earlier) -> dict[str, Any]:
    """The genres, studios and creators the year's works share most, the ones the works before the year never had,
    and where the works came from. A game's platforms are where it came out, not where the user played it, so they
    are left out."""
    facets = MediaFacet.objects.filter(media__in=works)
    return {
        "new_genres": _first_met(facets, earlier, MediaFacet.Kind.GENRE),
        "new_studios": _first_met(facets, earlier, MediaFacet.Kind.STUDIO),
        "new_creators": _first_met(facets, earlier, MediaFacet.Kind.CREATOR),
        "genres": _top_keys(facets.filter(kind=MediaFacet.Kind.GENRE), "key"),
        "studios": _top_keys(facets.filter(kind=MediaFacet.Kind.STUDIO), "key"),
        "creators": _top_keys(facets.filter(kind=MediaFacet.Kind.CREATOR), "key"),
        "sources": _top_keys(works.exclude(source=""), "source"),
        "languages": _top_keys(works.exclude(language=""), "language"),
    }


def _poster_colors(user, media_ids: list[int]) -> dict[int, str]:
    """Each work's poster color: the user's own poster's color where they set one, else the work's while it was taken
    from the poster the work has now. A work without either has none."""
    media = MediaItem.objects.only("id", "poster_url", "poster_point_color", "poster_point_color_revision").in_bulk(media_ids)
    custom = dict(
        UserMediaArtwork.objects.filter(user=user, media_id__in=media_ids).exclude(poster_revision="")
        .values_list("media_id", "poster_point_color")
    )
    colors = {work: custom.get(work) or stored_media_point_color(media[work], "poster", media[work].poster_url) for work in media}
    return {work: color.lower() for work, color in colors.items() if color}


def _replay_palette(user, top_works: list[tuple[int, int]], month_works: list[int]) -> list[dict[str, Any]]:
    """The year's colors with their weights, heaviest first: the top works' posters, weighed by their activity and
    nudged by their score, and the months' works when the top works give fewer than three colors.

    Activity counts up to twice the top works' median, so one work the year was spent on far more does not take over;
    a score lowers its weight by up to a quarter, and a work without one counts as halfway.
    """
    colors = _poster_colors(user, [work for work, _ in top_works] + month_works)
    counts = sorted(count for _, count in top_works)
    ceiling = 2 * counts[len(counts) // 2] if counts else 1
    scores = dict(
        _latest_per_work(TrackingEntry.objects.filter(user=user, season_number__isnull=True, score__isnull=False, media_id__in=[work for work, _ in top_works]))
        .values_list("media_id", "score")
    )
    heaviest = max((min(count, ceiling) for _, count in top_works), default=1)
    palette: dict[str, float] = {}
    for work, count in top_works:
        score = scores.get(work)
        nudge = 0.75 + 0.25 * (float(score) / 10 if score is not None else 0.5)
        weight = max(0.3, min(count, ceiling) / heaviest * nudge)
        if work in colors and colors[work] not in palette:
            palette[colors[work]] = round(weight, 2)
    for work in month_works:
        if len(palette) >= 3:
            break
        if work in colors and colors[work] not in palette:
            palette[colors[work]] = 0.5
    return [{"color": color, "weight": weight} for color, weight in sorted(palette.items(), key=lambda item: -item[1])]


def _replay_totals(user, start_date: date, end_date: date) -> dict[str, Any]:
    """The year's headline numbers, to set beside another year's."""
    _, minutes = _progress_made(user, start_date, end_date)
    finished = TrackingEntry.objects.filter(user=user, finished_on__range=(start_date, end_date)).values("media_id").distinct()
    return {
        "completed_count": finished.count(),
        "recorded_minutes": minutes,
        "active_days": len(activity_counts_by_day(user, start_date=start_date, end_date=end_date)),
    }


def replay_overview(user, year: int) -> dict[str, Any]:
    """A year looked back on: what was finished, started and made in it, and when. Works count once each."""
    start_date, end_date = date(year, 1, 1), date(year, 12, 31)
    works = TrackingEntry.objects.filter(user=user, season_number__isnull=True)
    finished_works = TrackingEntry.objects.filter(user=user, finished_on__range=(start_date, end_date)).values("media_id")
    started_works = TrackingEntry.objects.filter(user=user, started_on__range=(start_date, end_date)).values("media_id")
    scored = _latest_per_work(works.filter(score__isnull=False, media_id__in=finished_works))
    progress, minutes = _progress_made(user, start_date, end_date)
    counts = activity_counts_by_day(user, start_date=start_date, end_date=end_date)
    activities, month_works, episodes = _month_counts(user, start_date, end_date)
    work_activity: Counter[int] = Counter()
    for shares in month_works.values():
        work_activity.update(shares)
    # The works the year touched: anything done with them in it, a finish included.
    touched = MediaItem.objects.filter(id__in=list(work_activity))
    # The works known before the year: added, started or finished before it.
    earlier = TrackingEntry.objects.filter(user=user).filter(
        Q(created_at__date__lt=start_date) | Q(started_on__lt=start_date) | Q(finished_on__lt=start_date)
    ).values("media_id")
    # Works still under way, as they stand now, that the year spent time on.
    still_going = (
        _latest_per_work(works.filter(media_id__in=list(work_activity)))
        .filter(status__in=[TrackingEntry.Status.IN_PROGRESS, TrackingEntry.Status.PAUSED])
        .order_by("-updated_at", "id").values_list("media_id", flat=True)[:8]
    )
    lists = MediaList.objects.filter(user=user, created_at__date__range=(start_date, end_date)).order_by("created_at", "id")
    days = [start_date + timedelta(days=offset) for offset in range((end_date - start_date).days + 1)]
    month_starts = [date(year, month, 1) for month in range(1, 13)]
    month_tops = {
        # The work the month was spent on most; ties go to the one added to Plot first.
        month: min(month_works[month], key=lambda work: (-month_works[month][work], work), default=None)
        for month in month_starts
    }
    top_works = sorted(work_activity.items(), key=lambda item: (-item[1], item[0]))[:5]
    return {
        "year": year,
        "years": replay_years(user),
        "start_date": start_date,
        "end_date": end_date,
        "completed_count": finished_works.distinct().count(),
        "started_count": started_works.distinct().count(),
        "recorded_minutes": minutes,
        "progress": [{"unit": unit, "amount": amount} for unit, amount in sorted(progress.items()) if amount],
        "average_score": scored.aggregate(average=Avg(Cast("score", FloatField())))["average"],
        "previous": _replay_totals(user, date(year - 1, 1, 1), date(year - 1, 12, 31)) if year > 1 else None,
        "top_works": [{"media_id": work, "activity_count": count} for work, count in top_works],
        "months": [{**_month_row(month, activities, month_works, episodes), "media_id": month_tops[month]} for month in month_starts],
        "palette": _replay_palette(user, top_works, [work for work in month_tops.values() if work]),
        "highlights": _replay_highlights(user, start_date, end_date, counts, activities),
        "versus": _replay_versus(scored),
        "eras": _replay_eras(user, touched, year),
        "taste": _replay_taste(touched, MediaItem.objects.filter(id__in=earlier)),
        "still_going": list(still_going),
        "lists": {"count": lists.count(), "titles": list(lists.values_list("title", flat=True)[:3])},
        "activity": {
            "total_count": sum(counts.values()),
            "active_days": len(counts),
            "max_count": max(counts.values(), default=0),
            "longest_streak": _longest_streak(counts),
            "most_active_weekday": _most_active_weekday(counts),
            "days": [{"date": day, "count": counts.get(day, 0)} for day in days],
        },
    }
