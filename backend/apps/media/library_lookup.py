"""A user's record from what points at a work: its address, an old record's ID, or its provider identity. The screens
used to look these up in the whole library list; the rules here are the ones they followed."""

from typing import Any, Iterable

from django.db.models import Q

from .categories import effective_category, effective_category_expression
from .library_list import latest_ids, top_level_entries
from .models import TrackingEntry
from .serializers import library_rows, with_work


def record_row(user, entry: TrackingEntry) -> dict[str, Any] | None:
    """The record's library row, read with its work's other records, which decide its last score and kind; none when
    the record was deleted in the meantime."""
    entries = list(with_work(TrackingEntry.objects.filter(user=user, media_id=entry.media_id)).defer("notes"))
    return next(iter(library_rows(user, entries, shown=[entry.id])), None)


def record_at_address(user, category: str, slug: str, *, season: bool = False) -> TrackingEntry | None:
    """The work an address names, by the record its screen opens on: the latest of the work's own playthroughs, or a
    season's record for a work with none.

    The first part of an address is the work's category, or its stored type on a link from before addresses followed
    the category. Another type's work can hold an address a work gave up, so the first part settles who an address
    means, and it only stops mattering when no work answers to it. A season's address names a TV work, so only TV works
    answer to it. A work answers by its latest playthrough's category, then by a season record's, the first one first;
    works that answer alike come in title order."""
    entries = TrackingEntry.objects.filter(user=user)
    if season:
        entries = entries.filter(media__media_type="tv")
    candidates = (
        entries.filter(id__in=latest_ids(top_level_entries(user))),
        entries.filter(season_number__isnull=False),
    )
    answers = (
        Q(media__slug=slug) & (Q(category=category) | Q(media__media_type=category)),
        Q(media__media_type=category, media__previous_slugs__contains=[slug]),
        Q(media__slug=slug),
    )
    for answer in answers:
        for records in candidates:
            found = (
                records.alias(category=effective_category_expression()).filter(answer)
                .order_by("media__title", "media_id", "playthrough", "id")
                .first()
            )
            if found:
                return found
    return None


def provider_records(user, works: Iterable[tuple[str, str, str]]) -> dict[tuple[str, str, str], TrackingEntry]:
    """Each work's latest playthrough of its own, by the work's provider identity `(provider, id, stored type)`, for
    the works the user has."""
    identities = set(works)
    if not identities:
        return {}
    named = Q()
    for provider, provider_id, media_type in identities:
        named |= Q(media__primary_provider=provider, media__primary_provider_id=provider_id, media__media_type=media_type)
    latest: dict[tuple[str, str, str], TrackingEntry] = {}
    entries = (
        TrackingEntry.objects.filter(named, user=user, season_number__isnull=True)
        .select_related("media")
        .only("id", "playthrough", "library_category", "media__primary_provider", "media__primary_provider_id",
              "media__media_type", "media__library_category", "media__slug")
        .order_by("media_id", "-playthrough")
    )
    for entry in entries:
        media = entry.media
        latest.setdefault((media.primary_provider, media.primary_provider_id, media.media_type), entry)
    return latest


def library_entry_ref(entry: TrackingEntry | None) -> dict[str, Any] | None:
    """A link to the record: its ID and its work's address."""
    if entry is None:
        return None
    return {"id": entry.id, "category": effective_category(entry.media, entry.library_category), "slug": entry.media.slug}
