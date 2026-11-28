"""Which of a user's records the library shows, in what order, and how many, so that a page cut from the list shows
what the whole list does. A card's values that come from its work's other records (its last score, whether a series
groups seasons, which card carries the next episode) are read from all of them, never from the page alone."""

from typing import Any

from django.db.models import (
    CharField, Case, Count, Exists, F, FloatField, IntegerField, OuterRef, Q, QuerySet, Subquery, Value, When,
)
from django.db.models.functions import Cast, Coalesce, Collate, Concat, Greatest, Least

from apps.core.models import UserPreferences

from .categories import effective_category_expression
from .models import MediaItem, TrackingEntry
from .serializers import library_rows, with_work

# A page of the library screen, as many cards as a few screens show.
PAGE_SIZE = 60
# The collage shelf's order, beside the library screens' sorts: the highest score first, a work without its own score by
# its last given one, then the newest changes; ties end on the title and the record.
SHELF_SCORE = "score"

LibrarySort = UserPreferences.LibrarySort
LibraryGrouping = UserPreferences.LibraryGrouping
DuplicateDisplay = UserPreferences.DuplicateDisplay

# The order the library groups records by status in, as the screen lists the statuses.
STATUS_ORDER = (
    TrackingEntry.Status.IN_PROGRESS,
    TrackingEntry.Status.PLANNED,
    TrackingEntry.Status.COMPLETED,
    TrackingEntry.Status.PAUSED,
    TrackingEntry.Status.DROPPED,
)
# Titles compare as the screen language's ICU collation does.
TITLE_COLLATIONS = {
    UserPreferences.Locale.KOREAN: "ko-x-icu",
    UserPreferences.Locale.ENGLISH: "en-x-icu",
    UserPreferences.Locale.JAPANESE: "ja-x-icu",
}


def card_entries(user) -> QuerySet[TrackingEntry]:
    """A card per record: a TV season's, rather than the series record that groups regular seasons."""
    groups_seasons = TrackingEntry.objects.filter(parent_entry=OuterRef("pk"), season_number__gte=1)
    return TrackingEntry.objects.filter(user=user).exclude(Exists(groups_seasons))


def top_level_entries(user) -> QuerySet[TrackingEntry]:
    """Each work's own records, without its seasons'."""
    return TrackingEntry.objects.filter(user=user, season_number__isnull=True)


def latest_works(user) -> QuerySet[TrackingEntry]:
    """Each work's own latest playthrough, without its seasons': the record no later playthrough of the work follows.
    Read as a NOT EXISTS rather than among `latest_ids`, whose DISTINCT ON the planner reads as a few rows, so a search
    matching many works beside a status scanned the IDs once per work."""
    later = TrackingEntry.objects.filter(
        user=OuterRef("user"), media_id=OuterRef("media_id"), season_number__isnull=True, playthrough__gt=OuterRef("playthrough")
    )
    return top_level_entries(user).exclude(Exists(later))


def latest_ids(entries: QuerySet[TrackingEntry]) -> QuerySet:
    """Of the records, the IDs of each work's latest playthrough, a TV season's its own. A work or a season numbers its
    playthroughs once each, so the highest one is the latest."""
    return entries.order_by("media_id", "season_number", "-playthrough").distinct("media_id", "season_number").values("id")


def library_entries(
    entries: QuerySet[TrackingEntry],
    *,
    category: str | None = None,
    duplicates: str = DuplicateDisplay.LATEST,
) -> QuerySet[TrackingEntry]:
    """The records a library view shows, before it orders them. The latest playthrough is picked among the
    category's records, as the screen counts them."""
    if category is not None:
        entries = entries.alias(category=effective_category_expression()).filter(category=category)
    return entries.filter(id__in=latest_ids(entries)) if duplicates == DuplicateDisplay.LATEST else entries


def progress_percent():
    """How far a record is, 0 to 100; without a total a finished record is all the way and any other none of it."""
    return Case(
        When(
            total__gt=0,
            then=Least(
                # Divided first, as the screen does, so equal shares compare equal.
                Greatest(Cast("progress", FloatField()) / Cast("total", FloatField()) * 100.0, Value(0.0)),
                Value(100.0),
            ),
        ),
        When(status=TrackingEntry.Status.COMPLETED, then=Value(100.0)),
        default=Value(0.0),
        output_field=FloatField(),
    )


def status_rank():
    return Case(
        *(When(status=status, then=Value(rank)) for rank, status in enumerate(STATUS_ORDER)),
        output_field=IntegerField(),
    )


def library_order(
    entries: QuerySet[TrackingEntry],
    *,
    sort: str = LibrarySort.RECENT,
    grouping: str = LibraryGrouping.STATUS,
    locale: str = UserPreferences.Locale.KOREAN,
) -> QuerySet[TrackingEntry]:
    """The records in the view's order. Records a sort leaves tied keep a work's cards together, its seasons and
    playthroughs in order, where the sort is by the work; every order ends on the record, so it is total."""
    title = Collate("media__title", TITLE_COLLATIONS.get(locale, TITLE_COLLATIONS[UserPreferences.Locale.KOREAN]))
    by_work = [title.asc(), "media_id", F("season_number").asc(nulls_first=True), "playthrough", "id"]
    if sort == LibrarySort.TITLE:
        keys = by_work
    elif sort == LibrarySort.RELEASE:
        keys = [F("media__release_year").desc(nulls_last=True), *by_work]
    elif sort == LibrarySort.PROGRESS:
        entries = entries.alias(progress_percent=progress_percent())
        keys = [F("progress_percent").desc(), "-updated_at", "-id"]
    elif sort == SHELF_SCORE:
        entries = entries.alias(shelf_score=Coalesce("score", last_score()))
        keys = [F("shelf_score").desc(nulls_last=True), "-updated_at", title.asc(), "id"]
    else:
        keys = ["-updated_at", "-id"]
    if grouping == LibraryGrouping.STATUS:
        entries = entries.alias(status_rank=status_rank())
        keys = ["status_rank", *keys]
    return entries.order_by(*keys)


def title_search():
    """What the library search looks in: the title and the release year, as the screens show them together."""
    year = Coalesce(Cast("media__release_year", CharField()), Value(""))
    return Concat("media__title", Value(" "), year, output_field=CharField())


def library_view(
    user,
    *,
    unit: str = "cards",
    category: str | None = None,
    status: str | None = None,
    query: str = "",
    duplicates: str = DuplicateDisplay.LATEST,
) -> QuerySet[TrackingEntry]:
    """The records a library view shows, unordered. Which playthrough a work shows is picked before the status and the
    search narrow the view, as the screens do."""
    if unit == "works" and duplicates == DuplicateDisplay.LATEST:
        entries = library_entries(latest_works(user), category=category, duplicates=DuplicateDisplay.ALL)
    else:
        entries = card_entries(user) if unit == "cards" else top_level_entries(user)
        entries = library_entries(entries, category=category, duplicates=duplicates)
    if status:
        entries = entries.filter(status=status)
    if query.strip():
        entries = entries.alias(search=title_search()).filter(search__icontains=query.strip())
    return entries


def library_page(
    user,
    *,
    unit: str = "cards",
    category: str | None = None,
    status: str | None = None,
    query: str = "",
    sort: str = LibrarySort.RECENT,
    grouping: str = LibraryGrouping.STATUS,
    duplicates: str = DuplicateDisplay.LATEST,
    locale: str = UserPreferences.Locale.KOREAN,
    offset: int = 0,
    limit: int = PAGE_SIZE,
    with_total: bool = False,
) -> dict[str, Any]:
    """A page of a library view, cut by its place in the view's order, and where the next page starts. The order is
    total, so the pages put together are the whole view while it stays as it was; a screen that changes a record reads
    its pages again from the start. `with_total` adds how many records the whole view has."""
    entries = library_view(user, unit=unit, category=category, status=status, query=query, duplicates=duplicates)
    ordered = library_order(entries, sort=sort, grouping=grouping, locale=locale)
    # The page's records; the rows read them again with their works.
    page = list(ordered.only("id", "media_id")[offset : offset + limit + 1])
    more = len(page) > limit
    result: dict[str, Any] = {"items": library_page_rows(user, page[:limit]), "next_offset": offset + limit if more else None}
    if with_total:
        # A first page that holds the whole view is its count.
        result["total"] = len(page) if offset == 0 and not more else entries.count()
    return result


def placed_work_filter(keys: list[str]) -> Q | None:
    """The works a board holds, by the key a board keeps for each (`provider:media_type:id`, as stored), so a work is
    the same only where all three are. A work restored without its provider keeps empty parts, as its key does."""
    matches = Q()
    for key in keys:
        if key.count(":") < 2:
            continue
        provider, media_type, provider_id = key.split(":", 2)
        matches |= Q(media__primary_provider=provider, media__media_type=media_type, media__primary_provider_id=provider_id)
    return matches or None


def shelf_fill(
    user,
    *,
    category: str | None = None,
    status: str | None = None,
    query: str = "",
    sort: str = SHELF_SCORE,
    locale: str = UserPreferences.Locale.KOREAN,
    placed: list[str],
    limit: int,
) -> dict[str, Any]:
    """What a collage shelf group puts into a board's empty cells: of the group's works in its order, the ones not on
    the board yet, as many as there are empty cells, and how many there are in all, so the board can say how many did
    not fit."""
    entries = library_view(user, unit="works", category=category, status=status, query=query)
    on_board = placed_work_filter(placed)
    if on_board is not None:
        entries = entries.exclude(on_board)
    ordered = library_order(entries, sort=sort, grouping=LibraryGrouping.NONE, locale=locale)
    # A board holds a key once, and works restored without their provider can share one, so the candidates are counted
    # and cut by key, the first in the group's order standing for it.
    key_fields = ("media__primary_provider", "media__media_type", "media__primary_provider_id")
    page, keys = [], set()
    if limit:
        for entry in ordered.select_related("media").only("id", "media_id", *key_fields).iterator(chunk_size=limit + 20):
            key = (entry.media.primary_provider, entry.media.media_type, entry.media.primary_provider_id)
            if key not in keys:
                keys.add(key)
                page.append(entry)
                if len(page) == limit:
                    break
    total = len(page) if len(page) < limit else entries.values(*key_fields).distinct().count()
    return {"total": total, "items": library_page_rows(user, page)}


def library_counts(user) -> dict[str, dict[str, int]]:
    """Each category's cards, the latest playthroughs the menu and the library count, and all its records, read
    together. A work's records share its category (changing it or restoring a backup sets all of them), so its latest
    is the same picked in or out of it."""
    counts = {category: {"cards": 0, "records": 0} for category in MediaItem.MediaType.values}
    entries = card_entries(user)
    by_category = entries.annotate(category=effective_category_expression()).values("category").annotate(
        cards=Count("id", filter=Q(id__in=latest_ids(entries))), records=Count("id")
    )
    for row in by_category.order_by():
        counts[row["category"]] = {"cards": row["cards"], "records": row["records"]}
    return counts


def library_page_rows(user, page: list[TrackingEntry]) -> list[dict[str, Any]]:
    """The library rows of a page of records, in its order, with what their works' other records decide."""
    works = list(
        with_work(TrackingEntry.objects.filter(user=user, media_id__in={entry.media_id for entry in page})).defer("notes")
    )
    return library_rows(user, works, shown=[entry.id for entry in page])


# The home sections that show the cards of one status.
STATUS_SECTIONS = {TrackingEntry.Status.IN_PROGRESS, TrackingEntry.Status.PLANNED, TrackingEntry.Status.COMPLETED}


def last_score():
    """A card's last given score, as its row shows it: its work's highest playthrough with one, a TV season's its own."""
    scored = (
        TrackingEntry.objects.filter(user=OuterRef("user"), media_id=OuterRef("media_id"), score__isnull=False)
        .alias(season=Coalesce("season_number", Value(-1)))
        .filter(season=Coalesce(OuterRef("season_number"), Value(-1)))
    )
    return Subquery(scored.order_by("-playthrough", "-id").values("score")[:1])


def home_section_entries(user, key: str) -> QuerySet[TrackingEntry]:
    """A built-in home section's cards in its order, each work's and season's latest playthrough: the newest changes
    first, and the high scores by their last score."""
    newest = ["-updated_at", "-id"]
    if key in STATUS_SECTIONS:
        return library_entries(card_entries(user)).filter(status=key).order_by(*newest)
    if key == "recent":
        return library_entries(card_entries(user)).order_by(*newest)
    if key == "highly_rated":
        scored = library_entries(card_entries(user)).alias(last_score=last_score()).filter(last_score__isnull=False)
        return scored.order_by(F("last_score").desc(), *newest)
    return library_entries(card_entries(user), category=key).order_by(*newest)


def home_section_cards(user, sections: list[tuple[str, int]]) -> list[dict[str, Any]]:
    """The first cards of each built-in section the home asks for, as many as it shows, in its order. The home names
    the sections it draws, so the cards always answer the layout on screen."""
    picked = {key: list(home_section_entries(user, key).only("id", "media_id")[:limit]) for key, limit in sections}
    # A card in more than one section is read once.
    page = list({entry.id: entry for entries in picked.values() for entry in entries}.values())
    rows = {row["id"]: row for row in library_page_rows(user, page)}
    return [
        {"key": key, "items": [rows[entry.id] for entry in entries if entry.id in rows]} for key, entries in picked.items()
    ]
