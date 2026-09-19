export type User = {
  id: number;
  username: string;
  email: string;
  is_staff: boolean;
  is_superuser: boolean;
};

export type LoginResult = User | { requires_two_factor: true };

export type ManagedUserRole = "owner" | "admin" | "user";

export type ManagedUser = {
  id: number;
  username: string;
  email: string;
  avatar_data_url: string;
  role: ManagedUserRole;
  is_active: boolean;
  last_login: string | null;
};

export type ManagedUserCreate = {
  username: string;
  email: string;
  password: string;
  current_password: string;
  role: Exclude<ManagedUserRole, "owner">;
};

export type ManagedUserUpdate = {
  current_password: string;
  is_active?: boolean;
  role?: Exclude<ManagedUserRole, "owner">;
};

export type Passkey = {
  id: number;
  name: string;
  created_at: string;
  last_used_at: string | null;
  backed_up: boolean;
};

export type SecurityStatus = {
  totp_enabled: boolean;
  recovery_codes_remaining: number;
  passkeys: Passkey[];
  sudo_mode_expires_at: string | null;
};

export type TotpSetup = {
  secret: string;
  provisioning_uri: string;
  qr_code_data_url: string;
};

export type UserPreferences = {
  theme: "system" | "light" | "dark";
  setup_completed: boolean;
  search_sources: Partial<Record<MediaType, string[]>>;
  date_format: "yyyy-mm-dd" | "yyyy.mm.dd" | "dd/mm/yyyy" | "mm/dd/yyyy";
  time_format: "24h" | "12h";
  week_starts_on: "monday" | "sunday" | "saturday";
  locale: "ko-KR" | "en-US" | "ja-JP";
  set_finished_on_complete: boolean;
  set_started_on_progress: boolean;
  complete_all_tv_seasons: boolean;
  library_grouping: "status" | "none";
  duplicate_display: "latest" | "all";
  library_sort: "recent" | "title" | "release" | "progress";
  related_link_behavior: "internal" | "external";
  avatar_data_url: string;
  home_background_url: string;
  home_sections: HomeSectionPreference[];
};

export type UserPreferencesPatch = Partial<UserPreferences>;

export type SearchCategorySources = {
  media_type: MediaType;
  default_sources: string[];
  sources: Array<{ provider_key: string; display_name: string; available: boolean }>;
};

export type DataImportResult = {
  media_count: number;
  tracking_count: number;
  episode_watch_count: number;
  event_count: number;
};

export type HomeSectionKey =
  | "in_progress"
  | "planned"
  | "recent"
  | "completed"
  | "highly_rated"
  | "movie"
  | "tv"
  | "anime"
  | "manga"
  | "game"
  | "book";

export type HomeSectionPreference = {
  key: HomeSectionKey;
  limit: number;
};

export type Provider = {
  provider_key: string;
  display_name: string;
  enabled: boolean;
  media_types: string[];
  settings: Record<string, unknown>;
  credentials_configured: boolean;
};

export type ProviderPatch = {
  enabled?: boolean;
  settings?: Record<string, unknown>;
  credentials?: Record<string, unknown>;
  clear_credentials?: boolean;
};

export type NotificationProvider =
  | "discord"
  | "telegram"
  | "email"
  | "ntfy"
  | "slack"
  | "google-chat"
  | "mattermost"
  | "gotify"
  | "pushover"
  | "pushbullet"
  | "apprise-api"
  | "apprise"
  | "bark"
  | "chanify"
  | "guilded"
  | "home-assistant"
  | "ifttt"
  | "matrix"
  | "rocket-chat"
  | "synology-chat"
  | "webex";
export type NotificationDeliveryMode = "before" | "daily_digest";
export type NotificationEventKind = "episode" | "release";
export type NotificationMediaType = "movie" | "tv" | "anime" | "manga" | "game" | "book";
export type NotificationTrackingStatus = "planned" | "in_progress" | "completed";

export type NotificationChannel = {
  id: number;
  name: string;
  provider: NotificationProvider;
  provider_label: string;
  enabled: boolean;
  destination_label: string;
  settings: Record<string, string | number | boolean>;
  rule_count: number;
  last_tested_at: string | null;
  last_test_success: boolean | null;
  last_error: string;
  created_at: string;
  updated_at: string;
};

export type NotificationChannelCreate = {
  name: string;
  provider: NotificationProvider;
  enabled: boolean;
  config: Record<string, string | number>;
};

export type NotificationChannelPatch = Partial<Omit<NotificationChannelCreate, "config">> & {
  config?: Record<string, string | number>;
};

export type NotificationRule = {
  id: number;
  name: string;
  channel_id: number;
  channel_name: string;
  enabled: boolean;
  delivery_mode: NotificationDeliveryMode;
  delivery_mode_label: string;
  lead_minutes: number;
  include_date_only: boolean;
  date_only_time: string;
  digest_time: string;
  digest_days_ahead: number;
  media_types: NotificationMediaType[];
  event_kinds: NotificationEventKind[];
  tracking_statuses: NotificationTrackingStatus[];
  excluded_media_ids: number[];
  created_at: string;
  updated_at: string;
};

export type NotificationRuleCreate = Omit<NotificationRule, "id" | "channel_name" | "delivery_mode_label" | "created_at" | "updated_at">;
export type NotificationRulePatch = Partial<Omit<NotificationRuleCreate, "channel_id">> & { channel_id?: number };

export type AuthPoster = {
  tmdb_id: number;
  media_type: "movie" | "tv";
  title: string;
  year: number | null;
  poster_path: string;
  image_url: string;
};

export type AuthPosterManifest = {
  posters: string[];
  items?: Omit<AuthPoster, "poster_path">[];
  registration_open: boolean;
};

export type MediaType = "movie" | "tv" | "anime" | "manga" | "game" | "book" | "comic" | "boardgame";
export type DiscoverMediaType = Exclude<MediaType, "comic" | "boardgame">;

export type SearchResult = {
  library_category?: string;
  classification_basis?: string;
  provider_key: string;
  provider_name: string;
  provider_id: string;
  media_type: MediaType;
  title: string;
  subtitle: string;
  year: number | null;
  poster_url: string;
  external_url: string;
  total: number | null;
  raw: Record<string, unknown>;
  metadata: MediaMetadata;
};

export type CatalogDetail = {
  raw: Record<string, unknown>;
  metadata: MediaMetadata;
  artwork_point_color: string;
};

export type SearchProblem = {
  provider_key: string;
  provider_name: string;
  message: string;
};

export type SearchResponse = {
  pagination: { page: number; total_pages: number | null; has_next: boolean };
  results: SearchResult[];
  problems: SearchProblem[];
};

export type DiscoverSection = {
  key: string;
  title: string;
  items: SearchResult[];
};

export type DiscoverResponse = {
  media_type: DiscoverMediaType;
  sections: DiscoverSection[];
  problems: SearchProblem[];
};

export type CharacterCredit = {
  provider_id: string;
  name: string;
  role: string;
  image_url: string;
  voice_actor_id: string;
  voice_actor_name: string;
  voice_actor_image_url: string;
  voice_actor_language: string;
  credit_id: string;
  episode_count: number | null;
};

export type CharacterPerson = {
  name: string;
  native_name: string;
  image_url: string;
  description: string;
  language: string;
  gender: string;
  birth_date: string;
  death_date: string;
  age: string;
  home_town: string;
  blood_type: string;
  occupations: string[];
  years_active: string;
  external_url: string;
};

export type CharacterAppearance = {
  provider_id: string;
  title: string;
  subtitle: string;
  media_type: string;
  role: string;
  image_url: string;
  release_year: number | null;
  external_url: string;
};

export type CharacterAlternativeName = {
  text: string;
  spoiler: boolean;
};

export type CharacterDetail = {
  provider_key: string;
  entity_type: "character" | "cast";
  name: string;
  native_name: string;
  alternative_names: CharacterAlternativeName[];
  role: string;
  image_url: string;
  description: string;
  gender: string;
  birth_date: string;
  age: string;
  height: string;
  blood_type: string;
  episode_count: number | null;
  external_url: string;
  performer: CharacterPerson | null;
  appearances: CharacterAppearance[];
};

export type MediaMetadata = {
  publication_format?: string;
  edition_statement?: string;
  volume_label?: string;
  series_title?: string;
  edition_title?: string;
  availability_status?: string;
  library_category?: string;
  classification_basis?: string;
  score_scale?: number;
  description: string;
  backdrop_url: string;
  backdrop_focus_x?: number;
  backdrop_focus_y?: number;
  genres: string[];
  media_format: string;
  media_status: string;
  source: string;
  studios: string[];
  average_score: number | null;
  duration_minutes: number | null;
  season: string;
  season_year: number | null;
  characters: CharacterCredit[];
  release_date: string;
  end_date: string;
  creators: string[];
  publishers: string[];
  platforms: string[];
  language: string;
  isbn: string;
  episode_count: number | null;
  chapter_count: number | null;
  volume_count: number | null;
  page_count: number | null;
  time_to_beat_hastily_hours: number | null;
  time_to_beat_normally_hours: number | null;
  time_to_beat_completely_hours: number | null;
  time_to_beat_count: number | null;
  progress_unit: "item" | "episode" | "chapter" | "issue" | "hour" | "page" | "play";
};

export type NextRelease = {
  season_number: number | null;
  episode_number: number;
  precision: "datetime" | "date";
  airs_at: string;
};

export type LibraryItem = {
  id: number;
  media_id: number;
  slug: string;
  title: string;
  original_title: string;
  media_type: string;
  status: string;
  progress: number;
  total: number | null;
  score: number | null;
  repeats: number;
  playthrough: number;
  started_on: string | null;
  finished_on: string | null;
  started_on_unknown: boolean;
  finished_on_unknown: boolean;
  notes: string;
  created_at: string;
  updated_at: string;
  release_year: number | null;
  poster_url: string;
  default_poster_url: string;
  artwork_point_color: string;
  external_url: string;
  provider: string;
  provider_id: string;
  season_number: number | null;
  parent_entry_id: number | null;
  season_title: string;
  season_poster_url: string;
  has_custom_poster: boolean;
  has_custom_backdrop: boolean;
  default_backdrop_url: string;
  next_release: NextRelease | null;
  synced_season_count?: number;
} & MediaMetadata;

export type LibrarySummary = Pick<
  LibraryItem,
  | "id"
  | "media_id"
  | "slug"
  | "title"
  | "media_type"
  | "library_category"
  | "status"
  | "progress"
  | "total"
  | "score"
  | "repeats"
  | "playthrough"
  | "started_on"
  | "finished_on"
  | "started_on_unknown"
  | "finished_on_unknown"
  | "created_at"
  | "updated_at"
  | "release_year"
  | "poster_url"
  | "provider"
  | "provider_id"
  | "season_number"
  | "parent_entry_id"
  | "season_title"
  | "season_poster_url"
  | "duration_minutes"
  | "media_status"
  | "release_date"
  | "next_release"
  | "progress_unit"
>;

export type MediaListItem = SearchResult & {
  media_id: number;
  entry_id: number | null;
  slug: string;
};

export type MediaListSummary = {
  id: number;
  title: string;
  description: string;
  cover_url: string;
  cover_focus_x: number;
  cover_focus_y: number;
  has_custom_cover: boolean;
  item_count: number;
};

export type MediaList = MediaListSummary & {
  share_path: string;
  items: MediaListItem[];
  created_at: string;
  updated_at: string;
};

export type MediaListWrite = {
  title: string;
  description: string;
};

export type AppBootstrap = {
  user: User;
  preferences: UserPreferences;
  library: LibrarySummary[];
};

export type StatsActivity = {
  start_date: string;
  end_date: string;
  total_count: number;
  active_days: number;
  max_count: number;
  days: Array<{
    date: string;
    count: number;
  }>;
};

export type TimelineRecord = {
  id: string;
  activity_key: string;
  kind: string;
  entry_id: number;
  media_id: number;
  title: string;
  media_type: MediaType;
  library_category: string;
  poster_url: string;
  playthrough: number;
  season_number: number | null;
  episode_number: number | null;
  episode_title: string;
  progress_unit: LibraryItem["progress_unit"];
  payload: TrackingEvent["payload"];
  occurred_on: string;
  occurred_at: string | null;
};

export type Timeline = {
  records: TimelineRecord[];
};

export type ReleaseCalendarEvent = {
  id: number;
  entry_id: number;
  media_id: number;
  slug: string;
  title: string;
  media_type: MediaType;
  status: string;
  poster_url: string;
  source: string;
  kind: "episode" | "release";
  season_number: number | null;
  episode_number: number | null;
  label: string;
  precision: "datetime" | "date";
  airs_at: string;
};

export type ReleaseCalendar = {
  events: ReleaseCalendarEvent[];
  stale: boolean;
  refreshed_at: string | null;
  eligible_media_count: number;
};

export type ReleaseCalendarRefresh = {
  media_count: number;
  event_count: number;
  removed_event_count: number;
  refreshed_at: string;
};

export type StructureGroup = {
  id: string;
  title: string;
  number: number | null;
  item_count: number | null;
  release_date: string;
  poster_url: string;
  description: string;
  end_date: string;
  media_status: string;
  average_score: number | null;
  duration_minutes: number | null;
};

export type StructureItem = {
  id: string;
  number: number | null;
  title: string;
  subtitle: string;
  description: string;
  release_date: string;
  image_url: string;
  external_url: string;
  duration_minutes: number | null;
};

export type EpisodeWatch = {
  id: number;
  entry_id: number;
  playthrough: number;
  season_number: number;
  episode_number: number;
  provider_episode_id: string;
  watched_at: string | null;
  watched_at_unknown: boolean;
  created_at: string;
};

export type RelatedMedia = {
  id: string;
  title: string;
  subtitle: string;
  relation: string;
  media_type: string;
  poster_url: string;
  external_url: string;
  release_year: number | null;
};

export type MediaStructure = {
  kind: "none" | "episodes" | "editions" | "series";
  provider: string;
  selected_group: string;
  groups: StructureGroup[];
  items: StructureItem[];
  related: RelatedMedia[];
};

export type LibraryStructuresResponse = {
  results: Array<{
    entry_id: number;
    structure?: MediaStructure | null;
    error: string;
  }>;
};

export type TrackingFields = {
  library_category?: string;
  status: string;
  progress: number;
  total: number | null;
  score: number | null;
  repeats: number;
  started_on: string | null;
  finished_on: string | null;
  started_on_unknown: boolean;
  finished_on_unknown: boolean;
  notes: string;
};

export type AddLibraryPayload = Omit<SearchResult, "metadata"> & TrackingFields;

export type TrackingPatch = Partial<TrackingFields>;

export type TrackingEvent = {
  id: number;
  entry_id: number;
  media_id: number;
  playthrough: number;
  kind: string;
  payload: {
    field?: string;
    from?: unknown;
    to?: unknown;
    source?: string;
    requested_delta?: number;
    applied_delta?: number;
  };
  occurred_at: string;
};
