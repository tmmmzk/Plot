# API 필드 조사 목록

기준: 2026-09-30, `5dffd5a` (`develop`). 상태: 조사 당시 스냅샷, 아카이브.

[API 필드 의미 조사](../plans/api-field-semantics-audit.md)의 기계 추출 근거다. 현재 구현은 [최종 구현 계획](../plans/catalog-contract-implementation-plan.md)을 따르고, 변경 대상은 현재 코드에서 다시 추출한다. 이 목록은 현재 API 명세로 갱신하지 않는다.

백엔드 Schema 클래스 84개, 직접 필드 선언 597개(서로 다른 이름 251개), Ninja 경로 113개를 기록했다. 상속 필드는 부모 클래스 선언과 함께 읽는다. 입력 인자는 기준 코드의 함수 선언이며, 전체 공개 URL은 라우터 등록 prefix를 함께 확인한다.

## 백엔드 스키마와 직접 선언 필드

### `backend/apps/core/admin_api.py`

[소스](../../backend/apps/core/admin_api.py)

- **ManagedUserOut** (L49, 부모: Schema): `id: int`, `username: str`, `email: str`, `avatar_data_url: str`, `role: str`, `is_active: bool`, `last_login: datetime | None`
- **ManagedUserCreateIn** (L59, 부모: Schema): `username: str`, `email: str`, `password: str`, `current_password: str`, `role: str`
- **ManagedUserUpdateIn** (L67, 부모: Schema): `current_password: str`, `is_active: bool | None`, `role: str | None`
- **ManagedUserPasswordResetIn** (L73, 부모: Schema): `current_password: str`, `new_password: str`, `reset_security: bool`
- **AuthPosterOut** (L79, 부모: Schema): `tmdb_id: int`, `media_type: str`, `title: str`, `year: int | None`, `poster_path: str`, `image_url: str`
- **AuthPosterSelectionIn** (L88, 부모: Schema): `tmdb_id: int`, `media_type: str`, `title: str`, `year: int | None`, `poster_path: str`
- **AuthPostersUpdateIn** (L96, 부모: Schema): `posters: list[AuthPosterSelectionIn]`

### `backend/apps/core/api_schemas.py`

[소스](../../backend/apps/core/api_schemas.py)

- **UserOut** (L6, 부모: Schema): `id: int`, `username: str`, `email: str`, `is_staff: bool`, `is_superuser: bool`
- **RegisterIn** (L14, 부모: Schema): `username: str`, `email: str`, `password: str`
- **LoginIn** (L20, 부모: Schema): `password: str`, `email: str`, `username: str`
- **ProfileUpdateIn** (L28, 부모: Schema): `username: str | None`, `email: str | None`
- **PasswordChangeIn** (L33, 부모: Schema): `current_password: str`, `new_password: str`
- **PreferencesOut** (L38, 부모: Schema): `theme: str`, `setup_completed: bool`, `search_sources: dict[str, list[str]]`, `date_format: str`, `time_format: str`, `week_starts_on: str`, `locale: str`, `set_finished_on_complete: bool`, `set_started_on_progress: bool`, `complete_all_tv_seasons: bool`, `library_grouping: str`, `duplicate_display: str`, `library_sort: str`, `related_link_behavior: str`, `show_voice_actor_info: bool`, `avatar_data_url: str`, `home_background_url: str`, `home_sections: list[dict[str, Any]]`
- **PreferencesPatchIn** (L59, 부모: Schema): `theme: str | None`, `setup_completed: bool | None`, `search_sources: dict[str, list[str]] | None`, `date_format: str | None`, `time_format: str | None`, `week_starts_on: str | None`, `locale: str | None`, `set_finished_on_complete: bool | None`, `set_started_on_progress: bool | None`, `complete_all_tv_seasons: bool | None`, `library_grouping: str | None`, `duplicate_display: str | None`, `library_sort: str | None`, `related_link_behavior: str | None`, `show_voice_actor_info: bool | None`, `avatar_data_url: str | None`, `home_sections: list[dict[str, Any]] | None`
- **DataImportOut** (L79, 부모: Schema): `media_count: int`, `tracking_count: int`, `episode_watch_count: int`, `event_count: int`

### `backend/apps/core/security_api.py`

[소스](../../backend/apps/core/security_api.py)

- **SecuritySudoIn** (L65, 부모: Schema): `current_password: str`, `code: str`
- **CodeIn** (L70, 부모: Schema): `code: str`
- **PasskeyRegistrationIn** (L74, 부모: Schema): `name: str`, `credential: dict[str, Any]`
- **PasskeyAuthenticationIn** (L79, 부모: Schema): `credential: dict[str, Any]`
- **PasskeyOut** (L83, 부모: Schema): `id: int`, `name: str`, `created_at: datetime`, `last_used_at: datetime | None`, `backed_up: bool`
- **SecurityStatusOut** (L91, 부모: Schema): `totp_enabled: bool`, `recovery_codes_remaining: int`, `passkeys: list[PasskeyOut]`, `sudo_mode_expires_at: datetime | None`

### `backend/apps/media/api_routes/artwork.py`

[소스](../../backend/apps/media/api_routes/artwork.py)

- **ArtworkFocusIn** (L21, 부모: Schema): `x: float`, `y: float`

### `backend/apps/media/api_schemas.py`

[소스](../../backend/apps/media/api_schemas.py)

- **VoiceActorOut** (L7, 부모: Schema): `id: str`, `name: str`, `native_name: str`, `image_url: str`, `language: str`, `external_url: str`
- **CharacterOut** (L16, 부모: Schema): `provider_id: str`, `name: str`, `role: str`, `image_url: str`, `voice_actor_id: str`, `voice_actor_name: str`, `voice_actor_image_url: str`, `voice_actor_language: str`, `voice_actors: list[VoiceActorOut]`, `credit_id: str`, `episode_count: int | None`
- **CharacterPersonOut** (L30, 부모: Schema): `name: str`, `native_name: str`, `image_url: str`, `description: str`, `language: str`, `gender: str`, `birth_date: str`, `death_date: str`, `age: str`, `home_town: str`, `blood_type: str`, `occupations: list[str]`, `years_active: str`, `external_url: str`
- **CharacterAppearanceOut** (L47, 부모: Schema): `provider_id: str`, `title: str`, `subtitle: str`, `media_type: str`, `role: str`, `image_url: str`, `release_year: int | None`, `external_url: str`
- **CharacterAlternativeNameOut** (L58, 부모: Schema): `text: str`, `spoiler: bool`
- **CharacterDetailOut** (L63, 부모: Schema): `provider_key: str`, `entity_type: str`, `name: str`, `native_name: str`, `alternative_names: list[CharacterAlternativeNameOut]`, `role: str`, `image_url: str`, `description: str`, `gender: str`, `birth_date: str`, `age: str`, `height: str`, `blood_type: str`, `episode_count: int | None`, `external_url: str`, `performer: CharacterPersonOut | None`, `appearances: list[CharacterAppearanceOut]`
- **NextReleaseOut** (L83, 부모: Schema): `season_number: int | None`, `episode_number: int`, `precision: str`, `airs_at: datetime`, `release_date: date | None`
- **LibraryItemOut** (L92, 부모: Schema): `publication_format: str`, `edition_statement: str`, `volume_label: str`, `series_title: str`, `edition_title: str`, `availability_status: str`, `isbn_identifiers: list[str]`, `library_category: str`, `classification_basis: str`, `score_scale: int`, `id: int`, `media_id: int`, `slug: str`, `title: str`, `original_title: str`, `media_type: str`, `status: str`, `progress: float`, `total: int | None`, `score: float | None`, `repeats: int`, `playthrough: int`, `started_on: date | None`, `finished_on: date | None`, `started_on_unknown: bool`, `finished_on_unknown: bool`, `notes: str`, `created_at: datetime`, `updated_at: datetime`, `release_year: int | None`, `poster_url: str`, `default_poster_url: str`, `artwork_point_color: str`, `external_url: str`, `provider: str`, `provider_id: str`, `parent_entry_id: int | None`, `season_number: int | None`, `season_title: str`, `season_poster_url: str`, `has_custom_poster: bool`, `has_custom_backdrop: bool`, `backdrop_focus_x: float`, `backdrop_focus_y: float`, `description: str`, `backdrop_url: str`, `default_backdrop_url: str`, `genres: list[str]`, `media_format: str`, `media_status: str`, `source: str`, `studios: list[str]`, `average_score: float | None`, `duration_minutes: int | None`, `season: str`, `season_year: int | None`, `characters: list[CharacterOut]`, `release_date: str`, `end_date: str`, `creators: list[str]`, `publishers: list[str]`, `platforms: list[str]`, `language: str`, `isbn: str`, `episode_count: int | None`, `chapter_count: int | None`, `volume_count: int | None`, `page_count: int | None`, `time_to_beat_hastily_hours: float | None`, `time_to_beat_normally_hours: float | None`, `time_to_beat_completely_hours: float | None`, `time_to_beat_count: int | None`, `next_release: NextReleaseOut | None`, `progress_unit: str`, `synced_season_count: int`
- **LibrarySummaryOut** (L170, 부모: Schema): `library_category: str`, `id: int`, `media_id: int`, `slug: str`, `title: str`, `media_type: str`, `status: str`, `progress: float`, `total: int | None`, `score: float | None`, `repeats: int`, `playthrough: int`, `started_on: date | None`, `finished_on: date | None`, `started_on_unknown: bool`, `finished_on_unknown: bool`, `created_at: datetime`, `updated_at: datetime`, `release_year: int | None`, `poster_url: str`, `provider: str`, `provider_id: str`, `parent_entry_id: int | None`, `season_number: int | None`, `season_title: str`, `season_poster_url: str`, `duration_minutes: int | None`, `media_status: str`, `release_date: str`, `next_release: NextReleaseOut | None`, `progress_unit: str`
- **MediaListWriteIn** (L204, 부모: Schema): `title: str`, `description: str`, `kind: Literal['manual', 'smart'] | None`
- **SmartListRulesIn** (L210, 부모: Schema): `rules: dict[str, Any]`
- **SmartListPreviewOut** (L214, 부모: Schema): `count: int`, `total: int`
- **MediaListKindIn** (L220, 부모: Schema): `kind: Literal['manual', 'smart']`
- **SmartListOptionOut** (L224, 부모: Schema): `value: str`, `count: int`
- **SmartListOptionsOut** (L229, 부모: Schema): `format: list[SmartListOptionOut]`, `source: list[SmartListOptionOut]`, `language: list[SmartListOptionOut]`, `genre: list[SmartListOptionOut]`, `studio: list[SmartListOptionOut]`, `creator: list[SmartListOptionOut]`, `platform: list[SmartListOptionOut]`, `publisher: list[SmartListOptionOut]`
- **MediaListItemsIn** (L240, 부모: Schema): `media_ids: list[int]`
- **MediaListItemOut** (L244, 부모: Schema): `media_id: int`, `entry_id: int | None`, `slug: str`, `title: str`, `subtitle: str`, `media_type: str`, `library_category: str`, `provider_key: str`, `provider_name: str`, `provider_id: str`, `year: int | None`, `poster_url: str`, `external_url: str`, `total: int | None`, `raw: dict[str, Any] | None`, `metadata: dict[str, Any] | None`
- **MediaListSummaryOut** (L264, 부모: Schema): `id: int`, `title: str`, `description: str`, `cover_url: str`, `cover_focus_x: float`, `cover_focus_y: float`, `has_custom_cover: bool`, `item_count: int`, `kind: str`
- **MediaListOut** (L276, 부모: MediaListSummaryOut): `rules: dict[str, Any] | None`, `share_path: str`, `items: list[MediaListItemOut]`, `created_at: datetime`, `updated_at: datetime`
- **SearchResultOut** (L284, 부모: Schema): `library_category: str`, `classification_basis: str`, `provider_key: str`, `provider_name: str`, `provider_id: str`, `media_type: str`, `title: str`, `subtitle: str`, `year: int | None`, `poster_url: str`, `external_url: str`, `total: int | None`, `raw: dict[str, Any]`, `metadata: dict[str, Any]`
- **SearchProblemOut** (L301, 부모: Schema): `provider_key: str`, `provider_name: str`, `message: str`
- **SearchPaginationOut** (L307, 부모: Schema): `page: int`, `total_pages: int | None`, `has_next: bool`
- **SearchResponseOut** (L313, 부모: Schema): `pagination: SearchPaginationOut`, `results: list[SearchResultOut]`, `problems: list[SearchProblemOut]`
- **DiscoverSectionOut** (L319, 부모: Schema): `key: str`, `title: str`, `items: list[SearchResultOut]`
- **DiscoverResponseOut** (L325, 부모: Schema): `media_type: str`, `sections: list[DiscoverSectionOut]`, `problems: list[SearchProblemOut]`
- **CatalogDetailOut** (L331, 부모: Schema): `raw: dict[str, Any]`, `metadata: dict[str, Any]`, `artwork_point_color: str`
- **StructureGroupOut** (L337, 부모: Schema): `id: str`, `title: str`, `number: int | None`, `item_count: int | None`, `release_date: str`, `poster_url: str`, `description: str`, `end_date: str`, `media_status: str`, `average_score: float | None`, `duration_minutes: int | None`
- **StructureItemOut** (L351, 부모: Schema): `id: str`, `number: int | None`, `title: str`, `subtitle: str`, `description: str`, `release_date: str`, `image_url: str`, `external_url: str`, `duration_minutes: int | None`
- **RelatedMediaOut** (L363, 부모: Schema): `id: str`, `title: str`, `subtitle: str`, `relation: str`, `media_type: str`, `poster_url: str`, `external_url: str`, `release_year: int | None`
- **MediaStructureOut** (L374, 부모: Schema): `kind: str`, `provider: str`, `selected_group: str`, `groups: list[StructureGroupOut]`, `items: list[StructureItemOut]`, `related: list[RelatedMediaOut]`
- **LibraryStructureBatchItemOut** (L383, 부모: Schema): `entry_id: int`, `structure: MediaStructureOut | None`, `error: str`
- **LibraryStructuresOut** (L389, 부모: Schema): `results: list[LibraryStructureBatchItemOut]`
- **DeleteResponseOut** (L393, 부모: Schema): `ok: bool`
- **LibraryDeleteOut** (L397, 부모: DeleteResponseOut): `deleted_entry_ids: list[int]`
- **ReleaseEventOut** (L401, 부모: Schema): `id: int`, `entry_id: int`, `media_id: int`, `slug: str`, `title: str`, `media_type: str`, `status: str`, `poster_url: str`, `source: str`, `kind: str`, `season_number: int | None`, `episode_number: int | None`, `label: str`, `precision: str`, `airs_at: datetime`, `release_date: date | None`
- **ReleaseEventFeedOut** (L420, 부모: Schema): `events: list[ReleaseEventOut]`, `stale: bool`, `refreshed_at: datetime | None`, `eligible_media_count: int`
- **ReleaseScheduleRefreshOut** (L427, 부모: Schema): `media_count: int`, `event_count: int`, `removed_event_count: int`, `refreshed_at: datetime`
- **TrackingEventOut** (L434, 부모: Schema): `id: int`, `entry_id: int`, `media_id: int`, `playthrough: int`, `kind: str`, `payload: dict[str, Any]`, `occurred_at: datetime`
- **StatsActivityDayOut** (L444, 부모: Schema): `date: date`, `count: int`
- **StatsActivityOut** (L449, 부모: Schema): `start_date: date`, `end_date: date`, `total_count: int`, `active_days: int`, `max_count: int`, `days: list[StatsActivityDayOut]`
- **TimelineRecordOut** (L458, 부모: Schema): `id: str`, `activity_key: str`, `kind: str`, `entry_id: int`, `media_id: int`, `title: str`, `media_type: str`, `library_category: str`, `poster_url: str`, `playthrough: int`, `season_number: int | None`, `episode_number: int | None`, `episode_title: str`, `progress_unit: str`, `payload: dict[str, Any]`, `occurred_on: date`, `occurred_at: datetime | None`
- **TimelineOut** (L478, 부모: Schema): `records: list[TimelineRecordOut]`
- **EpisodeWatchOut** (L482, 부모: Schema): `id: int`, `entry_id: int`, `playthrough: int`, `season_number: int`, `episode_number: int`, `provider_episode_id: str`, `watched_at: datetime | None`, `watched_at_unknown: bool`, `created_at: datetime`
- **EpisodeWatchCreateIn** (L494, 부모: Schema): `episode_number: int`, `provider_episode_id: str`, `watched_at: datetime | None`
- **EpisodeWatchPatchIn** (L500, 부모: Schema): `watched_at: datetime | None`, `watched_at_unknown: bool`

### `backend/apps/media/tracking_schemas.py`

[소스](../../backend/apps/media/tracking_schemas.py)

- **AddLibraryItemIn** (L9, 부모: Schema): `library_category: str`, `provider_key: str`, `provider_id: str`, `media_type: str`, `title: str`, `subtitle: str`, `year: int | None`, `poster_url: str`, `external_url: str`, `total: int | None`, `raw: dict[str, Any] | None`, `status: str`, `progress: float`, `score: float | None`, `repeats: int`, `started_on: date | None`, `finished_on: date | None`, `started_on_unknown: bool`, `finished_on_unknown: bool`, `notes: str`
- **TrackingEntryCreateIn** (L32, 부모: Schema): `library_category: str`, `status: str`, `progress: float`, `total: int | None`, `score: float | None`, `repeats: int`, `started_on: date | None`, `finished_on: date | None`, `started_on_unknown: bool`, `finished_on_unknown: bool`, `notes: str`
- **TrackingEntryPatchIn** (L46, 부모: Schema): `library_category: str | None`, `status: str | None`, `progress: float | None`, `total: int | None`, `score: float | None`, `repeats: int | None`, `started_on: date | None`, `finished_on: date | None`, `started_on_unknown: bool | None`, `finished_on_unknown: bool | None`, `notes: str | None`
- **ProgressAdjustmentIn** (L60, 부모: Schema): `delta: int`

### `backend/apps/notifications/api.py`

[소스](../../backend/apps/notifications/api.py)

- **NotificationChannelCreateIn** (L34, 부모: Schema): `name: str`, `provider: str`, `enabled: bool`, `config: dict[str, Any]`
- **NotificationChannelPatchIn** (L41, 부모: Schema): `name: str | None`, `provider: str | None`, `enabled: bool | None`, `config: dict[str, Any] | None`
- **NotificationChannelOut** (L48, 부모: Schema): `id: int`, `name: str`, `provider: str`, `provider_label: str`, `enabled: bool`, `destination_label: str`, `settings: dict[str, Any]`, `rule_count: int`, `last_tested_at: datetime | None`, `last_test_success: bool | None`, `last_error: str`, `created_at: datetime`, `updated_at: datetime`
- **NotificationRuleCreateIn** (L64, 부모: Schema): `name: str`, `channel_id: int`, `enabled: bool`, `delivery_mode: str`, `lead_minutes: int`, `include_date_only: bool`, `date_only_time: time`, `digest_time: time`, `digest_days_ahead: int`, `media_types: list[str]`, `event_kinds: list[str]`, `tracking_statuses: list[str]`, `excluded_media_ids: list[int]`
- **NotificationRulePatchIn** (L80, 부모: Schema): `name: str | None`, `channel_id: int | None`, `enabled: bool | None`, `delivery_mode: str | None`, `lead_minutes: int | None`, `include_date_only: bool | None`, `date_only_time: time | None`, `digest_time: time | None`, `digest_days_ahead: int | None`, `media_types: list[str] | None`, `event_kinds: list[str] | None`, `tracking_statuses: list[str] | None`, `excluded_media_ids: list[int] | None`
- **NotificationRuleOut** (L96, 부모: Schema): `id: int`, `name: str`, `channel_id: int`, `channel_name: str`, `enabled: bool`, `delivery_mode: str`, `delivery_mode_label: str`, `lead_minutes: int`, `include_date_only: bool`, `date_only_time: str`, `digest_time: str`, `digest_days_ahead: int`, `media_types: list[str]`, `event_kinds: list[str]`, `tracking_statuses: list[str]`, `excluded_media_ids: list[int]`, `created_at: datetime`, `updated_at: datetime`
- **DeleteOut** (L117, 부모: Schema): `ok: bool`
- **NotificationEnabledIn** (L233, 부모: Schema): `enabled: bool`, `rule_id: int | None`, `rule_patch: NotificationRulePatchIn | None`
- **NotificationEnabledOut** (L239, 부모: Schema): `channel: NotificationChannelOut`, `rule: NotificationRuleOut | None`

### `backend/apps/providers/api.py`

[소스](../../backend/apps/providers/api.py)

- **ProviderOut** (L22, 부모: Schema): `provider_key: str`, `display_name: str`, `enabled: bool`, `priority: int`, `media_types: list[str]`, `capabilities: list[str]`, `settings: dict[str, Any]`, `credentials_configured: bool`, `last_health_status: str`, `last_health_message: str`, `last_health_checked_at: datetime | None`
- **ProviderPatchIn** (L36, 부모: Schema): `enabled: bool | None`, `priority: int | None`, `settings: dict[str, Any] | None`, `credentials: dict[str, Any] | None`, `clear_credentials: bool`
- **SearchSourceOut** (L44, 부모: Schema): `provider_key: str`, `display_name: str`, `available: bool`
- **SearchCategorySourcesOut** (L50, 부모: Schema): `media_type: str`, `default_sources: list[str]`, `sources: list[SearchSourceOut]`

## Ninja API 경로와 입력 선언

### `backend/apps/core/admin_api.py`

[소스](../../backend/apps/core/admin_api.py)

- **GET `/auth-posters`** — `list_auth_posters` (L281), 응답: `list[AuthPosterOut]`; 입력: `request`
- **GET `/auth-posters/search`** — `search_auth_posters` (L287), 응답: `list[AuthPosterOut]`; 입력: `request, query: str, media_type: str | None=None`
- **GET `/auth-posters/ranking`** — `rank_auth_posters` (L315), 응답: `list[AuthPosterOut]`; 입력: `request`
- **PUT `/auth-posters`** — `update_auth_posters` (L336), 응답: `list[AuthPosterOut]`; 입력: `request, payload: AuthPostersUpdateIn`
- **GET `/users`** — `list_managed_users` (L365), 응답: `list[ManagedUserOut]`; 입력: `request`
- **POST `/users`** — `create_managed_user` (L372), 응답: `ManagedUserOut`; 입력: `request, payload: ManagedUserCreateIn`
- **PATCH `/users/{user_id}`** — `update_managed_user` (L414), 응답: `ManagedUserOut`; 입력: `request, user_id: int, payload: ManagedUserUpdateIn`
- **POST `/users/{user_id}/reset-password`** — `reset_managed_user_password` (L450), 응답: `unspecified`; 입력: `request, user_id: int, payload: ManagedUserPasswordResetIn`

### `backend/apps/core/api_routes/auth.py`

[소스](../../backend/apps/core/api_routes/auth.py)

- **POST `/auth/register`** — `register` (L28), 응답: `UserOut`; 입력: `request, payload: RegisterIn`
- **POST `/auth/login`** — `login_view` (L68), 응답: `unspecified`; 입력: `request, payload: LoginIn`
- **POST `/auth/logout`** — `logout_view` (L107), 응답: `unspecified`; 입력: `request`

### `backend/apps/core/api_routes/data_transfer.py`

[소스](../../backend/apps/core/api_routes/data_transfer.py)

- **GET `/auth/data/export`** — `export_data` (L20), 응답: `unspecified`; 입력: `request`
- **POST `/auth/data/import`** — `import_data` (L28), 응답: `DataImportOut`; 입력: `request, file: File[UploadedFile]`

### `backend/apps/core/api_routes/preferences.py`

[소스](../../backend/apps/core/api_routes/preferences.py)

- **GET `/auth/preferences`** — `preferences` (L13), 응답: `PreferencesOut`; 입력: `request`
- **PATCH `/auth/preferences`** — `update_preferences` (L18), 응답: `PreferencesOut`; 입력: `request, payload: PreferencesPatchIn`

### `backend/apps/core/api_routes/profile.py`

[소스](../../backend/apps/core/api_routes/profile.py)

- **GET `/auth/me`** — `me` (L17), 응답: `UserOut`; 입력: `request`
- **PATCH `/auth/profile`** — `update_profile` (L22), 응답: `UserOut`; 입력: `request, payload: ProfileUpdateIn`
- **POST `/auth/change-password`** — `change_password` (L61), 응답: `unspecified`; 입력: `request, payload: PasswordChangeIn`

### `backend/apps/core/api_routes/profile_images.py`

[소스](../../backend/apps/core/api_routes/profile_images.py)

- **POST `/auth/avatar`** — `upload_avatar` (L18), 응답: `PreferencesOut`; 입력: `request, file: File[UploadedFile]`
- **DELETE `/auth/avatar`** — `delete_avatar` (L33), 응답: `PreferencesOut`; 입력: `request`
- **POST `/auth/home-background`** — `upload_home_background` (L43), 응답: `PreferencesOut`; 입력: `request, file: File[UploadedFile]`
- **DELETE `/auth/home-background`** — `delete_home_background` (L77), 응답: `PreferencesOut`; 입력: `request`

### `backend/apps/core/api_routes/public.py`

[소스](../../backend/apps/core/api_routes/public.py)

- **GET `/auth/csrf`** — `csrf` (L19), 응답: `unspecified`; 입력: `request`
- **GET `/auth/posters`** — `auth_posters` (L24), 응답: `unspecified`; 입력: `request`

### `backend/apps/core/security_api.py`

[소스](../../backend/apps/core/security_api.py)

- **GET `/auth/security`** — `security_status` (L151), 응답: `SecurityStatusOut`; 입력: `request`
- **POST `/auth/security/sudo`** — `enter_security_sudo` (L156), 응답: `SecurityStatusOut`; 입력: `request, payload: SecuritySudoIn`
- **POST `/auth/security/sudo/passkeys/options`** — `security_sudo_passkey_options` (L190), 응답: `unspecified`; 입력: `request`
- **POST `/auth/security/sudo/passkeys`** — `enter_security_sudo_with_passkey` (L219), 응답: `SecurityStatusOut`; 입력: `request, payload: PasskeyAuthenticationIn`
- **POST `/auth/security/totp/setup`** — `start_totp_setup` (L277), 응답: `unspecified`; 입력: `request`
- **POST `/auth/security/totp/confirm`** — `confirm_totp_setup` (L303), 응답: `unspecified`; 입력: `request, payload: CodeIn`
- **POST `/auth/security/totp/disable`** — `disable_totp` (L330), 응답: `SecurityStatusOut`; 입력: `request`
- **POST `/auth/security/totp/recovery-codes`** — `regenerate_recovery_codes` (L343), 응답: `unspecified`; 입력: `request`
- **POST `/auth/security/passkeys/register/options`** — `passkey_registration_options` (L354), 응답: `unspecified`; 입력: `request`
- **POST `/auth/security/passkeys/register`** — `register_passkey` (L383), 응답: `unspecified`; 입력: `request, payload: PasskeyRegistrationIn`
- **DELETE `/auth/security/passkeys/{passkey_id}`** — `delete_passkey` (L422), 응답: `SecurityStatusOut`; 입력: `request, passkey_id: int`
- **POST `/auth/passkeys/login/options`** — `passkey_login_options` (L432), 응답: `unspecified`; 입력: `request`
- **POST `/auth/passkeys/login`** — `passkey_login` (L448), 응답: `unspecified`; 입력: `request, payload: PasskeyAuthenticationIn`
- **POST `/auth/two-factor`** — `complete_two_factor_login` (L487), 응답: `unspecified`; 입력: `request, payload: CodeIn`

### `backend/apps/media/api_routes/artwork.py`

[소스](../../backend/apps/media/api_routes/artwork.py)

- **POST `/library/{entry_id}/artwork/{kind}`** — `upload_library_artwork` (L50), 응답: `LibraryItemOut`; 입력: `request, entry_id: int, kind: str, file: File[UploadedFile]`
- **PATCH `/library/{entry_id}/artwork/backdrop/focus`** — `update_library_backdrop_focus` (L108), 응답: `LibraryItemOut`; 입력: `request, entry_id: int, payload: ArtworkFocusIn`
- **DELETE `/library/{entry_id}/artwork/{kind}`** — `delete_library_artwork` (L125), 응답: `LibraryItemOut`; 입력: `request, entry_id: int, kind: str`

### `backend/apps/media/api_routes/calendar.py`

[소스](../../backend/apps/media/api_routes/calendar.py)

- **GET `/calendar`** — `release_calendar` (L19), 응답: `ReleaseEventFeedOut`; 입력: `request, start: date, end: date, tz: str | None=None`
- **POST `/calendar/refresh`** — `refresh_release_calendar` (L24), 응답: `ReleaseScheduleRefreshOut`; 입력: `request`
- **GET `/calendar/subscription`** — `calendar_subscription` (L41), 응답: `unspecified`; 입력: `request`
- **POST `/calendar/subscription`** — `create_calendar_subscription` (L47), 응답: `unspecified`; 입력: `request`
- **POST `/calendar/subscription/rotate`** — `rotate_calendar_subscription` (L53), 응답: `unspecified`; 입력: `request`
- **DELETE `/calendar/subscription`** — `delete_calendar_subscription` (L64), 응답: `unspecified`; 입력: `request`
- **GET `/calendar/export.ics`** — `export_release_calendar` (L72), 응답: `unspecified`; 입력: `request, start: date, end: date, tz: str`

### `backend/apps/media/api_routes/catalog.py`

[소스](../../backend/apps/media/api_routes/catalog.py)

- **GET `/search`** — `search` (L40), 응답: `SearchResponseOut`; 입력: `request, query: str, media_type: str | None=None, page: int=1`
- **DELETE `/search/cache`** — `clear_search_cache` (L84), 응답: `DeleteResponseOut`; 입력: `request`
- **GET `/characters/detail`** — `character_detail` (L99), 응답: `CharacterDetailOut`; 입력: `request, provider_key: str, media_id: str, media_type: str, character_name: str, entity_id: str='', role: str='', credit_id: str='', episode_count: int | None=None`
- **GET `/catalog/detail`** — `catalog_detail` (L135), 응답: `CatalogDetailOut`; 입력: `request, provider_key: str, provider_id: str, media_type: str, poster_url: str=''`
- **GET `/catalog/structure`** — `catalog_structure` (L153), 응답: `MediaStructureOut`; 입력: `request, provider_key: str, provider_id: str, media_type: str, group: str=''`

### `backend/apps/media/api_routes/discover.py`

[소스](../../backend/apps/media/api_routes/discover.py)

- **GET `/discover`** — `discover` (L16), 응답: `DiscoverResponseOut`; 입력: `request, media_type: str='movie', limit: int=20`

### `backend/apps/media/api_routes/library.py`

[소스](../../backend/apps/media/api_routes/library.py)

- **GET `/library`** — `library` (L45), 응답: `list[LibrarySummaryOut]`; 입력: `request`
- **GET `/library/structures`** — `library_structures` (L50), 응답: `LibraryStructuresOut`; 입력: `request, entry_ids: str`
- **GET `/library/by-slug/{media_type}/{slug}`** — `library_detail_by_slug` (L84), 응답: `LibraryItemOut`; 입력: `request, media_type: str, slug: str`
- **GET `/library/{entry_id}`** — `library_detail` (L108), 응답: `LibraryItemOut`; 입력: `request, entry_id: int`
- **GET `/library/{entry_id}/structure`** — `library_structure` (L122), 응답: `MediaStructureOut`; 입력: `request, entry_id: int, group: str=''`
- **POST `/library/{entry_id}/refresh`** — `refresh_library_item` (L173), 응답: `LibraryItemOut`; 입력: `request, entry_id: int`
- **POST `/library`** — `add_to_library` (L238), 응답: `LibraryItemOut`; 입력: `request, payload: AddLibraryItemIn`

### `backend/apps/media/api_routes/lists.py`

[소스](../../backend/apps/media/api_routes/lists.py)

- **GET `/lists`** — `media_lists` (L258), 응답: `list[MediaListSummaryOut]`; 입력: `request`
- **POST `/lists/preview`** — `preview_smart_list` (L263), 응답: `SmartListPreviewOut`; 입력: `request, payload: SmartListRulesIn`
- **GET `/lists/smart-options`** — `smart_list_filter_options` (L268), 응답: `SmartListOptionsOut`; 입력: `request`
- **GET `/lists/memberships`** — `media_list_memberships` (L273), 응답: `list[int]`; 입력: `request, media_id: int | None=None, provider_key: str='', provider_id: str='', media_type: str=''`
- **GET `/lists/{list_id}`** — `media_list_detail` (L295), 응답: `MediaListOut`; 입력: `request, list_id: int`
- **POST `/lists/{list_id}/share`** — `enable_list_sharing` (L301), 응답: `MediaListOut`; 입력: `request, list_id: int`
- **DELETE `/lists/{list_id}/share`** — `disable_list_sharing` (L314), 응답: `MediaListOut`; 입력: `request, list_id: int`
- **POST `/lists`** — `create_media_list` (L324), 응답: `MediaListOut`; 입력: `request, payload: MediaListWriteIn`
- **PUT `/lists/{list_id}`** — `update_media_list` (L339), 응답: `MediaListOut`; 입력: `request, list_id: int, payload: MediaListWriteIn`
- **PATCH `/lists/{list_id}/rules`** — `update_smart_list_rules` (L353), 응답: `MediaListOut`; 입력: `request, list_id: int, payload: SmartListRulesIn`
- **POST `/lists/{list_id}/kind`** — `convert_media_list` (L369), 응답: `MediaListOut`; 입력: `request, list_id: int, payload: MediaListKindIn`
- **PUT `/lists/{list_id}/items`** — `save_media_list_items` (L382), 응답: `MediaListOut`; 입력: `request, list_id: int, payload: MediaListItemsIn`
- **POST `/lists/{list_id}/items/{media_id}`** — `add_library_media_to_list` (L406), 응답: `MediaListOut`; 입력: `request, list_id: int, media_id: int`
- **POST `/lists/{list_id}/items`** — `add_catalog_media_to_list` (L426), 응답: `MediaListOut`; 입력: `request, list_id: int, payload: AddLibraryItemIn`
- **POST `/lists/{list_id}/cover`** — `upload_media_list_cover` (L436), 응답: `MediaListOut`; 입력: `request, list_id: int, file: File[UploadedFile]`
- **PATCH `/lists/{list_id}/cover/focus`** — `update_media_list_cover_focus` (L470), 응답: `MediaListOut`; 입력: `request, list_id: int, payload: ArtworkFocusIn`
- **DELETE `/lists/{list_id}/cover`** — `delete_media_list_cover` (L487), 응답: `MediaListOut`; 입력: `request, list_id: int`
- **DELETE `/lists/{list_id}`** — `delete_media_list` (L501), 응답: `DeleteResponseOut`; 입력: `request, list_id: int`

### `backend/apps/media/api_routes/release_schedules.py`

[소스](../../backend/apps/media/api_routes/release_schedules.py)

- **GET `/release-events`** — `release_events` (L59), 응답: `ReleaseEventFeedOut`; 입력: `request, start: date, end: date, tz: str | None=None`
- **POST `/release-schedules/refresh`** — `refresh_release_schedules` (L64), 응답: `ReleaseScheduleRefreshOut`; 입력: `request`

### `backend/apps/media/api_routes/stats.py`

[소스](../../backend/apps/media/api_routes/stats.py)

- **GET `/stats/activity`** — `stats_activity` (L12), 응답: `StatsActivityOut`; 입력: `request`

### `backend/apps/media/api_routes/timeline.py`

[소스](../../backend/apps/media/api_routes/timeline.py)

- **GET `/timeline`** — `timeline` (L9), 응답: `TimelineOut`; 입력: `request`

### `backend/apps/media/api_routes/tracking.py`

[소스](../../backend/apps/media/api_routes/tracking.py)

- **POST `/library/{entry_id}/trackings`** — `create_library_tracking` (L43), 응답: `LibraryItemOut`; 입력: `request, entry_id: int, payload: TrackingEntryCreateIn`
- **POST `/library/{entry_id}/seasons/{season_number}/trackings`** — `create_tv_season_tracking` (L50), 응답: `LibraryItemOut`; 입력: `request, entry_id: int, season_number: int, payload: TrackingEntryCreateIn`
- **GET `/library/{entry_id}/seasons/{season_number}/episode-watches`** — `episode_watches` (L60), 응답: `list[EpisodeWatchOut]`; 입력: `request, entry_id: int, season_number: int`
- **POST `/library/{entry_id}/seasons/{season_number}/episode-watches`** — `create_episode_watch` (L87), 응답: `EpisodeWatchOut`; 입력: `request, entry_id: int, season_number: int, payload: EpisodeWatchCreateIn`
- **PATCH `/episode-watches/{watch_id}`** — `update_episode_watch` (L135), 응답: `EpisodeWatchOut`; 입력: `request, watch_id: int, payload: EpisodeWatchPatchIn`
- **DELETE `/episode-watches/{watch_id}`** — `delete_episode_watch` (L147), 응답: `DeleteResponseOut`; 입력: `request, watch_id: int`
- **POST `/items/{media_id}/trackings`** — `create_media_tracking` (L157), 응답: `LibraryItemOut`; 입력: `request, media_id: int, payload: TrackingEntryCreateIn`
- **GET `/items/{media_id}/trackings`** — `media_trackings` (L167), 응답: `list[LibraryItemOut]`; 입력: `request, media_id: int`
- **GET `/library/{entry_id}/events`** — `library_events` (L179), 응답: `list[TrackingEventOut]`; 입력: `request, entry_id: int, limit: int=100`
- **GET `/items/{media_id}/events`** — `media_events` (L188), 응답: `list[TrackingEventOut]`; 입력: `request, media_id: int, limit: int=100`
- **DELETE `/events/{event_id}`** — `delete_tracking_event` (L200), 응답: `DeleteResponseOut`; 입력: `request, event_id: int`
- **POST `/library/{entry_id}/progress`** — `adjust_library_progress` (L211), 응답: `LibraryItemOut`; 입력: `request, entry_id: int, payload: ProgressAdjustmentIn`
- **PATCH `/library/{entry_id}`** — `update_library_item` (L217), 응답: `LibraryItemOut`; 입력: `request, entry_id: int, payload: TrackingEntryPatchIn`
- **DELETE `/library/{entry_id}`** — `delete_library_item` (L223), 응답: `LibraryDeleteOut`; 입력: `request, entry_id: int`

### `backend/apps/notifications/api.py`

[소스](../../backend/apps/notifications/api.py)

- **POST `/channels/{channel_id}/enabled`** — `set_notification_enabled` (L245), 응답: `NotificationEnabledOut`; 입력: `request, channel_id: int, payload: NotificationEnabledIn`
- **GET `/channels`** — `list_notification_channels` (L298), 응답: `list[NotificationChannelOut]`; 입력: `request`
- **POST `/channels`** — `create_notification_channel` (L306), 응답: `NotificationChannelOut`; 입력: `request, payload: NotificationChannelCreateIn`
- **PATCH `/channels/{channel_id}`** — `update_notification_channel` (L331), 응답: `NotificationChannelOut`; 입력: `request, channel_id: int, payload: NotificationChannelPatchIn`
- **DELETE `/channels/{channel_id}`** — `delete_notification_channel` (L388), 응답: `DeleteOut`; 입력: `request, channel_id: int`
- **POST `/channels/{channel_id}/test`** — `test_notification_channel` (L395), 응답: `NotificationChannelOut`; 입력: `request, channel_id: int`
- **GET `/rules`** — `list_notification_rules` (L418), 응답: `list[NotificationRuleOut]`; 입력: `request`
- **POST `/rules`** — `create_notification_rule` (L501), 응답: `NotificationRuleOut`; 입력: `request, payload: NotificationRuleCreateIn`
- **PATCH `/rules/{rule_id}`** — `update_notification_rule` (L518), 응답: `NotificationRuleOut`; 입력: `request, rule_id: int, payload: NotificationRulePatchIn`
- **DELETE `/rules/{rule_id}`** — `delete_notification_rule` (L527), 응답: `DeleteOut`; 입력: `request, rule_id: int`

### `backend/apps/providers/api.py`

[소스](../../backend/apps/providers/api.py)

- **GET ``** — `list_providers` (L95), 응답: `list[ProviderOut]`; 입력: `request`
- **GET `/search-sources`** — `search_source_options` (L101), 응답: `list[SearchCategorySourcesOut]`; 입력: `request`
- **PATCH `/{provider_key}`** — `update_provider` (L128), 응답: `ProviderOut`; 입력: `request, provider_key: str, payload: ProviderPatchIn`
- **POST `/{provider_key}/healthcheck`** — `healthcheck_provider` (L165), 응답: `ProviderOut`; 입력: `request, provider_key: str`

### `backend/plot/api.py`

[소스](../../backend/plot/api.py)

- **GET `/bootstrap`** — `bootstrap` (L26), 응답: `unspecified`; 입력: `request`
- **GET `/health`** — `health` (L35), 응답: `unspecified`; 입력: `request`

## 정규화 필드 대입 위치

[normalization.py](../../backend/apps/providers/normalization.py)의 직접 대입 37개 키와 [classification.py](../../backend/apps/providers/classification.py)의 `library_category`, `classification_basis`를 합쳐 총 39개 키다. 다음은 직접 대입의 위치와 식이며, 각 제공처에서 같은 의미인지는 의미 조사 본문을 따른다.

### `availability_status`

- L611: `normalized['media_status']`

### `average_score`

- L420: `first_float(metadata.get('average_score'))`
- L457: `first_float(raw.get('averageScore'), raw.get('meanScore'), normalized['average_score'])`
- L483: `first_float(raw.get('vote_average'), normalized['average_score'])`
- L531: `yes24_score if yes24_score is not None and yes24_score > 0 else normalized['average_score']`
- L576: `first_float(raw.get('total_rating'), raw.get('rating'), normalized['average_score'])`

### `backdrop_url`

- L414: `str(metadata.get('backdrop_url') or '')`
- L451: `str(raw.get('bannerImage') or normalized['backdrop_url'])`
- L478: `tmdb_image_url(raw.get('backdrop_path')) or normalized['backdrop_url']`
- L570: `igdb_image_url(artwork) or normalized['backdrop_url']`

### `chapter_count`

- L433: `first_int(metadata.get('chapter_count'))`
- L465: `first_int(raw.get('chapters'), normalized['chapter_count'])`

### `characters`

- L424: `[]`
- L461: `_anilist_characters(raw)`
- L485: `_tmdb_characters(raw, media_type)`

### `creators`

- L427: `string_list(metadata.get('creators'))`
- L488: `creators or normalized['creators']`
- L505: `string_list(raw.get('author_name')) or normalized['creators']`
- L516: `_split_people(raw.get('authors')) or normalized['creators']`
- L529: `yes24_creators(raw.get('author') or normalized['creators'])`
- L539: `_split_people(clean_text(raw.get('author'))) or normalized['creators']`
- L547: `national_library_creators(raw.get('AUTHOR') or raw.get('author') or normalized['creators'])`

### `description`

- L413: `clean_text(metadata.get('description'))`
- L450: `clean_text(raw.get('description')) or normalized['description']`
- L477: `clean_text(raw.get('overview')) or normalized['description']`
- L502: `clean_text(description) or normalized['description']`
- L514: `clean_text(raw.get('contents')) or normalized['description']`
- L525: `clean_text(content_detail.get('bookSummary') or content_detail.get('bookIntroduction')) or normalized['description']`
- L538: `clean_text(raw.get('description')) or normalized['description']`
- L569: `clean_text(raw.get('summary') or raw.get('storyline')) or normalized['description']`
- L586: `clean_text(raw.get('description') or raw.get('overview') or raw.get('summary')) or normalized['description']`

### `duration_minutes`

- L421: `first_int(metadata.get('duration_minutes'))`
- L458: `first_int(raw.get('duration'), normalized['duration_minutes'])`
- L484: `first_int(raw.get('runtime'), runtime_values[0] if runtime_values else None, normalized['duration_minutes'])`

### `edition_id`

- L595: `edition.get('key') or ''`

### `edition_statement`

- L596: `str(edition.get('edition_name') or edition.get('physical_format') or '')`
- L600: `str(raw.get('EDITION_STMT') or raw.get('FORM_DETAIL') or '')`
- L607: `str(raw.get('itemFormat') or '')`

### `edition_title`

- L609: `str(raw.get('version_title') or '')`

### `end_date`

- L426: `str(metadata.get('end_date') or '')`
- L463: `fuzzy_date(raw.get('endDate')) or normalized['end_date']`
- L487: `fuzzy_date(raw.get('last_air_date')) or normalized['end_date']`

### `episode_count`

- L432: `first_int(metadata.get('episode_count'))`
- L464: `first_int(raw.get('episodes'), normalized['episode_count'])`
- L489: `first_int(raw.get('number_of_episodes'), normalized['episode_count'])`

### `genres`

- L415: `string_list(metadata.get('genres'))`
- L452: `_anilist_genres(raw.get('genres') or normalized['genres'])`
- L479: `string_list(raw.get('genres')) or normalized['genres']`
- L503: `string_list(work.get('subjects'), limit=12) or string_list(raw.get('subject'), limit=12) or normalized['genres']`
- L571: `string_list(raw.get('genres')) or normalized['genres']`
- L587: `string_list(raw.get('genres')) or normalized['genres']`

### `isbn`

- L431: `str(metadata.get('isbn') or '')`
- L508: `str(isbn_values[0] if isinstance(isbn_values, list) and isbn_values else isbn_values or normalized['isbn'])`
- L518: `str(raw.get('isbn') or normalized['isbn'])`
- L532: `str(raw.get('isbn13') or raw.get('isbn10') or normalized['isbn'])`
- L541: `str(raw.get('isbn') or normalized['isbn'])`
- L549: `str(raw.get('EA_ISBN') or normalized['isbn'])`
- L592: `next(iter(normalized['isbn_identifiers']), normalized['isbn'])`

### `isbn_identifiers`

- L591: `isbn_identifiers(raw.get('isbn'))`

### `language`

- L430: `language_code(metadata.get('language'), PROVIDER_LANGUAGES.get(provider_key))`
- L490: `language_code(raw.get('original_language'), TMDB_LANGUAGES) or normalized['language']`
- L507: `language_code(_open_library_language(edition), OPEN_LIBRARY_LANGUAGES) or normalized['language']`

### `media_format`

- L416: `str(metadata.get('media_format') or metadata.get('format') or '')`
- L453: `str(raw.get('format') or normalized['media_format'])`
- L480: `'MOVIE' if media_type == 'movie' else 'TV'`
- L504: `str(edition.get('physical_format') or normalized['media_format'])`
- L527: `str(raw.get('itemFormat') or normalized['media_format'])`
- L546: `str(raw.get('FORM') or normalized['media_format'])`
- L572: `str((raw.get('game_type') or {}).get('type') if isinstance(raw.get('game_type'), dict) else raw.get('game_type') or normalized['media_format'])`

### `media_status`

- L417: `str(metadata.get('media_status') or metadata.get('status') or '')`
- L454: `str(raw.get('status') or normalized['media_status'])`
- L481: `str(raw.get('status') or normalized['media_status'])`
- L515: `str(raw.get('status') or normalized['media_status'])`
- L528: `str(raw.get('itemStatus') or normalized['media_status'])`
- L573: `str((raw.get('game_status') or {}).get('status') if isinstance(raw.get('game_status'), dict) else raw.get('game_status') or normalized['media_status'])`

### `page_count`

- L435: `first_int(metadata.get('page_count'))`
- L510: `first_int(edition.get('number_of_pages'), raw.get('number_of_pages_median'), raw.get('number_of_pages'), normalized['page_count'])`
- L534: `page_count(raw.get('pages')) or normalized['page_count']`
- L551: `page_count(raw.get('PAGE')) or normalized['page_count']`

### `platforms`

- L429: `string_list(metadata.get('platforms'))`
- L578: `string_list(raw.get('platforms')) or normalized['platforms']`

### `progress_unit`

- L440: `PROGRESS_UNITS.get(media_type, 'item')`

### `publication_format`

- L599: `str(raw.get('FORM') or '')`
- L606: `'전자책' if kind == 'eBook' or str(raw.get('goodsSortNm') or '').startswith('eBook-') else '종이책' if kind in {'도서', '만화'} else ''`

### `publishers`

- L428: `string_list(metadata.get('publishers'))`
- L506: `publishers`
- L517: `string_list(raw.get('publisher')) or normalized['publishers']`
- L530: `string_list(raw.get('publisher')) or normalized['publishers']`
- L540: `string_list(clean_text(raw.get('publisher'))) or normalized['publishers']`
- L548: `string_list(str(raw.get('PUBLISHER') or '')) or normalized['publishers']`
- L575: `publishers or normalized['publishers']`

### `release_date`

- L425: `str(metadata.get('release_date') or '')`
- L462: `fuzzy_date(raw.get('startDate')) or normalized['release_date']`
- L486: `fuzzy_date(raw.get('release_date') or raw.get('first_air_date')) or normalized['release_date']`
- L509: `fuzzy_date(edition.get('publish_date') or work.get('first_publish_date') or raw.get('first_publish_year')) or normalized['release_date']`
- L519: `api_date(raw.get('datetime')) or normalized['release_date']`
- L533: `api_date(raw.get('publishDate')) or normalized['release_date']`
- L542: `api_date(raw.get('pubdate')) or normalized['release_date']`
- L550: `api_date(raw.get('REAL_PUBLISH_DATE') or raw.get('PUBLISH_PREDATE')) or normalized['release_date']`
- L577: `fuzzy_date(raw.get('release_date_text')) or normalized['release_date']`

### `score_scale`

- L443: `100 if provider_key in {'anilist', 'igdb'} else 10`

### `season`

- L422: `str(metadata.get('season') or '')`
- L459: `str(raw.get('season') or normalized['season'])`

### `season_year`

- L423: `first_int(metadata.get('season_year'))`
- L460: `first_int(raw.get('seasonYear'), normalized['season_year'])`

### `series_title`

- L602: `str(raw.get('SERIES_TITLE') or '')`

### `source`

- L418: `str(metadata.get('source') or '')`
- L455: `str(raw.get('source') or normalized['source'])`

### `studios`

- L419: `string_list(metadata.get('studios'))`
- L456: `string_list(studios.get('nodes')) or normalized['studios']`
- L482: `string_list(production_companies) or normalized['studios']`
- L574: `developers or normalized['studios']`

### `time_to_beat_completely_hours`

- L438: `first_float(metadata.get('time_to_beat_completely_hours'))`
- L581: `seconds_to_hours(time_to_beat.get('completely')) or normalized['time_to_beat_completely_hours']`

### `time_to_beat_count`

- L439: `first_int(metadata.get('time_to_beat_count'))`
- L582: `first_int(time_to_beat.get('count'), normalized['time_to_beat_count'])`

### `time_to_beat_hastily_hours`

- L436: `first_float(metadata.get('time_to_beat_hastily_hours'))`
- L579: `seconds_to_hours(time_to_beat.get('hastily')) or normalized['time_to_beat_hastily_hours']`

### `time_to_beat_normally_hours`

- L437: `first_float(metadata.get('time_to_beat_normally_hours'))`
- L580: `seconds_to_hours(time_to_beat.get('normally')) or normalized['time_to_beat_normally_hours']`

### `volume_count`

- L434: `first_int(metadata.get('volume_count'))`
- L466: `first_int(raw.get('volumes'), normalized['volume_count'])`

### `volume_label`

- L601: `str(raw.get('VOL') or '')`
