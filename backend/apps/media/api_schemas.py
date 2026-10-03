from datetime import date, datetime
from typing import Any, Literal

from ninja import Schema

from apps.providers.credit_types import CatalogOut, EntityRef
from apps.providers.publication_types import PublicationDate
from .tracking_schemas import LibraryCategory


class CharacterAppearanceOut(Schema):
    provider_id: str
    title: str
    subtitle: str
    original_title: str | None = None
    media_type: str
    participation_role: str | None
    character_name: str | None
    image_url: str
    release_year: int | None
    external_url: str


class CharacterAlternativeNameOut(Schema):
    text: str
    spoiler: bool


# Detail responses describe one entity. Its role in the current work is a credit the client already has.
class CharacterDetailOut(Schema):
    provider_key: str
    entity_type: Literal["character"]
    ref: EntityRef
    name: str
    native_name: str | None
    alternative_names: list[CharacterAlternativeNameOut]
    image_url: str | None
    description: str | None
    gender: str | None
    birth_date: str | None
    age: str | None
    height: str | None
    blood_type: str | None
    external_url: str | None
    appearances: list[CharacterAppearanceOut]


class PersonDetailOut(Schema):
    provider_key: str
    entity_type: Literal["person"]
    ref: EntityRef
    name: str
    image_url: str | None
    description: str | None
    gender: str | None
    birth_date: str | None
    death_date: str | None
    age: str | None
    home_town: str | None
    occupations: list[str]
    external_url: str | None
    appearances: list[CharacterAppearanceOut]


class NextReleaseOut(Schema):
    season_number: int | None
    episode_number: int
    precision: str
    airs_at: datetime
    # The day of a date-only release; null for a timed one, whose day depends on the viewer's time zone.
    release_date: date | None = None


class LibraryClassificationOut(Schema):
    automatic: LibraryCategory
    override: LibraryCategory | None
    effective: LibraryCategory


class WorkTrackingScopeOut(Schema):
    kind: Literal["work"]


class SeasonTrackingScopeOut(Schema):
    kind: Literal["season", "season_summary"]
    entry_id: int
    season_number: int
    playthrough: int


class LibraryItemOut(Schema):
    edition_title: str = ""
    classification: LibraryClassificationOut
    tracking_scope: WorkTrackingScopeOut | SeasonTrackingScopeOut
    score_scale: int = 10
    id: int
    media_id: int
    slug: str
    title: str
    original_title: str | None
    media_type: str
    status: str
    progress: float
    total: int | None
    score: float | None
    playthrough: int
    started_on: date | None
    finished_on: date | None
    started_on_unknown: bool
    finished_on_unknown: bool
    notes: str
    created_at: datetime
    updated_at: datetime
    release_year: int | None
    poster_url: str
    default_poster_url: str = ""
    artwork_point_color: str = ""
    external_url: str
    provider: str
    provider_id: str
    parent_entry_id: int | None
    season_number: int | None
    season_title: str
    season_poster_url: str
    has_custom_poster: bool = False
    has_custom_backdrop: bool = False
    backdrop_focus_x: float = 0.5
    backdrop_focus_y: float = 0.5
    description: str
    backdrop_url: str
    default_backdrop_url: str = ""
    genres: list[str]
    media_format: str
    media_status: str
    source: str
    studios: list[str]
    average_score: float | None
    duration_minutes: int | None
    season: str
    season_year: int | None
    catalog: CatalogOut
    release_date: str
    end_date: str
    creators: list[str]
    publishers: list[str]
    platforms: list[str]
    language: str
    episode_count: int | None
    time_to_beat_hastily_hours: float | None
    time_to_beat_normally_hours: float | None
    time_to_beat_completely_hours: float | None
    time_to_beat_count: int | None
    next_release: NextReleaseOut | None
    progress_unit: str
    synced_season_count: int = 0


class LibrarySummaryOut(Schema):
    classification: LibraryClassificationOut
    tracking_scope: WorkTrackingScopeOut | SeasonTrackingScopeOut
    id: int
    media_id: int
    slug: str
    title: str
    media_type: str
    status: str
    progress: float
    total: int | None
    score: float | None
    playthrough: int
    started_on: date | None
    finished_on: date | None
    started_on_unknown: bool
    finished_on_unknown: bool
    created_at: datetime
    updated_at: datetime
    release_year: int | None
    poster_url: str
    provider: str
    provider_id: str
    parent_entry_id: int | None
    season_number: int | None
    season_title: str
    season_poster_url: str
    duration_minutes: int | None
    media_status: str
    release_date: str
    next_release: NextReleaseOut | None = None
    progress_unit: str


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


class CatalogMetadataOut(Schema):
    catalog: CatalogOut
    description: str
    backdrop_url: str
    genres: list[str]
    media_format: str
    media_status: str
    source: str
    studios: list[str]
    average_score: float | None
    duration_minutes: int | None
    season: str
    season_year: int | None
    release_date: str
    end_date: str
    creators: list[str]
    publishers: list[str]
    platforms: list[str]
    language: str
    episode_count: int | None
    time_to_beat_hastily_hours: float | None
    time_to_beat_normally_hours: float | None
    time_to_beat_completely_hours: float | None
    time_to_beat_count: int | None
    progress_unit: str
    library_category: str
    classification_basis: str
    score_scale: int
    edition_title: str = ""


class MediaListItemOut(Schema):
    media_id: int
    entry_id: int | None
    slug: str
    title: str
    subtitle: str
    original_title: str | None
    media_type: str
    classification: LibraryClassificationOut
    provider_key: str
    provider_name: str
    provider_id: str
    year: int | None
    poster_url: str
    external_url: str
    total: int | None
    # Only catalog-only items carry provider payloads; library items open their detail screen.
    raw: dict[str, Any] | None
    metadata: CatalogMetadataOut | None


class MediaListSummaryOut(Schema):
    id: int
    title: str
    description: str
    cover_url: str
    cover_focus_x: float
    cover_focus_y: float
    has_custom_cover: bool
    item_count: int
    kind: str


class MediaListOut(MediaListSummaryOut):
    rules: dict[str, Any] | None = None
    share_path: str = ""
    items: list[MediaListItemOut]
    created_at: datetime
    updated_at: datetime


class SearchResultOut(Schema):
    library_category: str
    classification_basis: str
    provider_key: str
    provider_name: str
    provider_id: str
    media_type: str
    title: str
    subtitle: str
    original_title: str | None
    year: int | None
    poster_url: str
    external_url: str
    total: int | None
    raw: dict[str, Any]
    metadata: CatalogMetadataOut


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


class CatalogDetailOut(Schema):
    # Omitted means no year evidence; null explicitly replaces/clears a fallback.
    year: int | None = None
    original_title: str | None
    raw: dict[str, Any]
    metadata: CatalogMetadataOut
    artwork_point_color: str = ""


class StructureGroupOut(Schema):
    id: str
    title: str
    number: int | None
    item_count: int | None
    release_date: str
    poster_url: str
    description: str = ""
    end_date: str = ""
    media_status: str = ""
    average_score: float | None = None
    duration_minutes: int | None = None


class StructureItemOut(Schema):
    publication_date: PublicationDate | None = None
    id: str
    number: int | None
    title: str
    subtitle: str
    description: str
    release_date: str
    image_url: str
    external_url: str
    duration_minutes: int | None


class RelatedMediaOut(Schema):
    id: str
    title: str
    subtitle: str
    original_title: str | None = None
    relation: str
    media_type: str
    poster_url: str
    external_url: str
    release_year: int | None


class MediaStructureOut(Schema):
    kind: str
    provider: str
    selected_group: str
    groups: list[StructureGroupOut]
    items: list[StructureItemOut]
    related: list[RelatedMediaOut]


class LibraryStructureBatchItemOut(Schema):
    entry_id: int
    structure: MediaStructureOut | None = None
    error: str = ""


class LibraryStructuresOut(Schema):
    results: list[LibraryStructureBatchItemOut]


class DeleteResponseOut(Schema):
    ok: bool


class LibraryDeleteOut(DeleteResponseOut):
    deleted_entry_ids: list[int]


class ReleaseEventOut(Schema):
    id: int
    entry_id: int
    media_id: int
    slug: str
    title: str
    media_type: str
    status: str
    poster_url: str
    source: str
    kind: str
    season_number: int | None
    episode_number: int | None
    label: str
    precision: str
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


class TrackingEventOut(Schema):
    id: int
    entry_id: int
    media_id: int
    playthrough: int
    kind: str
    payload: dict[str, Any]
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
    days: list[StatsActivityDayOut]


class TimelineRecordOut(Schema):
    id: str
    activity_key: str
    kind: str
    entry_id: int
    media_id: int
    title: str
    media_type: str
    classification: LibraryClassificationOut
    poster_url: str
    playthrough: int
    season_number: int | None
    episode_number: int | None
    episode_title: str
    progress_unit: str
    payload: dict[str, Any]
    occurred_on: date
    occurred_at: datetime | None


class TimelineOut(Schema):
    records: list[TimelineRecordOut]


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


class EpisodeWatchCreateIn(Schema):
    episode_number: int
    provider_episode_id: str = ""
    watched_at: datetime | None = None


class EpisodeWatchPatchIn(Schema):
    watched_at: datetime | None
    watched_at_unknown: bool = False
