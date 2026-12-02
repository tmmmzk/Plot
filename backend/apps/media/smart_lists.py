"""Rule validation and library matching for smart media lists."""

from collections.abc import Callable, Sequence
from datetime import date, timedelta
from decimal import Decimal, InvalidOperation
from typing import Any

from django.db.models import Case, CharField, Count, DecimalField, Exists, F, OuterRef, Q, Subquery, Value, When
from django.db.models.functions import Coalesce, Greatest
from django.utils import timezone

from apps.core.models import UserPreferences
from apps.providers.genres import rule_genre_keys

from .categories import effective_category_expression
from .library_list import collated_title
from .media_summary import MAX_COUNT
from .models import MediaFacet, MediaItem, MediaList, MediaListItem, ReleaseEvent, TrackingEntry
from .release_dates import upcoming_release_q
from .tracking_state import MAX_REPEATS

MAX_SMART_LIST_ITEMS = 500
MAX_VALUES = 50
MAX_VALUE_LENGTH = 160

# field: (lookup, allowed values). None means the values come from the library itself.
CHOICE_FIELDS: dict[str, tuple[str, list[str] | None]] = {
    "status": ("status", TrackingEntry.Status.values),
    "category": ("effective_category", MediaItem.MediaType.values),
    "release_status": ("media__release_status", ["ongoing", "finished", "upcoming", "cancelled", "hiatus"]),
    "season": ("media__season", ["WINTER", "SPRING", "SUMMER", "FALL"]),
    "format": ("media__media_format", None),
    "source": ("media__source", None),
}
# field: what "yes" means, built when the rules run so time-based answers stay current. Picking both
# answers matches everything.
PRESENCE_FIELDS: dict[str, Callable[[], Q]] = {
    "has_score": lambda: Q(score__isnull=False),
    "has_notes": lambda: ~Q(notes=""),
    # Same test as the next-release line on library cards: any event still ahead, a date-only one
    # until its day ends.
    "upcoming_release": lambda: Q(Exists(ReleaseEvent.objects.filter(
        upcoming_release_q(timezone.now()),
        media_id=OuterRef("media_id"),
    ))),
}
PRESENCE_VALUES = ["yes", "no"]
FACET_FIELDS = {
    "genre": MediaFacet.Kind.GENRE,
    "studio": MediaFacet.Kind.STUDIO,
    "creator": MediaFacet.Kind.CREATOR,
    "platform": MediaFacet.Kind.PLATFORM,
    "publisher": MediaFacet.Kind.PUBLISHER,
    "language": MediaFacet.Kind.LANGUAGE,
}
# field: (lookup, value kind, lower bound, upper bound)
RANGE_FIELDS: dict[str, tuple[str, str, Any, Any]] = {
    "score": ("score", "number", Decimal(0), Decimal(10)),
    "release_year": ("media__release_year", "integer", 1, 9999),
    # Stored as "repeats"; compares the work's latest playthrough, the number shown as "N회차".
    "repeats": ("latest_playthrough", "integer", 1, MAX_REPEATS),
    "progress": ("progress_percent", "number", Decimal(0), Decimal(100)),
    "started_on": ("started_on", "date", None, None),
    "finished_on": ("finished_on", "date", None, None),
    "added_on": ("created_at__date", "date", None, None),
    "duration": ("media__duration_minutes", "integer", 1, 10_000),
    "episode_count": ("media__episode_count", "integer", 1, MAX_COUNT),
    "page_count": ("media__page_count", "integer", 1, MAX_COUNT),
    "average_score": ("media__average_score", "number", Decimal(0), Decimal(10)),
}
# Date ranges relative to today in the server's time zone, like the absolute "added on" dates.
DATE_PERIODS = ("this_year", "last_year", "this_month", "last_month", "last_days", "before_days")
# Periods counted in days; the count is kept with the rule.
DAY_PERIODS = ("last_days", "before_days")
MAX_PERIOD_DAYS = 36_500
CONDITION_FIELDS = (*CHOICE_FIELDS, *PRESENCE_FIELDS, *FACET_FIELDS, *RANGE_FIELDS)
# Each field can be used once, so rules never need more conditions than there are fields. The cap only
# turns away oversized payloads before each condition is validated.
MAX_CONDITIONS = len(CONDITION_FIELDS)
# Within a year, newer release dates first. Only ISO-shaped dates are compared: a year alone or free text
# ("Sep 24, 2019" from Open Library) would sort above real dates, so those come after the dated works.
RELEASE_DATE = Case(
    When(media__release_date__regex=r"^\d{4}-\d{2}(-\d{2})?$", then=F("media__release_date")),
    output_field=CharField(),
)
SORT_ORDERS = {
    "recent": [F("updated_at").desc()],
    # Every order ends on the title, so the title order needs nothing before it.
    "title": [],
    "release": [F("media__release_year").desc(nulls_last=True), RELEASE_DATE.desc(nulls_last=True)],
    "finished": [F("finished_on").desc(nulls_last=True)],
    "score": [F("score").desc(nulls_last=True)],
    "added": [F("created_at").desc()],
}
DEFAULT_SORT = "recent"
# Orders a result limit can pick by. Title order would only cut the list at an arbitrary letter.
LIMIT_ORDERS = ("score", "finished", "added", "release", "recent")


class SmartListRuleError(ValueError):
    pass


def _range_value(field: str, value: Any) -> Any:
    _, kind, lower, upper = RANGE_FIELDS[field]
    if value is None or value == "":
        return None
    if isinstance(value, bool):
        raise SmartListRuleError("조건 값이 올바르지 않습니다")
    try:
        if kind == "date":
            return date.fromisoformat(str(value)).isoformat()
        if kind == "integer":
            if isinstance(value, float) and not value.is_integer():
                raise ValueError
            parsed = int(value)
        else:
            parsed = Decimal(str(value))
            if not parsed.is_finite():
                raise ValueError
    except (TypeError, ValueError, InvalidOperation) as exc:
        raise SmartListRuleError("조건 값이 올바르지 않습니다") from exc
    if parsed < lower or parsed > upper:
        raise SmartListRuleError("조건 값이 허용 범위를 벗어났습니다")
    return float(parsed) if kind == "number" else parsed


def _condition(raw: Any) -> dict[str, Any]:
    if not isinstance(raw, dict):
        raise SmartListRuleError("조건 형식이 올바르지 않습니다")
    field = raw.get("field")
    if not isinstance(field, str):
        raise SmartListRuleError("지원하지 않는 조건입니다")
    if field in CHOICE_FIELDS or field in PRESENCE_FIELDS or field in FACET_FIELDS:
        values = raw.get("values")
        if not isinstance(values, list) or not values:
            raise SmartListRuleError("조건 값을 하나 이상 선택해 주세요")
        if len(values) > MAX_VALUES:
            raise SmartListRuleError(f"조건 값은 {MAX_VALUES}개까지 선택할 수 있습니다")
        allowed = None
        if field in CHOICE_FIELDS:
            allowed = CHOICE_FIELDS[field][1]
        elif field in PRESENCE_FIELDS:
            allowed = PRESENCE_VALUES
        if any(not isinstance(value, str) for value in values):
            raise SmartListRuleError("조건 값이 올바르지 않습니다")
        # Stored values and facet keys are stripped, so padded values would never match.
        values = [value.strip() for value in values]
        if any(
            not value
            or len(value) > MAX_VALUE_LENGTH
            or allowed is not None and value not in allowed
            for value in values
        ):
            raise SmartListRuleError("조건 값이 올바르지 않습니다")
        if field == "genre":
            values = rule_genre_keys(values)
        return {"field": field, "values": list(dict.fromkeys(values))}
    if field in RANGE_FIELDS and RANGE_FIELDS[field][1] == "date" and raw.get("period") is not None:
        return _period_condition(field, raw)
    if field in RANGE_FIELDS:
        minimum = _range_value(field, raw.get("min"))
        maximum = _range_value(field, raw.get("max"))
        if minimum is None and maximum is None:
            raise SmartListRuleError("범위 조건에는 최솟값이나 최댓값이 필요합니다")
        if minimum is not None and maximum is not None and minimum > maximum:
            raise SmartListRuleError("범위의 최솟값이 최댓값보다 큽니다")
        return {"field": field, "min": minimum, "max": maximum}
    raise SmartListRuleError("지원하지 않는 조건입니다")


def _period_condition(field: str, raw: dict[str, Any]) -> dict[str, Any]:
    period = raw.get("period")
    if not isinstance(period, str) or period not in DATE_PERIODS:
        raise SmartListRuleError("지원하지 않는 기간입니다")
    if period not in DAY_PERIODS:
        return {"field": field, "period": period}
    days = raw.get("days")
    if isinstance(days, bool) or not isinstance(days, int) or not 1 <= days <= MAX_PERIOD_DAYS:
        raise SmartListRuleError(f"기간은 1일부터 {MAX_PERIOD_DAYS:,}일까지 정할 수 있습니다")
    return {"field": field, "period": period, "days": days}


def period_bounds(condition: dict[str, Any], today: date) -> tuple[date | None, date | None]:
    """The inclusive date range a relative period covers on ``today``."""
    period = condition["period"]
    if period == "this_year":
        return date(today.year, 1, 1), date(today.year, 12, 31)
    if period == "last_year":
        return date(today.year - 1, 1, 1), date(today.year - 1, 12, 31)
    first_of_month = today.replace(day=1)
    if period == "this_month":
        next_month = (first_of_month + timedelta(days=32)).replace(day=1)
        return first_of_month, next_month - timedelta(days=1)
    if period == "last_month":
        last_month_end = first_of_month - timedelta(days=1)
        return last_month_end.replace(day=1), last_month_end
    # "최근 30일" is today and the 29 days before it; "30일보다 전" is everything before that.
    start = today - timedelta(days=condition["days"] - 1)
    return (start, None) if period == "last_days" else (None, start - timedelta(days=1))


def _limit(raw: Any) -> dict[str, Any] | None:
    if raw is None:
        return None
    if not isinstance(raw, dict):
        raise SmartListRuleError("개수 제한 형식이 올바르지 않습니다")
    count = raw.get("count")
    if isinstance(count, bool) or not isinstance(count, int) or not 1 <= count <= MAX_SMART_LIST_ITEMS:
        raise SmartListRuleError(f"개수 제한은 1개부터 {MAX_SMART_LIST_ITEMS}개까지 정할 수 있습니다")
    by = raw.get("by")
    if not isinstance(by, str) or by not in LIMIT_ORDERS:
        raise SmartListRuleError("지원하지 않는 개수 제한 기준입니다")
    return {"count": count, "by": by}


def validate_rules(raw: Any) -> dict[str, Any]:
    """Return a normalized copy of smart list rules or raise ``SmartListRuleError``."""
    if not isinstance(raw, dict):
        raise SmartListRuleError("스마트 리스트 조건이 올바르지 않습니다")
    raw_conditions = raw.get("conditions", [])
    if not isinstance(raw_conditions, list) or len(raw_conditions) > MAX_CONDITIONS:
        raise SmartListRuleError("스마트 리스트 조건이 올바르지 않습니다")
    conditions = [_condition(item) for item in raw_conditions]
    fields = [condition["field"] for condition in conditions]
    if len(fields) != len(set(fields)):
        raise SmartListRuleError("같은 조건을 두 번 추가할 수 없습니다")
    sort = raw.get("sort", DEFAULT_SORT)
    if not isinstance(sort, str) or sort not in SORT_ORDERS:
        raise SmartListRuleError("지원하지 않는 정렬입니다")
    normalized = {"conditions": conditions, "sort": sort}
    # Rules without a limit keep their earlier shape, so stored rules read the key with .get().
    limit = _limit(raw.get("limit"))
    if limit is not None:
        normalized["limit"] = limit
    return normalized


def set_list_kind(
    media_list: MediaList,
    kind: str,
    *,
    rules: dict[str, Any] | None = None,
    media_ids: Sequence[int] = (),
    also_save: Sequence[str] = (),
) -> None:
    """Switch a saved list's kind together with what that kind may hold, and save it.

    Smart lists keep only validated ``rules``: hand-picked items and the share link go away because
    smart lists cannot be shared yet. Manual lists drop their rules and hold ``media_ids`` in order.
    ``also_save`` names other fields the caller changed on ``media_list``.

    Call inside a transaction. The list row is written before its items, the same order the item
    endpoints lock in (list, then items), so concurrent edits cannot deadlock.
    """
    smart = kind == MediaList.Kind.SMART
    media_list.kind = kind
    if not smart:
        media_list.rules = {}
    else:
        media_list.rules = rules if rules is not None else validate_rules({})
    fields = ["kind", "rules", *also_save]
    if smart:
        media_list.share_token = None
        fields.append("share_token")
    media_list.save(update_fields=fields)
    media_list.items.all().delete()
    if not smart:
        MediaListItem.objects.bulk_create(
            MediaListItem(media_list=media_list, media_id=media_id, position=position)
            for position, media_id in enumerate(media_ids)
        )


def public_rules(rules: dict[str, Any]) -> dict[str, Any]:
    """Saved rules as the screen edits them: genre values as keys, even in a rule saved before them."""
    conditions = [
        {**condition, "values": rule_genre_keys(condition["values"])} if condition.get("field") == "genre" else condition
        for condition in rules.get("conditions", [])
    ]
    return {**rules, "conditions": conditions}


def _condition_filter(condition: dict[str, Any]) -> Q:
    field = condition["field"]
    if field in CHOICE_FIELDS:
        return Q(**{f"{CHOICE_FIELDS[field][0]}__in": condition["values"]})
    if field in PRESENCE_FIELDS:
        if len(condition["values"]) == len(PRESENCE_VALUES):
            return Q()
        present = PRESENCE_FIELDS[field]()
        return present if condition["values"] == ["yes"] else ~present
    if field in FACET_FIELDS:
        return Q(Exists(MediaFacet.objects.filter(
            media_id=OuterRef("media_id"),
            kind=FACET_FIELDS[field],
            # A rule saved before genre keys still names its genres the earlier way.
            key__in=rule_genre_keys(condition["values"]) if field == "genre" else condition["values"],
        )))
    lookup = RANGE_FIELDS[field][0]
    if "period" in condition:
        minimum, maximum = period_bounds(condition, timezone.localdate())
    else:
        minimum, maximum = condition["min"], condition["max"]
    query = Q()
    if minimum is not None:
        query &= Q(**{f"{lookup}__gte": minimum})
    if maximum is not None:
        query &= Q(**{f"{lookup}__lte": maximum})
    return query


def matching_entries(user, rules: dict[str, Any]):
    """Top-level library entries where one playthrough satisfies every condition."""
    entries = TrackingEntry.objects.filter(user=user, season_number__isnull=True)
    fields = {condition["field"] for condition in rules["conditions"]}
    if "progress" in fields:
        # Same as the library's progress sort: without a total, completed counts as done.
        entries = entries.annotate(progress_percent=Case(
            When(total__gt=0, then=F("progress") * 100 / F("total")),
            When(status=TrackingEntry.Status.COMPLETED, then=Value(Decimal(100))),
            default=Value(Decimal(0)),
            output_field=DecimalField(),
        ))
    if "repeats" in fields:
        # Per work, not per entry: otherwise "1회차 이하" would also match every rewatched work's first entry. A TV
        # series record stays at one and its seasons count their own playthroughs, so a TV work compares its
        # furthest regular season's; specials are not the work watched again.
        entries = entries.annotate(latest_playthrough=Greatest(
            Subquery(
                TrackingEntry.objects.filter(
                    user_id=OuterRef("user_id"),
                    media_id=OuterRef("media_id"),
                    season_number__isnull=True,
                ).order_by("-playthrough").values("playthrough")[:1]
            ),
            Coalesce(
                Subquery(
                    TrackingEntry.objects.filter(parent_entry_id=OuterRef("pk"), season_number__gte=1)
                    .order_by("-playthrough").values("playthrough")[:1]
                ),
                1,
            ),
        ))
    if "category" in fields:
        entries = entries.annotate(effective_category=effective_category_expression())
    for condition in rules["conditions"]:
        entries = entries.filter(_condition_filter(condition))
    return entries


def _first_media_ids(entries, order: str, cap: int, locale: str) -> list[int]:
    """First distinct works in the requested order, then by title in the owner's language, up to ``cap``."""
    entries = entries.order_by(*SORT_ORDERS[order], collated_title(locale).asc(), "id")
    media_ids: dict[int, None] = {}
    for media_id in entries.values_list("media_id", flat=True).iterator():
        media_ids.setdefault(media_id, None)
        if len(media_ids) >= cap:
            break
    return list(media_ids)


def owner_locale(user) -> str:
    """The language a list's owner reads titles in, which orders them as the owner's library screens do."""
    return UserPreferences.objects.filter(user=user).values_list("locale", flat=True).first() or UserPreferences.Locale.KOREAN


def smart_list_media_ids(user, rules: dict[str, Any], locale: str) -> list[int]:
    """Matching media in rule order, each listed once, capped like manual lists.

    A limit first keeps the top works by its own order, then those show in the rules' sort, so
    changing how the list is sorted never changes which works it holds. When both orders are the
    same, the first pass is already the answer and one query is enough.
    """
    entries = matching_entries(user, rules)
    limit = rules.get("limit")
    cap = smart_list_cap(rules)
    order = limit["by"] if limit else rules["sort"]
    chosen = _first_media_ids(entries, order, cap, locale)
    if order == rules["sort"]:
        return chosen
    return _first_media_ids(entries.filter(media_id__in=chosen), rules["sort"], cap, locale)


def smart_list_cap(rules: dict[str, Any]) -> int:
    """Most works the list can hold, shared by selection and preview."""
    limit = rules.get("limit")
    return min(limit["count"], MAX_SMART_LIST_ITEMS) if limit else MAX_SMART_LIST_ITEMS


def smart_list_preview(user, rules: dict[str, Any]) -> dict[str, int]:
    """Matching work counts before and after the result limit."""
    total = matching_entries(user, rules).values("media_id").distinct().count()
    return {"count": min(total, smart_list_cap(rules)), "total": total}


def _json_number(value: Any) -> Any:
    return int(value) if isinstance(value, Decimal) and value == value.to_integral_value() else value


def smart_list_contract() -> dict[str, Any]:
    """What the rule editor must agree on with the server, as plain data.

    Saved in smart_list_contract.json so the frontend tests can compare their field definitions with
    it without reading this module; a backend test keeps the file current.
    """
    fields: dict[str, dict[str, Any]] = {}
    for field, (_, allowed) in CHOICE_FIELDS.items():
        fields[field] = {"kind": "options"} if allowed is None else {"kind": "choice", "values": sorted(allowed)}
    fields.update({field: {"kind": "choice", "values": sorted(PRESENCE_VALUES)} for field in PRESENCE_FIELDS})
    fields.update({field: {"kind": "options"} for field in FACET_FIELDS})
    for field, (_, kind, lower, upper) in RANGE_FIELDS.items():
        fields[field] = {"kind": "range", "input": kind, "min": _json_number(lower), "max": _json_number(upper)}
    return {
        "fields": fields,
        "max_values": MAX_VALUES,
        "max_items": MAX_SMART_LIST_ITEMS,
        "sorts": sorted(SORT_ORDERS),
        "limit_orders": list(LIMIT_ORDERS),
        "date_periods": list(DATE_PERIODS),
        "max_period_days": MAX_PERIOD_DAYS,
    }


def smart_list_options(user) -> dict[str, list[dict[str, Any]]]:
    """Values present in the user's library for conditions whose choices are not fixed."""
    library_media = TrackingEntry.objects.filter(user=user, season_number__isnull=True).values("media_id")
    media = MediaItem.objects.filter(id__in=library_media)
    options: dict[str, list[dict[str, Any]]] = {}
    for field, (lookup, allowed) in CHOICE_FIELDS.items():
        if allowed is not None:
            continue
        column = lookup.removeprefix("media__")
        options[field] = [
            {"value": value, "count": count}
            for value, count in media.exclude(**{column: ""})
            .values_list(column)
            .annotate(count=Count("id"))
            .order_by("-count", column)
        ]
    fields_by_kind = {kind: field for field, kind in FACET_FIELDS.items()}
    options.update({field: [] for field in FACET_FIELDS})
    for kind, key, count in (
        MediaFacet.objects.filter(media_id__in=library_media)
        .values_list("kind", "key")
        .annotate(count=Count("media_id"))
        .order_by("kind", "-count", "key")
    ):
        options[fields_by_kind[kind]].append({"value": key, "count": count})
    return options
