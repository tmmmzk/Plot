from datetime import date, datetime
from typing import Any, Literal

from ninja import Schema

# A field named `date` would shadow the type inside its schema.
CalendarDate = date

from apps.core.home_sections import HomeSectionKey
from apps.providers.credit_types import CatalogOut, EntityRef
from apps.providers.detail_types import Rating, Runtime
from apps.providers.ratings.types import RatingSourceKey
from apps.providers.types import PartialDate, ProgressUnit, ReleaseCode, StructureKind
from apps.providers.relation_types import RelationCode
from .models import ReleaseEvent
from .tracking_schemas import LibraryCategory


# A release event's kind and precision, as the model stores them.
ReleaseKind = Literal[tuple(ReleaseEvent.Kind.values)]
ReleasePrecision = Literal[tuple(ReleaseEvent.Precision.values)]
ReleaseType = Literal[tuple(ReleaseEvent.ReleaseType.values)]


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


class CatalogClassificationOut(Schema):
    """How a provider's work would be filed: its category and what in the provider's answer decided it."""
    automatic: LibraryCategory
    # provider_type, genres, goodsType ... or unknown when nothing in the answer could tell.
    basis: str


class CharacterAppearanceOut(ItemSummaryOut):
    classification: CatalogClassificationOut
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
    # The first of the episodes released together, and all of them in order (one for a single episode).
    episode_number: int
    episode_numbers: list[int]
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
    # The rating sources a screen may ask about the work (`GET /catalog/rating`), in the order it shows them.
    rating_sources: list[RatingSourceKey]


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


class TrackingScopeOut(Schema):
    # A season, a TV series grouping regular seasons, or a work. A series without any stands for itself like a work.
    kind: Literal["work", "season", "season_group"]
    playthrough: int
    season_number: int | None
    parent_id: int | None
    season: SeasonInfoOut | None
    # A TV series whose progress and total come from its seasons and the provider, so neither can be edited on it.
    counts_seasons: bool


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
    # The work's last given score, the same on each of its records: its highest playthrough's with one, which the
    # screens show for the work while a later playthrough has none yet. A season's is its own.
    last_score: float | None
    dates: RecordDatesOut
    created_at: datetime
    updated_at: datetime


class TrackingRecordOut(RecordOut):
    notes: str


class LibraryItemOut(ItemSummaryOut):
    """The work a library row belongs to, with what the library screens sort and filter by."""
    id: int
    slug: str
    # Addresses a work gave up, which old links still use; none for almost every work.
    previous_slugs: list[str]
    classification: LibraryClassificationOut
    release_status: ReleaseCode | None
    duration_minutes: int | None
    # The work's next episode, on the one record that shows it while that is planned or in progress: the episode's
    # season, or the last regular season when that season has no record.
    next_release: NextReleaseOut | None


class LibraryRecordOut(RecordOut):
    """A row of the library list: a record without its notes, and its work."""
    item: LibraryItemOut


class LibraryPageOut(Schema):
    """A page of a library view, and where in the view the next one starts when there is more."""
    items: list[LibraryRecordOut]
    next_offset: int | None


class LibraryCountOut(Schema):
    """A category's cards, each work's and season's latest playthrough, and all its records."""
    cards: int
    records: int


class HomeSectionOut(Schema):
    """A built-in home section's first cards, as many as the section shows."""
    key: HomeSectionKey
    items: list[LibraryRecordOut]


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
    # The list's works in their order as the editor read them; the save is refused if they have changed since, so a
    # work put in or moved elsewhere is not taken out or moved back by an editor that never saw it.
    base_media_ids: list[int]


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
    # Set when Plot names the problem (`late`, `search_unreadable`, `response_unreadable`, `disabled`); the screen
    # words it instead of the message, which stays for a provider's own error.
    code: str = ""


class SearchPaginationOut(Schema):
    page: int
    total_pages: int | None = None
    has_next: bool


class LibraryEntryRefOut(Schema):
    """The user's record of a work, as a link to it needs it: the record and the work's address."""
    id: int
    category: LibraryCategory
    slug: str


class SearchHitOut(SearchResultOut):
    # The user's own record of the work, so the result opens it instead of adding the work again; null when the work is
    # not in the user's library.
    library_entry: LibraryEntryRefOut | None


class SearchResponseOut(Schema):
    pagination: SearchPaginationOut
    results: list[SearchHitOut]
    problems: list[SearchProblemOut]


class DiscoverSectionOut(Schema):
    key: str
    items: list[SearchResultOut]


class DiscoverResponseOut(Schema):
    media_type: str
    sections: list[DiscoverSectionOut]
    problems: list[SearchProblemOut]


class CatalogDetailImagesOut(Schema):
    backdrop: BackdropOut
    # Read from the poster the request named; "" without one.
    point_color: str


class CatalogDetailSourceOut(Schema):
    # Joins the search result's source, so a catalog work reads it where a library work does.
    rating_sources: list[RatingSourceKey]


class CatalogDetailOut(Schema):
    """What a provider's details add to the search result the screen opened."""
    source: CatalogDetailSourceOut
    # Omitted means no year evidence; null explicitly replaces/clears a fallback.
    release_year: int | None = None
    original_title: str | None
    classification: CatalogClassificationOut
    catalog: CatalogOut
    # The card preview of these facts, which a search result carries in their place.
    preview: CatalogPreviewOut
    images: CatalogDetailImagesOut
    progress_unit: ProgressUnit
    # The next episode the provider's details name; a library work's comes from its stored schedule.
    next_release: NextReleaseOut | None = None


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
    # The colour of its poster, worked out for the selected season; "" when none was found.
    point_color: str | None = None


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
    # A TV episode's average at its provider.
    rating: Rating | None = None


class RelatedMediaOut(ItemSummaryOut):
    classification: CatalogClassificationOut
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


class TrackingSaveOut(TrackingChangeOut):
    """After a record form's save, which may also set the work's category: the work then comes too."""
    item: MediaItemOut | None = None


class AddLibraryOut(TrackingChangeOut):
    item: MediaItemOut


class LinkedItemOut(ItemSummaryOut):
    """A library work: its summary, the ID and slug its screen is found by and the category its address names."""
    id: int
    slug: str
    classification: LibraryClassificationOut


class ReleaseEventOut(Schema):
    id: int
    item: LinkedItemOut
    # The provider whose schedule gave the event, which need not be the work's own.
    provider: str
    kind: ReleaseKind
    season_number: int | None
    # Episodes released together come as one event: its first episode, and all of them in order.
    episode_number: int | None
    episode_numbers: list[int]
    # An episode's own title. A release has one only when it was saved before it was named by the fields below.
    label: str
    # A release's name, worded by the screen: TMDB's kind of release ("" names it by its work's kind), the
    # country it is dated for, and the platforms a game comes out on.
    release_type: ReleaseType
    region: str
    platforms: list[str]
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
    # The days with activity, earliest first; the days left out had none.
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
    record: LibraryRecordOut
    score: float


class StatsRankingOut(Schema):
    """A page of the score ranking, how many works it ranks in all, and where the next page starts when there is more."""
    items: list[StatsRankedRecordOut]
    total: int
    next_offset: int | None


class StatsSummaryOut(Schema):
    # Works count once, by their latest record (the library's row); scores by the latest record with one.
    work_count: int
    completed_count: int
    average_score: float | None
    # Progress times the runtime, or hours for games, over every playthrough and TV season.
    recorded_minutes: float
    status_counts: list[StatsStatusCountOut]
    score_distribution: list[StatsScoreCountOut]


class StatsProgressOut(Schema):
    unit: ProgressUnit
    amount: float


class TimelineItemOut(LinkedItemOut):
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
    # A page of activities, newest first; each work they belong to once, which they name by ID.
    items: list[TimelineItemOut]
    records: list[TimelineRecordOut]
    # Each month with activity, newest first, on the first page only.
    months: list[TimelineMonthOut] | None
    # Read the page after this one with it; none on the last page.
    next_cursor: str | None


class StatsReplayActivityOut(Schema):
    total_count: int
    active_days: int
    max_count: int
    # The most days in a row with activity within the year.
    longest_streak: int
    # ISO weekday, 1 Monday to 7 Sunday; none without activity.
    most_active_weekday: int | None
    # The days of the year with activity, earliest first; the days left out had none.
    days: list[StatsActivityDayOut]
    # For each hour of the day, 0 to 23, the days with activity recorded in it in the server's zone; a day counts once
    # an hour.
    hours: list[int]
    # The hour recorded in most, the earliest of a tie; none with fewer than twenty recorded.
    peak_hour: int | None


class StatsReplayWorkOut(Schema):
    media_id: int
    # Its activities in the year: progress, scores and notes changed, watches and the finish.
    activity_count: int


class StatsReplayMonthOut(TimelineMonthOut):
    # The work the month was spent on most; none in a month without activity.
    media_id: int | None


class StatsReplayDatedWorkOut(Schema):
    media_id: int
    date: date


class StatsReplaySpanOut(Schema):
    media_id: int
    # Counted inclusively: started and finished on the same day is one day.
    days: int


class StatsReplayQuickestOut(StatsReplaySpanOut):
    amount: float
    unit: ProgressUnit


class StatsReplayWaitOut(Schema):
    media_id: int
    # From adding it to Plot as planned, or from its release day when it was added before it, to finishing it.
    days: int


class StatsReplayRewatchOut(Schema):
    media_id: int
    playthrough: int
    # The year it was first finished, before the year looked back on; none when no earlier finish has a day.
    first_year: int | None


class StatsReplayReunionOut(Schema):
    media_id: int
    # The year it was first finished, before the year looked back on.
    first_year: int


class StatsReplayRescoreOut(Schema):
    media_id: int
    before: float
    after: float


class StatsReplayDayCountOut(Schema):
    date: date
    count: int


class StatsReplayGameOut(Schema):
    media_id: int
    hours: float


class StatsReplayTimeOut(Schema):
    media_id: int
    # The progress made in it in the year, and that progress times its runtime.
    amount: float
    unit: ProgressUnit
    minutes: float


class StatsReplayBingeOut(Schema):
    media_id: int
    date: date
    episodes: int


class StatsReplayHighlightsOut(Schema):
    """Records of the year worth a card each; a highlight the year has nothing for is none or empty."""

    first_finished: StatsReplayDatedWorkOut | None
    last_finished: StatsReplayDatedWorkOut | None
    # The shortest start to finish of a work with more than one part (not a film).
    quickest: StatsReplayQuickestOut | None
    longest: StatsReplaySpanOut | None
    # Thirty days or more.
    longest_wait: StatsReplayWaitOut | None
    # The user's highest scored first.
    rewatched: list[StatsReplayRewatchOut]
    # The rewatch first finished longest before the year; none without one whose first finish has a day.
    reunion: StatsReplayReunionOut | None
    # The one dropped last first.
    dropped: list[int]
    # The biggest score change made in the year, a point or more.
    change_of_heart: StatsReplayRescoreOut | None
    busiest_day: StatsReplayDayCountOut | None
    # YYYY-MM.
    busiest_month: str | None
    # The game with the most hours played in the year.
    longest_game: StatsReplayGameOut | None
    # The most episodes of one work watched in one day, three or more.
    binge: StatsReplayBingeOut | None
    # The work the year spent the most time on, as the year's time counts it; none for games and books.
    most_time: StatsReplayTimeOut | None


class StatsReplayScoreGapOut(Schema):
    media_id: int
    score: float
    # The provider's average, out of ten as the user's score is.
    provider_score: float


class StatsReplayScoreCountOut(Schema):
    score_point: int
    count: int


class StatsReplayVersusOut(Schema):
    """The user's scores of the works finished in the year against their providers' averages."""

    # The user's score minus the provider's, on average; above zero is kinder than everyone else. None, with no gaps,
    # when fewer than five works have both scores.
    average_gap: float | None
    # The works the user differs on most, up to six, widest first.
    gaps: list[StatsReplayScoreGapOut]
    # The user's scores of the year's works, rounded to whole points (halves up), lowest first.
    score_counts: list[StatsReplayScoreCountOut]
    # The works scored ten, by the day they were finished.
    perfect: list[int]


class StatsReplayOldestOut(Schema):
    media_id: int
    release_year: int


class StatsReplaySeasonOut(Schema):
    # WINTER, SPRING, SUMMER or FALL, as AniList names a broadcast season.
    season: str
    count: int


class StatsReplayReleaseYearOut(Schema):
    year: int
    count: int


class StatsReplayErasOut(Schema):
    """When the year's works came out: that year or before it."""

    new_count: int
    old_count: int
    # Years between coming out and the year looked back on.
    average_age: float | None
    # The oldest, by its release year; none without a work released by the year.
    oldest: StatsReplayOldestOut | None
    # The works of each release year up to the year looked back on, earliest first.
    release_years: list[StatsReplayReleaseYearOut]
    # The year's own release the user got to soonest after it came out; none without one with a whole release date.
    quickest_new: StatsReplaySpanOut | None
    # Anime of the year's own broadcast seasons.
    anime_seasons: list[StatsReplaySeasonOut]


class StatsReplayKeyCountOut(Schema):
    key: str
    count: int


class StatsReplayCategoryOut(Schema):
    # The category as the library shows it.
    key: LibraryCategory
    # Works finished in the year, and in the year before; none for the year before when it finished fewer than five,
    # too few to set beside this one.
    count: int
    previous_count: int | None


class StatsReplayCategoryTrendOut(Schema):
    """What the categories finished say of the year, for the page to word. Beside the year before: `first_changed` (the
    first category is another than last year's, `previous_key`), `started` (a category grew from none), `grew`, then
    `still_mostly` (the same first, 70% or more of the year), `still_first`, else `similar`. Alone: `mostly`, `first`,
    or `spread` (none holds 40%, or two lead alike)."""

    kind: Literal["first_changed", "started", "grew", "still_mostly", "still_first", "similar", "mostly", "first", "spread"]
    key: LibraryCategory | None
    previous_key: LibraryCategory | None


class StatsReplayLeaderWorksOut(Schema):
    """The works of the first value of each list, up to three: the user's highest scored first, then the ones the year
    was spent on most. Empty for a list without values."""

    genres: list[int]
    studios: list[int]
    creators: list[int]
    sources: list[int]


class StatsReplayTasteOut(Schema):
    """What the year's works share most, five of each at most, as stored for each work; names are kept as the
    providers give them.

    A game's platforms are where it came out, not where it was played, so they are not counted.
    """

    genres: list[StatsReplayKeyCountOut]
    studios: list[StatsReplayKeyCountOut]
    creators: list[StatsReplayKeyCountOut]
    # Shared most in the year and never among the works known before it (added, started or finished earlier).
    new_genres: list[str]
    new_studios: list[str]
    new_creators: list[str]
    # AniList source material codes, such as MANGA or ORIGINAL.
    sources: list[StatsReplayKeyCountOut]
    leader_works: StatsReplayLeaderWorksOut
    # Every category finished in the year, and in the year before when it is set beside it, most this year first.
    categories: list[StatsReplayCategoryOut]
    # A category grows when its share of the works finished rose by five points or more and by two works or more, the
    # one that rose most. None without works finished in the year.
    category_trend: StatsReplayCategoryTrendOut | None


class StatsReplayColorOut(Schema):
    # #rrggbb.
    color: str
    # From 0.3 to 1: the work's activity in the year, up to twice the top works' median, nudged by its score.
    weight: float


class StatsReplayTotalsOut(Schema):
    completed_count: int
    recorded_minutes: float
    active_days: int


class StatsReplayListOut(Schema):
    id: int
    title: str


class StatsReplayListsOut(Schema):
    # Lists made in the year, and the first three; titles may repeat.
    count: int
    first: list[StatsReplayListOut]


class StatsReplayOut(Schema):
    """A year looked back on: what happened in it, not the library as it is now (that is the summary).

    Works are given by media ID, and `works` has the library row the screen draws each by, for the works the user
    still has.
    """

    year: int
    # The years with anything to look back on, newest first; this year is always one.
    years: list[int]
    start_date: date
    end_date: date
    # Works with a record finished in the year, a season included; each work once.
    completed_count: int
    # The progress made in the year: TV seasons by their watches, other records by the changes made to them.
    progress: list[StatsProgressOut]
    recorded_minutes: float
    # Each finished work's latest scored record.
    average_score: float | None
    # The year before's headline numbers, to compare with; none before year 2.
    previous: StatsReplayTotalsOut | None
    # The works the year was spent on most, by activity.
    top_works: list[StatsReplayWorkOut]
    # January to December.
    months: list[StatsReplayMonthOut]
    # The top works' poster colors, each once, heaviest first; the months' works fill in below three colors.
    palette: list[StatsReplayColorOut]
    highlights: StatsReplayHighlightsOut
    versus: StatsReplayVersusOut
    # The works the year touched: anything done with them in it, a finish included.
    eras: StatsReplayErasOut
    taste: StatsReplayTasteOut
    # Works the year spent time on that are still in progress or paused now, most recently changed first; up to eight.
    still_going: list[int]
    lists: StatsReplayListsOut
    activity: StatsReplayActivityOut
    works: list[LibraryRecordOut]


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
