from typing import Any, Literal

import httpx
from django.db import transaction
from ninja import Field, Query, Schema

from apps.core.api_errors import ApiError
from apps.core.home_sections import requested_home_sections
from apps.core.models import UserPreferences, get_user_preferences
from apps.media.contract import catalog_auth
from apps.media.api_schemas import AddLibraryOut, HomeSectionOut, LibraryCountOut, LibraryPageOut, LibraryRecordOut, ShelfFillOut
from apps.media.artwork_service import ensure_entry_artwork_point_color
from apps.media.image_storage import promote_media_images
from apps.media.library_list import PAGE_SIZE, SHELF_SCORE, home_section_cards, library_counts, library_page, shelf_fill
from apps.media.library_lookup import provider_records, record_at_address, record_row
from apps.media.library_service import fetch_add_detail, upsert_media_from_add_payload, validate_add_payload
from apps.media.details import backdrop_source
from apps.media.models import MediaItem, TrackingEntry
from apps.media.release_providers.detail import store_detail_next_episode
from apps.media.serializers import item_payload, library_records_payload, tracking_change_payload
from apps.media.structures import fetch_structure, store_structure_snapshot, stored_structure_snapshot, structure_revision
from apps.media.tv_records import create_first_season, series_entry
from apps.media.tracking_rows import create_tracking_entry
from apps.media.tracking_schemas import AddLibraryItemIn, LibraryCategory, create_input, seed_input
from apps.media.tracking_totals import sync_entry_total
from apps.media.tv_tracking import season_groups
from apps.providers.identity import MAX_PROVIDER_ID_LENGTH
from apps.providers.types import ProviderSearchError

from . import router

TrackingStatusName = Literal[tuple(TrackingEntry.Status.values)]
LibrarySortName = Literal[tuple(UserPreferences.LibrarySort.values)]
# The page reads the collage shelf's score order too; the library screens' sort setting does not offer it.
LibraryPageSortName = Literal[(*UserPreferences.LibrarySort.values, SHELF_SCORE)]
ShelfSortName = Literal[SHELF_SCORE, UserPreferences.LibrarySort.RECENT.value]
LibraryGroupingName = Literal[tuple(UserPreferences.LibraryGrouping.values)]
DuplicateDisplayName = Literal[tuple(UserPreferences.DuplicateDisplay.values)]
LocaleName = Literal[tuple(UserPreferences.Locale.values)]


@router.get("/library", response=list[LibraryRecordOut], auth=catalog_auth)
def library(request, media_id: int | None = None):
    # One work's rows, for a screen that saw the work's details change.
    return library_records_payload(request.user, media_id=media_id)


@router.get("/library/page", response=LibraryPageOut, auth=catalog_auth)
def library_page_view(
    request,
    unit: Literal["cards", "works"] = "cards",
    category: LibraryCategory | None = None,
    status: TrackingStatusName | None = None,
    q: str = Query("", max_length=300),
    sort: LibraryPageSortName = "recent",
    grouping: LibraryGroupingName = "status",
    duplicates: DuplicateDisplayName = "latest",
    locale: LocaleName | None = None,
    offset: int = Query(0, ge=0),
    limit: int = Query(PAGE_SIZE, ge=1, le=200),
    with_total: bool = False,
):
    """A page of the user's library in a view; the next page starts at `next_offset`. Titles compare in the language
    the screen names, so every page of a view is cut from one order, or else in the user's own."""
    return library_page(
        request.user, unit=unit, category=category, status=status, query=q, sort=sort, grouping=grouping,
        duplicates=duplicates, locale=locale or get_user_preferences(request.user).locale, offset=offset, limit=limit,
        with_total=with_total,
    )


class ShelfFillIn(Schema):
    """A collage shelf group (a status or a category, with its search and order), the works already on the board, and
    how many cells are empty, as many as a board has at most."""
    category: LibraryCategory | None = None
    status: TrackingStatusName | None = None
    q: str = Field("", max_length=300)
    sort: ShelfSortName = SHELF_SCORE
    locale: LocaleName | None = None
    placed: list[str] = Field(default_factory=list, max_length=100)
    limit: int = Field(..., ge=0, le=100)


@router.post("/library/shelf-fill", response=ShelfFillOut, auth=catalog_auth)
def library_shelf_fill_view(request, payload: ShelfFillIn):
    """Reads only; a POST so the board's works go in the body."""
    return shelf_fill(
        request.user, category=payload.category, status=payload.status, query=payload.q, sort=payload.sort,
        locale=payload.locale or get_user_preferences(request.user).locale, placed=payload.placed, limit=payload.limit,
    )


@router.get("/library/counts", response=dict[str, LibraryCountOut], auth=catalog_auth)
def library_counts_view(request):
    return library_counts(request.user)


@router.get("/library/home", response=list[HomeSectionOut], auth=catalog_auth)
def library_home_view(request, section: list[str] = Query([])):
    """The first cards of each built-in section the home names, `key:limit` each, in its order."""
    return home_section_cards(request.user, requested_home_sections(section))


@router.get("/library/address", response=LibraryRecordOut, auth=catalog_auth)
def library_address_view(
    request,
    category: str = Query(..., min_length=1, max_length=40),
    slug: str = Query(..., min_length=1, max_length=280),
    season: bool = False,
):
    """The record a work's address opens on; `season` for a season's address, which only a TV work answers to."""
    entry = record_at_address(request.user, category, slug, season=season)
    row = entry and record_row(request.user, entry)
    if row is None:
        raise ApiError(404, "library_work_not_found")
    return row


@router.get("/library/entry/{entry_id}", response=LibraryRecordOut, auth=catalog_auth)
def library_entry_view(request, entry_id: int):
    """The record an old link named by its ID, which says which playthrough or season it was."""
    entry = TrackingEntry.objects.filter(user=request.user, id=entry_id).first()
    row = entry and record_row(request.user, entry)
    if row is None:
        raise ApiError(404, "library_work_not_found")
    return row


@router.get("/library/lookup", response=LibraryRecordOut | None, auth=catalog_auth)
def library_lookup_view(
    request,
    provider: str = Query(..., min_length=1, max_length=80),
    provider_id: str = Query(..., min_length=1, max_length=MAX_PROVIDER_ID_LENGTH),
    media_type: str = Query(..., min_length=1, max_length=40),
):
    """The user's record of a provider's work, its latest playthrough, or null when the work is not in the library."""
    entry = provider_records(request.user, [(provider, provider_id, media_type)]).get((provider, provider_id, media_type))
    return record_row(request.user, entry) if entry else None


def _add_to_library(request, payload: AddLibraryItemIn) -> TrackingEntry:
    # Reject a malformed record before asking the provider for the work.
    record = create_input(payload)
    seed = seed_input(payload.item)
    trusted_detail, observed_media_updated_at = fetch_add_detail(seed)
    initial_tv_structure: dict[str, Any] | None = None
    if seed.media_type == MediaItem.MediaType.TV:
        _, values = validate_add_payload(seed)
        identity = dict(
            primary_provider=seed.provider_key,
            primary_provider_id=values["provider_id"],
            media_type=seed.media_type,
        )
        media_probe = MediaItem.objects.filter(**identity).first() or MediaItem(**identity)
        observed_revision = structure_revision(media_probe)
        snapshot = stored_structure_snapshot(media_probe) if media_probe.pk else None
        try:
            initial_tv_structure = (
                snapshot.payload
                if snapshot is not None and snapshot.revision == observed_revision and isinstance(snapshot.payload, dict)
                else fetch_structure(media_probe)
            )
        except (ProviderSearchError, httpx.HTTPError, ValueError, TypeError):
            pass
    with transaction.atomic():
        if initial_tv_structure is not None:
            current_media = MediaItem.objects.select_for_update().filter(**identity).first()
            if current_media is not None and structure_revision(current_media) != observed_revision:
                raise ApiError(409, "work_changed_add_again")
        media = upsert_media_from_add_payload(seed, trusted_detail=trusted_detail, observed_updated_at=observed_media_updated_at)
        if initial_tv_structure is not None:
            media = MediaItem.objects.select_for_update().get(pk=media.pk)
            if structure_revision(media) != observed_revision:
                raise ApiError(409, "work_changed_add_again")
            store_structure_snapshot(media, initial_tv_structure)
        is_tv = media.media_type == MediaItem.MediaType.TV
        if is_tv and series_entry(request.user, media) is not None:
            # A TV work keeps one series record; watching it again goes by season.
            raise ApiError(409, "already_in_library")
        entry = create_tracking_entry(request.user, media, record)
        sync_entry_total(entry)
        if is_tv:
            create_first_season(
                entry, record, season_groups(initial_tv_structure) if initial_tv_structure is not None else [],
            )
        store_detail_next_episode(media, trusted_detail)
        poster_source = media.poster_url
        backdrop = backdrop_source(media.primary_provider, media.media_type, media.metadata or {})
        transaction.on_commit(
            lambda media_id=media.id, poster=poster_source, backdrop=backdrop: promote_media_images(
                media_id,
                poster,
                backdrop,
            )
        )
    return entry


@router.post("/library", response=AddLibraryOut, auth=catalog_auth)
def add_to_library(request, payload: AddLibraryItemIn):
    entry = _add_to_library(request, payload)
    artwork = ensure_entry_artwork_point_color(entry)
    return {**tracking_change_payload(request.user, entry.media_id, entry_id=entry.id), "item": item_payload(entry, artwork)}
