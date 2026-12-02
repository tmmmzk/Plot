"""Replay: a year looked back on, counted in SQL as the stats screen's numbers are.

Only grouped rows come back to Python, and the year's own releases, which are few.
"""

from __future__ import annotations

from collections import Counter
from dataclasses import dataclass
from datetime import date, timedelta
from typing import Any

from django.db.models import (
    Avg, Case, Count, DurationField, Exists, ExpressionWrapper, F, FloatField, Func, IntegerField, Max, Min, OuterRef, Q,
    Subquery, Sum, TextField, Value, When,
)
from django.db.models.fields.json import KT
from django.db.models.functions import Cast, Coalesce, ExtractYear, Greatest, Least, Round, TruncDate
from django.utils import timezone

from apps.providers.normalization import PROGRESS_UNITS

from .activity import has_seasons, user_events
from .artwork_service import stored_media_point_color
from .categories import effective_category_expression
from .models import MediaFacet, MediaItem, MediaList, TrackingEntry, TrackingEvent, UserMediaArtwork
from .release_dates import exact_date
from .serializers import library_rows, with_work
from .stats import (
    active_day_rows, activity_counts_by_day, activity_counts_by_hour, dated_watches, day_start, days_of, latest_per_work,
    minutes_per_progress, month_counts, month_row, most_active_weekday, watch_activities, within_days,
)


# How much a year needs before Replay tells something general of it; below these it leaves that out.
COMPARED_SCORES = 5  # works scored by the user and by the provider, before the user is kinder or harsher than everyone
RECORDED_HOURS = 20  # hours of the day with activity, a day counted once an hour, before one of them is "mostly"
LAST_YEAR_WORKS = 5  # works finished the year before, before the year's categories are set beside them


def _sources(user) -> dict[str, tuple[Any, str]]:
    """What a year is made of, each with the field that dates it: records finished and started, watches, the events the
    user made (`user_events`) and lists made. `ReplayYear` reads each within its days, and `replay_years` lists the
    years they fall in, so a year with anything to show can be chosen."""
    records = TrackingEntry.objects.filter(user=user)
    return {
        "finished": (records, "finished_on"),
        "started": (records, "started_on"),
        "watches": (dated_watches(user), "watched_at"),
        "events": (user_events(user), "occurred_at"),
        "lists": (MediaList.objects.filter(user=user), "created_at"),
    }


@dataclass(frozen=True)
class ReplayYear:
    """One user's year. Every number Replay gives takes its rows from here, so each counts the same days."""

    user: Any
    number: int

    @property
    def start(self) -> date:
        return date(self.number, 1, 1)

    @property
    def end(self) -> date:
        return date(self.number, 12, 31)

    @property
    def previous(self) -> ReplayYear | None:
        return ReplayYear(self.user, self.number - 1) if self.number > 1 else None

    def rows(self, source: str):
        """A source's rows dated in the year: a day field by its day, a moment by its day in the server's zone."""
        rows, field = _sources(self.user)[source]
        if rows.model._meta.get_field(field).get_internal_type() == "DateField":
            return rows.filter(**{f"{field}__range": (self.start, self.end)})
        return within_days(rows, field, self.start, self.end)


def _longest_streak(counts: dict[date, int]) -> int:
    longest = streak = 0
    previous = None
    for day in sorted(counts):
        streak = streak + 1 if previous is not None and day - previous == timedelta(days=1) else 1
        longest = max(longest, streak)
        previous = day
    return longest


def _progress_step():
    """How far a progress change moved, a missing end counting as nothing."""
    return (
        Coalesce(Cast(KT("payload__to"), FloatField()), Value(0.0))
        - Coalesce(Cast(KT("payload__from"), FloatField()), Value(0.0))
    )


def _json_type(key: str):
    """The JSON type of a payload value: "number", "null" and so on."""
    return Func(F(f"payload__{key}"), function="jsonb_typeof", output_field=TextField())


def _records_made(year: ReplayYear):
    """The records but TV seasons and series with seasons that could have made progress in the year, each with the
    progress it made (`made`).

    A record counts the changes the user made to its progress in the year, never below nothing; a record whose
    progress the user had not changed by the year's end (a film added as watched) counts all it had then on its
    finishing day. Later edits so leave a past year as it was. Progress added with a record that is not finished,
    or finished on a day nobody knows, was made before Plot knew of it and is left out. TV seasons count their
    watches instead.
    """
    changes = user_events(year.user).filter(kind="progress_changed", entry_id=OuterRef("pk"))
    after_year = day_start(year.end + timedelta(days=1))
    # The progress at the year's end: where the user's first later change started from, or the progress now.
    first_later = (
        changes.filter(occurred_at__gte=after_year).order_by("occurred_at", "id")
        .annotate(before=Coalesce(Cast(KT("payload__from"), FloatField()), Value(0.0))).values("before")[:1]
    )
    at_year_end = Coalesce(Subquery(first_later, output_field=FloatField()), Cast("progress", FloatField()))
    change_in_year = Subquery(
        year.rows("events").filter(kind="progress_changed", entry_id=OuterRef("pk"))
        .values("entry_id")
        .annotate(net=Sum(_progress_step()))
        .values("net"),
        output_field=FloatField(),
    )
    made = Case(
        When(Exists(changes.filter(occurred_at__lt=after_year)), then=Greatest(Coalesce(change_in_year, Value(0.0)), Value(0.0))),
        When(finished_on__range=(year.start, year.end), then=at_year_end),
        default=Value(0.0),
    )
    # Only a record changed in the year or finished in it can have made progress in it. The others are left out before
    # their changes are looked through, as most of a library is not touched in a given year.
    relevant = Q(finished_on__range=(year.start, year.end)) | Exists(year.rows("events").filter(kind="progress_changed", entry_id=OuterRef("pk")))
    tv = Q(media__media_type="tv")
    return (
        TrackingEntry.objects.filter(user=year.user).filter(relevant)
        .exclude(tv & (Q(season_number__isnull=False) | has_seasons())).annotate(made=made)
    )


@dataclass(frozen=True)
class Made:
    """A work's progress made in the year, in its unit, and that progress as time (none for games and books)."""

    media_type: str
    amount: float
    minutes: float


def _made_by_work(year: ReplayYear) -> dict[int, Made]:
    """Each work's progress made in the year: TV seasons by the watches dated in it, other records as `_records_made`
    counts them. Counted once, as the year's totals and the works picked out of it all read it."""
    watches = (
        year.rows("watches")
        .values(media_id=F("entry__media_id"), media_type=F("entry__media__media_type"))
        .annotate(amount=Count("id"), minutes=Sum(minutes_per_progress("entry__media", games=False)))
        .order_by()
    )
    # `made` is written once: the database works out an expression again wherever it is used, and this one looks through
    # each record's changes. A work's runtime is one, so its time is its progress times it, and a work that made none is
    # left out here rather than by filtering on `made`.
    records = (
        _records_made(year)
        .values("media_id", media_type=F("media__media_type"), per=minutes_per_progress(games=False))
        .annotate(amount=Sum("made"))
        .order_by()
    )
    made: dict[int, Made] = {}
    for row in watches:
        made[row["media_id"]] = Made(row["media_type"], float(row["amount"] or 0), float(row["minutes"] or 0))
    for row in records:
        amount = float(row["amount"] or 0)
        if amount > 0:
            before = made.get(row["media_id"], Made(row["media_type"], 0.0, 0.0))
            made[row["media_id"]] = Made(before.media_type, before.amount + amount, before.minutes + amount * float(row["per"] or 0))
    return made


def _progress_made(made: dict[int, Made]) -> tuple[dict[str, float], float]:
    """The progress made in the year, by unit, and as time."""
    amounts: Counter[str] = Counter()
    for work in made.values():
        amounts[PROGRESS_UNITS.get(work.media_type, "item")] += work.amount
    return dict(amounts), sum(work.minutes for work in made.values())


def replay_years(user) -> list[int]:
    """The years with anything to look back on (`_sources`), newest first, and always this year."""
    # One query: each source's years, in the server's zone, merged by the database.
    first, *rest = (
        rows.filter(**{f"{field}__isnull": False}).annotate(year=ExtractYear(field)).order_by().values_list("year", flat=True)
        for rows, field in _sources(user).values()
    )
    return sorted({timezone.localdate().year, *first.union(*rest)}, reverse=True)


def _days_between(start: str, end: str):
    return ExpressionWrapper(F(end) - F(start), output_field=DurationField())


def _replay_binge(year: ReplayYear) -> dict[str, Any] | None:
    """The most episodes of one work watched in one day: a TV season's watches, or an anime's episodes counted up one
    step at a time that day. A progress typed in at once may be catching up on past viewing, so it does not count: an
    anime's jump is left out, and a TV season's watches saved at the same moment count once, as activities do.
    Three or more make a binge."""
    watched = (
        year.rows("watches")
        .values(media_id=F("entry__media_id"), day=TruncDate("watched_at")).annotate(episodes=watch_activities())
        .order_by("-episodes", "day").first()
    )
    progressed = (
        year.rows("events")
        .filter(kind="progress_changed", entry__media__media_type=MediaItem.MediaType.ANIME, activity_source="progress_adjustment")
        .annotate(step=Greatest(_progress_step(), Value(0.0)))
        .values(media_id=F("entry__media_id"), day=TruncDate("occurred_at")).annotate(episodes=Sum("step"))
        .order_by("-episodes", "day").first()
    )
    best = max((row for row in (watched, progressed) if row), key=lambda row: (row["episodes"], row["day"]), default=None)
    if not best or best["episodes"] < 3:
        return None
    return {"media_id": best["media_id"], "date": best["day"], "episodes": int(best["episodes"])}


def _replay_highlights(year: ReplayYear, made: dict[int, Made], scores: dict[int, Any], counts: dict[date, int], months) -> dict[str, Any]:
    """The year's records worth a card: its first and last finish, the quickest and the longest, the longest wait,
    rewatches, drops, the biggest change of heart, the busiest day and month, the game played most and the work the
    most time went to."""
    finished = year.rows("finished")
    by_finish = finished.order_by("finished_on", "id").values("media_id", "finished_on")
    first, last = by_finish.first(), by_finish.reverse().first()
    dated = finished.filter(started_on__isnull=False).annotate(span=_days_between("started_on", "finished_on"))
    # A film is watched in a day; the quickest is a work with more than one part to it.
    quick = (
        dated.exclude(media__media_type="movie").filter(progress__gt=1)
        .order_by("span", "-progress", "id").values("media_id", "span", "progress", media_type=F("media__media_type")).first()
    )
    long = dated.order_by("-span", "id").values("media_id", "span").first()
    # Wished for: added as planned, finished in the year; the wait runs from adding it, or from its release when it was
    # added before it came out, to finishing it. Waiting for a work to come out is not putting it off. A release known
    # only to the month or the year cannot be told apart, so the wait then runs from adding it. These are few, so the
    # release day is read here by the release dates' own rule; a few days on the list is not a wait.
    added_as_planned = TrackingEvent.objects.filter(entry_id=OuterRef("pk"), kind="created", payload__to__status=TrackingEntry.Status.PLANNED)
    waited = None
    wished = finished.filter(Exists(added_as_planned)).order_by("id").values("media_id", "created_at", "finished_on", release=F("media__release_date"))
    for row in wished:
        added = timezone.localdate(row["created_at"])
        days = (row["finished_on"] - max(added, exact_date(row["release"]) or added)).days
        if days >= 30 and (waited is None or days > waited["days"]):
            waited = {"media_id": row["media_id"], "days": days}
    # A TV season counts its own playthroughs, so a work is watched again only when one of its regular seasons is:
    # watching a new season is not, and specials stay out as they stay out of the work's progress. Each rewatch is
    # set beside the same season (or the work, without seasons) first finished before the year.
    season = Coalesce("season_number", Value(-1))
    first_seen = (
        TrackingEntry.objects.filter(user=year.user, media_id=OuterRef("media_id"), finished_on__lt=year.start)
        .annotate(season=season).filter(season=OuterRef("season"))
        .order_by("finished_on").values("finished_on")[:1]
    )
    rewatches = (
        finished.filter(playthrough__gt=1).exclude(season_number=0).annotate(season=season)
        .values("media_id", "season").annotate(playthrough=Max("playthrough"), last=Max("finished_on"))
        .annotate(first_seen=Subquery(first_seen)).order_by()
    )
    # A work once, by its highest playthrough finished in the year and the earliest its rewatched seasons were first
    # seen. Highest scored first, as the works one went back to are best told by the one liked most.
    by_work: dict[int, dict[str, Any]] = {}
    for row in rewatches:
        work = by_work.setdefault(row["media_id"], {"media_id": row["media_id"], "playthrough": 0, "last": row["last"], "first_seen": None})
        work["playthrough"] = max(work["playthrough"], row["playthrough"])
        work["last"] = max(work["last"], row["last"])
        work["first_seen"] = min((day for day in (work["first_seen"], row["first_seen"]) if day), default=None)
    rewatched = sorted(
        by_work.values(),
        key=lambda row: (row["media_id"] not in scores, -scores.get(row["media_id"], 0), row["last"], row["media_id"]),
    )
    reunion = min((row for row in rewatched if row["first_seen"]), key=lambda row: row["first_seen"].year, default=None)
    in_year = year.rows("events")
    # Each work once, the one dropped last first.
    dropped = (
        in_year.filter(kind="status_changed", payload__to=TrackingEntry.Status.DROPPED)
        .values(work=F("entry__media_id")).annotate(last=Max("occurred_at"))
        .order_by("-last", "work").values_list("work", flat=True)
    )
    rescored = (
        in_year.filter(kind="score_changed")
        .annotate(from_type=_json_type("from"), to_type=_json_type("to"))
        .filter(from_type="number", to_type="number")
        .annotate(before=Cast(KT("payload__from"), FloatField()), after=Cast(KT("payload__to"), FloatField()))
        .annotate(change=Func(F("after") - F("before"), function="ABS", output_field=FloatField()))
        # Half a point is a correction, not a change of heart.
        .filter(change__gte=1)
        .order_by("-change", "-occurred_at").values("before", "after", media_id=F("entry__media_id")).first()
    )
    # A game's hours over all its playthroughs in the year.
    game = min((work for work, row in made.items() if row.media_type == "game"), key=lambda work: (-made[work].amount, work), default=None)
    binge = _replay_binge(year)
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
        "longest_wait": waited,
        "rewatched": [
            {"media_id": row["media_id"], "playthrough": row["playthrough"], "first_year": row["first_seen"] and row["first_seen"].year}
            for row in rewatched
        ],
        # The rewatch first finished longest before the year; ties go to the one scored highest, as above.
        "reunion": reunion and {"media_id": reunion["media_id"], "first_year": reunion["first_seen"].year},
        "dropped": list(dropped),
        "change_of_heart": rescored and {"media_id": rescored["media_id"], "before": rescored["before"], "after": rescored["after"]},
        "busiest_day": busiest_day and {"date": busiest_day, "count": counts[busiest_day]},
        "busiest_month": busiest_month and busiest_month.strftime("%Y-%m"),
        "longest_game": game and {"media_id": game, "hours": made[game].amount},
        "binge": binge,
        "most_time": _most_time(made),
    }


def _most_time(made: dict[int, Made]) -> dict[str, Any] | None:
    """The work the year spent the most time on: its progress made in the year as time, as the year's total counts it.
    Games and books have no time here, as they have none in the total."""
    work = min((work for work, row in made.items() if row.minutes > 0), key=lambda work: (-made[work].minutes, work), default=None)
    return work and {
        "media_id": work, "minutes": made[work].minutes, "amount": made[work].amount, "unit": PROGRESS_UNITS.get(made[work].media_type, "item"),
    }


def _replay_versus(year: ReplayYear, scored) -> dict[str, Any]:
    """The user's scores against the provider's average for the same works, both out of ten: on average and the works
    they differ on most, when there are enough of them (`COMPARED_SCORES`); and how the user's scores spread."""
    compared = scored.filter(media__average_score__isnull=False).annotate(
        provider=F("media__average_score"), gap=Cast("score", FloatField()) - F("media__average_score"),
    )
    totals = compared.aggregate(average_gap=Avg("gap"), count=Count("id"))
    if totals["count"] < COMPARED_SCORES:
        return {"average_gap": None, "gaps": [], **_score_spread(year, scored)}
    widest = (
        compared.annotate(distance=Func(F("gap"), function="ABS", output_field=FloatField()))
        .order_by("-distance", "id").values("media_id", "score", "provider")[:6]
    )
    gaps = [{"media_id": row["media_id"], "score": float(row["score"]), "provider_score": row["provider"]} for row in widest]
    return {"average_gap": totals["average_gap"], "gaps": gaps, **_score_spread(year, scored)}


def _score_spread(year: ReplayYear, scored) -> dict[str, Any]:
    """How the user's scores of the year's works spread, and the works scored ten, by the day each was first finished in
    the year (the scored record may be an earlier playthrough)."""
    score_counts = scored.values(score_point=Cast(Round("score"), IntegerField())).annotate(count=Count("id")).order_by("score_point")
    first_finished = year.rows("finished").filter(media_id=OuterRef("media_id")).order_by("finished_on").values("finished_on")[:1]
    perfect = scored.filter(score=10).annotate(day=Subquery(first_finished)).order_by("day", "media_id").values_list("media_id", flat=True)
    return {"score_counts": list(score_counts), "perfect": list(perfect)}


def _quickest_new_release(year: ReplayYear, works) -> dict[str, Any] | None:
    """The year's own release the user got to soonest: days from its release day to the first day they started or
    finished it within the year, as a work added in the year may be started only the next. Only works with a whole
    release date count; the year's releases are few, so they are compared here."""
    released = {
        work: day for work, value in works.filter(release_year=year.number).values_list("id", "release_date") if (day := exact_date(value))
    }
    firsts = (
        TrackingEntry.objects.filter(user=year.user, media_id__in=list(released))
        .values("media_id")
        .annotate(first=Least(Min("started_on", filter=Q(started_on__lte=year.end)), Min("finished_on", filter=Q(finished_on__lte=year.end))))
        .order_by()
    )
    best = None
    for row in firsts:
        days = (row["first"] - released[row["media_id"]]).days if row["first"] else -1
        if days >= 0 and (best is None or (days, row["media_id"]) < (best["days"], best["media_id"])):
            best = {"media_id": row["media_id"], "days": days}
    return best


def _replay_eras(year: ReplayYear, works) -> dict[str, Any]:
    """How old the year's works were when the user got to them, the year's release they got to soonest, and the anime
    seasons it followed."""
    number = year.number
    dated = works.filter(release_year__isnull=False)
    # A work whose release now reads as after the year was not old then.
    released = dated.filter(release_year__lte=number)
    totals = dated.aggregate(
        new_count=Count("id", filter=Q(release_year=number)),
        old_count=Count("id", filter=Q(release_year__lt=number)),
        average_age=Avg(Value(number) - F("release_year"), filter=Q(release_year__lte=number), output_field=FloatField()),
    )
    oldest = released.order_by("release_year", "id").values("id", "release_year").first()
    release_years = released.values("release_year").annotate(count=Count("id")).order_by("release_year")
    seasons = (
        works.filter(media_type=MediaItem.MediaType.ANIME, release_year=number).exclude(season="")
        .values("season").annotate(count=Count("id")).order_by()
    )
    return {
        **totals,
        "oldest": oldest and {"media_id": oldest["id"], "release_year": oldest["release_year"]},
        "release_years": [{"year": row["release_year"], "count": row["count"]} for row in release_years],
        "quickest_new": _quickest_new_release(year, works),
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


def _finished_categories(year: ReplayYear | None) -> Counter[str]:
    """The works finished in the year, the works the completed count counts, by their category as the library shows it;
    none for no year. A season finished counts its work, under the series record's category when there is one finished,
    the latest playthrough's."""
    if year is None:
        return Counter()
    categories: dict[int, str] = {}
    rows = year.rows("finished").annotate(category=effective_category_expression()).order_by("playthrough").values_list("media_id", "season_number", "category")
    for work, season, category in rows:
        if season is None or work not in categories:
            categories[work] = category
    return Counter(categories.values())


def _grown_category(now: Counter[str], before: Counter[str]) -> str | None:
    """The category whose share of the works finished grew most since the year before, by five points or more and by
    two works or more, so one work more among few is not a change of taste; none without works finished in either year
    or without such a rise."""
    total, earlier = sum(now.values()), sum(before.values())
    if not total or not earlier:
        return None
    change = {key: now[key] / total - before[key] / earlier for key in now if now[key] - before[key] >= 2}
    # Ties go to the category finished most, then by name.
    key = min(change, key=lambda key: (-change[key], -now[key], key), default=None)
    return key if key is not None and change[key] >= 0.05 else None


def _leader(counts: Counter[str]) -> str | None:
    """The key with the most, none when another has as many."""
    most = max(counts.values(), default=0)
    leaders = [key for key, count in counts.items() if count == most]
    return leaders[0] if most > 0 and len(leaders) == 1 else None


def _category_trend(now: Counter[str], before: Counter[str] | None) -> dict[str, Any] | None:
    """What the categories finished say of the year, one finding for the page to word: beside the year before when it
    finished enough to compare (`before`), else of the year alone. None without works finished in the year.

    Beside the year before, the first that comes true: the first category changed, a category grew (`_grown_category`)
    from none or from some, the same first holds most of the year (70% or more) or simply leads. Alone: one category
    holds most of the year, none holds even 40% (or two lead alike), or one leads."""
    total = sum(now.values())
    if not total:
        return None
    first = _leader(now)
    share = now[first] / total if first else 0
    mostly, spread = share >= 0.7, share < 0.4

    def trend(kind: str, key: str | None = None, previous_key: str | None = None) -> dict[str, Any]:
        return {"kind": kind, "key": key, "previous_key": previous_key}

    if before is None:
        return trend("spread") if spread else trend("mostly" if mostly else "first", first)
    last, grown = _leader(before), _grown_category(now, before)
    if first and last and first != last:
        return trend("first_changed", first, last)
    if grown:
        return trend("grew" if before[grown] else "started", grown)
    if first and first == last and not spread:
        return trend("still_mostly" if mostly else "still_first", first)
    return trend("similar")


def _replay_taste(year: ReplayYear, works, earlier, scores: dict[int, Any], rank: Counter[int]) -> dict[str, Any]:
    """The genres, studios and creators the year's works share most with the works of the first of each, the ones the
    works before the year never had, where the works came from, and the categories finished beside last year's. A
    game's platforms are where it came out, not where the user played it, so they are left out."""
    facets = MediaFacet.objects.filter(media__in=works)
    now, before = _finished_categories(year), _finished_categories(year.previous)
    # The year before is set beside this one only when it finished enough to.
    compared = sum(before.values()) >= LAST_YEAR_WORKS
    categories = sorted(now.keys() | (before.keys() if compared else set()), key=lambda key: (-now[key], -before[key], key))
    lists = {
        "genres": _top_keys(facets.filter(kind=MediaFacet.Kind.GENRE), "key"),
        "studios": _top_keys(facets.filter(kind=MediaFacet.Kind.STUDIO), "key"),
        "creators": _top_keys(facets.filter(kind=MediaFacet.Kind.CREATOR), "key"),
        "sources": _top_keys(works.exclude(source=""), "source"),
    }
    kinds = {"genres": MediaFacet.Kind.GENRE, "studios": MediaFacet.Kind.STUDIO, "creators": MediaFacet.Kind.CREATOR}
    # The first value of each list by its works, up to three: the user's highest scored first, then those the year was
    # spent on most.
    led = {name: [] for name in lists}
    for name, rows in lists.items():
        if rows:
            first = rows[0]["key"]
            led[name] = list(works.filter(source=first).values_list("id", flat=True) if name == "sources" else (
                facets.filter(kind=kinds[name], key=first).values_list("media_id", flat=True)
            ))
    return {
        **lists,
        "leader_works": {name: sorted(ids, key=lambda work: (-scores.get(work, -1), -rank[work], work))[:3] for name, ids in led.items()},
        "categories": [{"key": key, "count": now[key], "previous_count": before[key] if compared else None} for key in categories],
        "category_trend": _category_trend(now, before if compared else None),
        "new_genres": _first_met(facets, earlier, MediaFacet.Kind.GENRE),
        "new_studios": _first_met(facets, earlier, MediaFacet.Kind.STUDIO),
        "new_creators": _first_met(facets, earlier, MediaFacet.Kind.CREATOR),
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


def _replay_palette(user, top_works: list[tuple[int, int]], month_works: list[int], scores: dict[int, Any]) -> list[dict[str, Any]]:
    """The year's colors with their weights, heaviest first: the top works' posters, weighed by their activity and
    nudged by their score, and the months' works when the top works give fewer than three colors.

    Activity counts up to twice the top works' median, so one work the year was spent on far more does not take over;
    a score lowers its weight by up to a quarter, and a work without one counts as halfway.
    """
    colors = _poster_colors(user, [work for work, _ in top_works] + month_works)
    counts = sorted(count for _, count in top_works)
    ceiling = 2 * counts[len(counts) // 2] if counts else 1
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


def _recorded_hours(by_hour: dict[tuple[date, int | None], int]) -> list[int]:
    """For each hour of the day, 0 to 23, the days with activity recorded in it (`activity_counts_by_hour`): a day counts
    once for each hour, so an evening of catching up counts once. A finish has no hour."""
    hours = [0] * 24
    for _day, hour in by_hour:
        if hour is not None:
            hours[hour] += 1
    return hours


def _peak_hour(hours: list[int]) -> int | None:
    """The hour the year was recorded in most, the earliest of a tie; none with too few recorded (`RECORDED_HOURS`)."""
    return hours.index(max(hours)) if sum(hours) >= RECORDED_HOURS else None


def _completed_count(year: ReplayYear) -> int:
    return year.rows("finished").values("media_id").distinct().count()


def _replay_totals(year: ReplayYear) -> dict[str, Any]:
    """Another year's headline numbers, counted as the year's own are, to set beside them."""
    return {
        "completed_count": _completed_count(year),
        "recorded_minutes": _progress_made(_made_by_work(year))[1],
        "active_days": len(activity_counts_by_day(year.user, start_date=year.start, end_date=year.end)),
    }


def replay_overview(user, number: int) -> dict[str, Any]:
    """A year looked back on: what was finished, started and made in it, and when. Works count once each."""
    year = ReplayYear(user, number)
    start_date, end_date = year.start, year.end
    works = TrackingEntry.objects.filter(user=user, season_number__isnull=True)
    scored = latest_per_work(works.filter(score__isnull=False, media_id__in=year.rows("finished").values("media_id")))
    made = _made_by_work(year)
    progress, minutes = _progress_made(made)
    by_hour = activity_counts_by_hour(user, start_date=start_date, end_date=end_date)
    counts = days_of(by_hour)
    hours = _recorded_hours(by_hour)
    activities, month_works, episodes = month_counts(user, start_date, end_date)
    # The works the year was spent watching, reading or playing: finished in it, or with progress made in it (`made`,
    # the year's net gain, so progress raised and then taken back, as a slip undone, is none). Adding a work, scoring it
    # or noting it is activity, but not time spent on it. The works and months picked out are of these; the months'
    # counts keep all activity.
    seen = {*year.rows("finished").values_list("media_id", flat=True), *made}
    seen_shares = {month: Counter({work: count for work, count in shares.items() if work in seen}) for month, shares in month_works.items()}
    work_activity: Counter[int] = Counter()
    for shares in seen_shares.values():
        work_activity.update(shares)
    touched = MediaItem.objects.filter(id__in=seen)
    # The user's score of each of these works, as the library shows it: its latest record with one.
    scores = dict(latest_per_work(works.filter(score__isnull=False, media_id__in=seen)).values_list("media_id", "score"))
    # The works known before the year: added, started or finished before it.
    earlier = TrackingEntry.objects.filter(user=user).filter(
        Q(created_at__date__lt=start_date) | Q(started_on__lt=start_date) | Q(finished_on__lt=start_date)
    ).values("media_id")
    # Works still under way, as they stand now, that the year spent time on.
    still_going = (
        latest_per_work(works.filter(media_id__in=list(work_activity)))
        .filter(status__in=[TrackingEntry.Status.IN_PROGRESS, TrackingEntry.Status.PAUSED])
        .order_by("-updated_at", "id").values_list("media_id", flat=True)[:8]
    )
    lists = year.rows("lists").order_by("created_at", "id")
    month_starts = [date(number, month, 1) for month in range(1, 13)]
    month_tops = {
        # The work the month was spent on most; ties go to the one added to Plot first.
        month: min(seen_shares.get(month, ()), key=lambda work: (-seen_shares[month][work], work), default=None)
        for month in month_starts
    }
    top_works = sorted(work_activity.items(), key=lambda item: (-item[1], item[0]))[:5]
    replay = {
        "year": number,
        "years": replay_years(user),
        "start_date": start_date,
        "end_date": end_date,
        "completed_count": _completed_count(year),
        "recorded_minutes": minutes,
        "progress": [{"unit": unit, "amount": amount} for unit, amount in sorted(progress.items()) if amount],
        "average_score": scored.aggregate(average=Avg(Cast("score", FloatField())))["average"],
        "previous": year.previous and _replay_totals(year.previous),
        "top_works": [{"media_id": work, "activity_count": count} for work, count in top_works],
        "months": [{**month_row(month, activities, month_works, episodes), "media_id": month_tops[month]} for month in month_starts],
        "palette": _replay_palette(user, top_works, [work for work in month_tops.values() if work], scores),
        "highlights": _replay_highlights(year, made, scores, counts, activities),
        "versus": _replay_versus(year, scored),
        "eras": _replay_eras(year, touched),
        "taste": _replay_taste(year, touched, MediaItem.objects.filter(id__in=earlier), scores, work_activity),
        "still_going": list(still_going),
        "lists": {"count": lists.count(), "first": list(lists.values("id", "title")[:3])},
        "activity": {
            "total_count": sum(counts.values()),
            "active_days": len(counts),
            "max_count": max(counts.values(), default=0),
            "longest_streak": _longest_streak(counts),
            "most_active_weekday": most_active_weekday(counts),
            "hours": hours,
            "peak_hour": _peak_hour(hours),
            "days": active_day_rows(counts),
        },
    }
    return {**replay, "works": _replay_works(user, replay)}


# The parts of a year's look back that name works by a list of their media IDs; the rest name them by `media_id`. A new
# list goes here, and its test names a work only that list holds.
WORK_LISTS = {"dropped", "perfect", "still_going"}


def _named_works(value, key: str | None = None):
    """Every media ID the look back names a work by."""
    if isinstance(value, dict):
        if key == "leader_works":
            for ids in value.values():
                yield from ids
            return
        for name, part in value.items():
            if name == "media_id" and part is not None:
                yield part
            else:
                yield from _named_works(part, name)
    elif isinstance(value, list):
        if key in WORK_LISTS:
            yield from value
            return
        for part in value:
            yield from _named_works(part)


def _replay_works(user, replay: dict[str, Any]) -> list[dict[str, Any]]:
    """The library row the screen draws each named work by, for the works the user still has: the work's latest
    playthrough, among its series and season records alike, and the one recorded first of those."""
    records = list(with_work(TrackingEntry.objects.filter(user=user, media_id__in=set(_named_works(replay)))).defer("notes"))
    shown: dict[int, int] = {}
    for entry in sorted(records, key=lambda entry: (-entry.playthrough, entry.id)):
        shown.setdefault(entry.media_id, entry.id)
    return library_rows(user, records, shown=list(shown.values()))
