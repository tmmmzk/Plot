from datetime import date, datetime
from typing import Any, Literal

from ninja import Schema

# A field named `date` would shadow the type inside its schema.
CalendarDate = date

from apps.providers.credit_types import CatalogOut, EntityRef
from apps.providers.detail_types import Rating, Runtime
from apps.providers.types import PartialDate, ProgressUnit, ReleaseCode, StructureKind
from apps.providers.relation_types import RelationCode
from .models import ReleaseEvent
from .tracking_schemas import LibraryCategory


# A release event's kind and precision, as the model stores them.
ReleaseKind = Literal[tuple(ReleaseEvent.Kind.values)]
ReleasePrecision = Literal[tuple(ReleaseEvent.Precision.values)]


class SourceOut(Schema):
    """The work at its provider."""
    provider: str
    id: str
    url: str


class PosterOut(Schema):
    # "" for none.
    url: str


class BackdropOut(Schema):
    # "" for none.
    url: str


class SummaryImagesOut(Schema):
    poster: PosterOut


class ItemSummaryOut(Schema):
    """Any response that points at a work names it this way; the work response holds the same fields."""
    title: str
    original_title: str | None
    media_type: str
    release_year: int | None
    source: SourceOut
    images: SummaryImagesOut


class CharacterAppearanceOut(ItemSummaryOut):
    participation_role: str | None
    character_name: str | None


class CharacterAlternativeNameOut(Schema):
    text: str
    spoiler: bool


# Detail responses describe one entity. Its role in the current work is a credit the client already has.
class CharacterDetailOut(Schema):
    entity_type: Literal["character"]
    ref: EntityRef
    name: str
    native_name: str | None
    alternative_names: list[CharacterAlternativeNameOut]
    image_url: str | None
    description: str | None
    gender: str | None
    birth_date: PartialDate | None
    # The provider's own wording ("17", "17-18", "Teens"), not a number.
    age: str | None
    height: str | None
    blood_type: str | None
    external_url: str | None
    appearances: list[CharacterAppearanceOut]


class PersonDetailOut(Schema):
    entity_type: Literal["person"]
    ref: EntityRef
    name: str
    image_url: str | None
    description: str | None
    gender: str | None
    # A person's age depends on the day it is read, so the screen works it out from these.
    birth_date: PartialDate | None
    death_date: PartialDate | None
    home_town: str | None
    occupations: list[str]
    external_url: str | None
    appearances: list[CharacterAppearanceOut]


class NextReleaseOut(Schema):
    season_number: int | None
    episode_number: int
    precision: ReleasePrecision
    airs_at: datetime
    # The day of a date-only release; null for a timed one, whose day depends on the viewer's time zone.
    release_date: date | None = None


class LibraryClassificationOut(Schema):
    automatic: LibraryCategory
    override: LibraryCategory | None
    effective: LibraryCategory


class ItemSourceOut(SourceOut):
    # Whether the provider's detail lookup takes this ID; book IDs without an ISBN cannot be refreshed.
    supports_refresh: bool


class CatalogImagesOut(SummaryImagesOut):
    # The provider's backdrop through the image proxy.
    backdrop: BackdropOut


class PosterImageOut(PosterOut):
    default_url: str
    custom: bool


class ImageFocusOut(Schema):
    x: float
    y: float


class BackdropImageOut(BackdropOut):
    default_url: str
    custom: bool
    focus: ImageFocusOut


class ItemImagesOut(CatalogImagesOut):
    # The user's image when there is one, else the provider's; "" for none.
    poster: PosterImageOut
    backdrop: BackdropImageOut
    point_color: str


class MediaItemOut(ItemSummaryOut):
    """A work in the user's library: its facts and what the user set for it, but no records."""
    id: int
    slug: str
    source: ItemSourceOut
    classification: LibraryClassificationOut
    images: ItemImagesOut
    progress_unit: ProgressUnit
    next_release: NextReleaseOut | None
    catalog: CatalogOut
    # True when this request fetched the provider's details again, so records and structure fetched
    # alongside may predate them.
    refreshed: bool = False


class SeasonInfoOut(Schema):
    title: str
    poster_url: str


class RecordSummaryOut(Schema):
    # The season record a TV series record shows.
    entry_id: int
    season_number: int
    playthrough: int


class TrackingScopeOut(Schema):
    kind: Literal["work", "season", "season_summary"]
    playthrough: int
    season_number: int | None
    parent_id: int | None
    season: SeasonInfoOut | None
    summary: RecordSummaryOut | None


class RecordProgressOut(Schema):
    value: float
    total: int | None
    unit: ProgressUnit


class RecordDateOut(Schema):
    # Either a date, or unknown: true for one the user knows happened but not when.
    date: CalendarDate | None = None
    unknown: bool = False


class RecordDatesOut(Schema):
    # null when the user has not recorded the date.
    started: RecordDateOut | None
    finished: RecordDateOut | None


class RecordOut(Schema):
    """One record as every response gives it; the records request adds its notes, a library row its work."""
    id: int
    scope: TrackingScopeOut
    status: str
    progress: RecordProgressOut
    score: float | None
    dates: RecordDatesOut
    created_at: datetime
    updated_at: datetime


class TrackingRecordOut(RecordOut):
    notes: str


class LibraryItemOut(ItemSummaryOut):
    """The work a library row belongs to, with what the library screens sort and filter by."""
    id: int
    slug: str
    classification: LibraryClassificationOut
    release_status: ReleaseCode | None
    duration_minutes: int | None
    # The work's next episode, given while one of its series records is planned or in progress.
    next_release: NextReleaseOut | None


class LibraryRecordOut(RecordOut):
    """A row of the library list: a record without its notes, and its work."""
    item: LibraryItemOut


class MediaListWriteIn(Schema):
    title: str
    description: str = ""
    kind: Literal["manual", "smart"] | None = None


class SmartListRulesIn(Schema):
    rules: dict[str, Any]


class SmartListPreviewOut(Schema):
    count: int
    # Matches before the rules' limit and the list cap.
    total: int


class MediaListKindIn(Schema):
    kind: Literal["manual", "smart"]


class SmartListOptionOut(Schema):
    value: str
    count: int


class SmartListOptionsOut(Schema):
    format: list[SmartListOptionOut]
    source: list[SmartListOptionOut]
    language: list[SmartListOptionOut]
    genre: list[SmartListOptionOut]
    studio: list[SmartListOptionOut]
    creator: list[SmartListOptionOut]
    platform: list[SmartListOptionOut]
    publisher: list[SmartListOptionOut]


class MediaListItemsIn(Schema):
    media_ids: list[int]


class CatalogPreviewOut(Schema):
    """What a result's card shows of the work's facts. The catalog screen reads the work's details."""
    # A book edition's statement (revised, omnibus) and volume.
    edition: str | None
    volume: str | None
    # IGDB's own type name (Main Game, Remake) and edition name.
    game_type: str | None
    version_title: str | None
    # The first three, as the card lists them.
    platforms: list[str]
    creators: list[str]


class MediaListItemOut(ItemSummaryOut):
    id: int
    slug: str
    classification: LibraryClassificationOut
    images: CatalogImagesOut
    total: int | None
    # Only catalog-only items carry a preview; library items open their detail screen.
    preview: CatalogPreviewOut | None
    progress_unit: ProgressUnit


class MediaListSummaryOut(Schema):
    id: int
    title: str
    description: str
    cover_url: str
    cover_focus_x: float
    cover_focus_y: float
    has_custom_cover: bool
    item_count: int
    kind: Literal["manual", "smart"]


class MediaListOut(MediaListSummaryOut):
    rules: dict[str, Any] | None = None
    share_path: str = ""
    items: list[MediaListItemOut]
    created_at: datetime
    updated_at: datetime


class CatalogClassificationOut(Schema):
    """How a provider's work would be filed: its category and what in the provider's answer decided it."""
    automatic: LibraryCategory
    # provider_type, genres, goodsType ... or unknown when nothing in the answer could tell.
    basis: str


class SearchResultOut(ItemSummaryOut):
    classification: CatalogClassificationOut
    images: CatalogImagesOut
    total: int | None
    preview: CatalogPreviewOut
    progress_unit: ProgressUnit


class SearchProblemOut(Schema):
    provider_key: str
    provider_name: str
    message: str


class SearchPaginationOut(Schema):
    page: int
    total_pages: int | None = None
    has_next: bool


class SearchResponseOut(Schema):
    pagination: SearchPaginationOut
    results: list[SearchResultOut]
    problems: list[SearchProblemOut]


class DiscoverSectionOut(Schema):
    key: str
    title: str
    items: list[SearchResultOut]


class DiscoverResponseOut(Schema):
    media_type: str
    sections: list[DiscoverSectionOut]
    problems: list[SearchProblemOut]


class CatalogDetailImagesOut(Schema):
    backdrop: BackdropOut
    # Read from the poster the request named; "" without one.
    point_color: str


class CatalogDetailOut(Schema):
    """What a provider's details add to the search result the screen opened."""
    # Omitted means no year evidence; null explicitly replaces/clears a fallback.
    release_year: int | None = None
    original_title: str | None
    classification: CatalogClassificationOut
    catalog: CatalogOut
    # The card preview of these facts, which a search result carries in their place.
    preview: CatalogPreviewOut
    images: CatalogDetailImagesOut
    progress_unit: ProgressUnit


class StructureGroupOut(Schema):
    """A TV season."""
    id: str
    title: str
    number: int | None
    item_count: int | None
    poster_url: str
    description: str = ""
    # Worked out from the episodes' air dates once the season is opened, so a code alone.
    status: ReleaseCode | None = None
    released_at: PartialDate | None = None
    # Only for a season whose episodes have all aired.
    ended_at: PartialDate | None = None
    rating: Rating | None = None
    # The runtime all the season's episodes share; none when they differ.
    runtime: Runtime | None = None


class StructureItemOut(Schema):
    """A TV episode or an Open Library edition."""
    id: str
    number: int | None
    title: str
    # An episode's season.
    season_number: int | None = None
    # An edition's publishers and page count.
    publishers: list[str] = []
    pages: int | None = None
    description: str
    released_at: PartialDate | None = None
    image_url: str
    external_url: str
    duration_minutes: int | None


class RelatedMediaOut(ItemSummaryOut):
    # An IGDB edition's name (Gold Edition), which its title also carries.
    version_title: str | None = None
    relation: RelationCode


class MediaStructureOut(Schema):
    kind: StructureKind
    provider: str
    selected_group: str
    groups: list[StructureGroupOut]
    items: list[StructureItemOut]
    related: list[RelatedMediaOut]


class ItemStructureResultOut(Schema):
    media_id: int
    structure: MediaStructureOut | None = None
    error: str = ""


class ItemStructuresOut(Schema):
    results: list[ItemStructureResultOut]


class DeleteResponseOut(Schema):
    ok: bool


class TrackingChangeOut(Schema):
    """After a record changes: every record of that work and their library summaries, so the caller
    replaces both without fetching the library again. TV seasons move their series and siblings."""
    media_id: int
    # The record the request created or changed; null after a deletion.
    entry_id: int | None
    trackings: list[TrackingRecordOut]
    library: list[LibraryRecordOut]
    synced_season_count: int = 0


class ItemChangeOut(Schema):
    """After the user changes a work (images, category, refresh): the work and its library summaries."""
    item: MediaItemOut
    library: list[LibraryRecordOut]


class AddLibraryOut(TrackingChangeOut):
    item: MediaItemOut


class LinkedItemOut(ItemSummaryOut):
    """A library work: its summary and the ID and slug its screen is found by."""
    id: int
    slug: str


class ReleaseEventOut(Schema):
    id: int
    item: LinkedItemOut
    # The provider whose schedule gave the event, which need not be the work's own.
    provider: str
    kind: ReleaseKind
    season_number: int | None
    episode_number: int | None
    label: str
    precision: ReleasePrecision
    airs_at: datetime
    release_date: date | None = None


class ReleaseEventFeedOut(Schema):
    events: list[ReleaseEventOut]
    stale: bool
    refreshed_at: datetime | None
    eligible_media_count: int


class ReleaseScheduleRefreshOut(Schema):
    media_count: int
    event_count: int
    removed_event_count: int
    refreshed_at: datetime


class ActivityChangeOut(Schema):
    """A recorded field's value before and after the change; for notes, only whether there were any."""
    before: bool | int | float | str | None
    after: bool | int | float | str | None


class ActivityRecordOut(Schema):
    """The record an activity belongs to, as its scope names it."""
    id: int
    playthrough: int
    season_number: int | None
    season: SeasonInfoOut | None


class TrackingEventOut(Schema):
    id: int
    kind: str
    record: ActivityRecordOut
    # None for a record's creation, which changed no field.
    change: ActivityChangeOut | None
    occurred_at: datetime


class StatsActivityDayOut(Schema):
    date: date
    count: int


class StatsActivityOut(Schema):
    start_date: date
    end_date: date
    total_count: int
    active_days: int
    max_count: int
    # Days in a row with activity up to today, or up to yesterday while today has none yet.
    current_streak: int
    # ISO weekday, 1 Monday to 7 Sunday; none without activity.
    most_active_weekday: int | None
    days: list[StatsActivityDayOut]


class StatsStatusCountOut(Schema):
    category: LibraryCategory
    status: str
    count: int


class StatsScoreCountOut(Schema):
    category: LibraryCategory
    # The score rounded to a whole point, halves up.
    score_point: int
    count: int


class StatsRankedRecordOut(Schema):
    # A library record; the screen draws it from the library list.
    id: int
    score: float


class StatsSummaryOut(Schema):
    # Works count once, by their latest record (the library's row); scores by the latest record with one.
    work_count: int
    completed_count: int
    average_score: float | None
    # Progress times the runtime, or hours for games, over every playthrough and TV season.
    recorded_minutes: float
    status_counts: list[StatsStatusCountOut]
    score_distribution: list[StatsScoreCountOut]
    # Highest first; ties go to the record changed last.
    score_ranking: list[StatsRankedRecordOut]


class TimelineItemOut(LinkedItemOut):
    classification: LibraryClassificationOut
    progress_unit: ProgressUnit


class ActivityEpisodeOut(Schema):
    number: int
    title: str


class TimelineRecordOut(Schema):
    id: str
    activity_key: str
    kind: str
    item_id: int
    record: ActivityRecordOut
    # The episode a watch was of; other activities have none.
    episode: ActivityEpisodeOut | None
    change: ActivityChangeOut | None
    occurred_on: date
    occurred_at: datetime | None


class TimelineMonthOut(Schema):
    # YYYY-MM in the server's zone, as the records' `occurred_on`.
    month: str
    activity_count: int
    work_count: int
    episode_count: int


class TimelineOut(Schema):
    # Each work once; its activities name it by ID.
    items: list[TimelineItemOut]
    records: list[TimelineRecordOut]
    # Each month with activity, newest first.
    months: list[TimelineMonthOut]


class EpisodeWatchOut(Schema):
    id: int
    entry_id: int
    playthrough: int
    season_number: int
    episode_number: int
    provider_episode_id: str
    watched_at: datetime | None
    watched_at_unknown: bool
    created_at: datetime


class EpisodeWatchChangeOut(TrackingChangeOut):
    """A watch changes its season record's progress, so it answers like any other record change."""
    season_number: int
    # The season's watches across playthroughs, as GET .../seasons/{n}/episode-watches lists them. Finishing
    # a season also fills in its unrecorded episodes, so more than the one watch can change.
    watches: list[EpisodeWatchOut]


class EpisodeWatchCreateIn(Schema):
    episode_number: int
    provider_episode_id: str = ""
    watched_at: datetime | None = None
