/** Refusals the server names by code (`ApiError` in the backend), keyed by the code as sent; `{name}` places take its params.
 * A test keeps these the same as the codes the backend raises. */
export const apiErrors = {
  contract_mismatch: "새 버전이 배포되었습니다. 페이지를 새로고침한 뒤 다시 시도해 주세요.",
  csrf_failed: "보안 인증에 실패했습니다. 페이지를 새로고침한 뒤 다시 시도해 주세요",
  // A value the screens never send, so there is nothing more specific to tell.
  invalid_request: "요청 내용을 확인해 주세요",

  // Sign-up and sign-in.
  registration_closed: "현재는 새 계정을 만들 수 없습니다",
  login_failed: "이메일 또는 비밀번호가 올바르지 않습니다",
  login_identifier_too_long: "로그인 식별자는 {max_length}자 이하로 입력해 주세요",
  too_many_login_attempts: "로그인 시도가 너무 많습니다. 잠시 후 다시 시도해 주세요",
  login_challenge_expired: "로그인 인증 시간이 만료되었습니다. 다시 로그인해 주세요",
  login_challenge_invalid: "로그인 정보를 확인할 수 없습니다",
  two_factor_code_incorrect: "인증 코드 또는 복구 코드가 올바르지 않습니다",
  code_already_used: "이미 사용한 인증 코드입니다. 새 코드가 생성되면 다시 시도해 주세요.",

  // Account name, email and password, on sign-up and in account settings.
  username_required: "사용자 이름을 입력해 주세요",
  username_or_email_required: "사용자 이름 또는 이메일을 입력해 주세요",
  username_invalid: "사용자 이름에는 문자, 숫자, @/./+/-/_만 사용할 수 있습니다",
  username_too_long: "사용자 이름은 {max_length}자 이하로 입력해 주세요",
  username_taken: "이미 사용 중인 사용자 이름입니다",
  email_taken: "이미 등록된 이메일입니다",
  username_or_email_taken: "이미 사용 중인 사용자 이름 또는 이메일입니다",
  email_change_reauth_required: "이메일을 변경하려면 보안 인증이 필요합니다",
  current_password_incorrect: "현재 비밀번호가 올바르지 않습니다",
  password_too_short: "비밀번호는 {min_length}자 이상으로 입력해 주세요",
  password_too_long: "비밀번호는 {max_length}자 이하로 입력해 주세요",
  password_too_similar: "비밀번호가 사용자 이름이나 이메일과 너무 비슷합니다",
  password_too_common: "너무 흔히 사용되는 비밀번호입니다",
  password_entirely_numeric: "비밀번호가 전부 숫자로 되어 있습니다",
  // A reason from a password check other than the ones above.
  password_rejected: "사용할 수 없는 비밀번호입니다",

  // Confirming it is you before a security change.
  reauth_required: "보안 인증이 필요합니다",
  current_password_required: "현재 비밀번호를 입력해 주세요",
  password_and_code_required: "현재 비밀번호와 2단계 인증 코드를 모두 입력해 주세요",
  credentials_invalid: "인증 정보가 올바르지 않습니다",
  too_many_attempts: "확인 시도가 너무 많습니다. 잠시 후 다시 시도해 주세요",
  no_passkey_for_reauth: "보안 인증에 사용할 패스키가 없습니다",

  // Two-step verification setup.
  two_factor_already_enabled: "2단계 인증이 이미 설정되어 있습니다",
  two_factor_setup_expired: "2단계 인증 설정 시간이 만료되었습니다. 다시 시작해 주세요",
  two_factor_code_invalid: "인증 코드가 올바르지 않습니다",

  // Managing users, for admins.
  admin_required: "관리자 권한이 필요합니다",
  admin_password_incorrect: "현재 관리자 비밀번호가 올바르지 않습니다",
  user_not_found: "사용자를 찾을 수 없습니다",
  user_update_empty: "변경할 사용자 설정을 입력해 주세요",
  cannot_change_own_account: "현재 계정은 이 화면에서 변경할 수 없습니다",
  owner_account_protected: "소유자 계정은 다른 계정에서 변경할 수 없습니다",
  admin_change_owner_only: "관리자 계정은 소유자만 변경할 수 있습니다",
  admin_grant_owner_only: "관리자 지정은 소유자만 할 수 있습니다",
  role_change_owner_only: "역할 변경은 소유자만 할 수 있습니다",
  role_invalid: "선택할 수 없는 역할입니다",

  // Sign-in screen posters, for admins.
  tmdb_provider_disabled: "TMDB 제공자를 먼저 활성화해 주세요",
  tmdb_credentials_missing: "TMDB API 키 또는 액세스 토큰을 먼저 설정해 주세요",
  too_many_poster_searches: "포스터 검색 요청이 너무 많습니다. 잠시 후 다시 시도해 주세요",
  search_query_length: "검색어는 1자 이상 {max_length}자 이하로 입력해 주세요",
  auth_poster_search_media_type_invalid: "영화 또는 TV만 검색할 수 있습니다",
  tmdb_timeout: "TMDB 응답 시간이 초과되었습니다. 잠시 후 다시 시도해 주세요",
  tmdb_search_failed: "TMDB 검색 서버에 연결하지 못했습니다",
  tmdb_ranking_failed: "TMDB 인기 순위를 불러오지 못했습니다",
  too_many_auth_posters: "로그인 포스터는 최대 {max_count}장까지 선택할 수 있습니다",
  auth_poster_media_type_invalid: "영화와 TV 포스터만 선택할 수 있습니다",
  auth_poster_work_invalid: "중복되거나 올바르지 않은 TMDB 작품입니다",
  auth_poster_title_invalid: "포스터 제목이 올바르지 않습니다",
  auth_poster_year_invalid: "포스터 연도가 올바르지 않습니다",
  auth_poster_path_invalid: "TMDB 포스터 경로가 올바르지 않습니다",
  auth_poster_save_failed: "TMDB 포스터를 서버에 저장하지 못했습니다. 잠시 후 다시 시도해 주세요",

  // Passkeys.
  unknown_passkey: "등록된 패스키를 찾을 수 없습니다",
  // A passkey of a deactivated account, worded like an unknown one.
  passkey_account_inactive: "등록된 패스키를 찾을 수 없습니다",
  passkey_domain_misconfigured: "패스키 도메인 설정이 올바르지 않습니다",
  passkey_response_invalid: "패스키 응답이 올바르지 않습니다",
  passkey_id_invalid: "패스키 식별자가 올바르지 않습니다",
  passkey_challenge_expired: "패스키 인증 시간이 만료되었습니다. 다시 시도해 주세요",
  passkey_challenge_invalid: "패스키 인증 정보가 올바르지 않습니다",
  passkey_not_allowed: "이 작업에 사용할 수 없는 패스키입니다",
  passkey_verification_failed: "패스키를 확인하지 못했습니다",
  passkey_registration_expired: "패스키 등록 시간이 만료되었습니다. 다시 시도해 주세요",
  passkey_name_too_long: "패스키 이름은 {max_length}자 이하로 입력해 주세요",
  passkey_registration_failed: "패스키 등록을 확인하지 못했습니다",
  passkey_already_registered: "이미 등록된 패스키입니다",
  passkey_not_found: "패스키를 찾을 수 없습니다",
  passkey_login_expired: "패스키 로그인 시간이 만료되었습니다. 다시 시도해 주세요",

  // Backup files: the file itself, and anything wrong inside it.
  backup_file_too_large: "백업 파일은 {max_mb}MB 이하여야 합니다",
  backup_file_unreadable: "백업 파일을 읽지 못했습니다",
  backup_file_not_json: "올바른 JSON 백업 파일이 아닙니다",
  backup_file_unsupported: "지원하지 않는 백업 파일입니다",
  backup_file_invalid: "백업 파일의 내용이 올바르지 않습니다",

  // Searching and loading from providers.
  search_rate_limited: "검색 요청이 많습니다. {seconds}초 후 다시 시도해 주세요.",
  provider_item_unavailable: "제공처에서 이 작품을 찾을 수 없습니다",
  work_detail_load_failed: "작품 상세 정보를 불러오지 못했습니다",
  work_structure_load_failed: "작품 구성 정보를 불러오지 못했습니다",
  credits_load_failed: "출연 목록을 불러오지 못했습니다",
  credits_page_unavailable: "출연 목록을 이어서 불러올 수 없습니다",
  cast_load_failed: "출연진을 불러오지 못했습니다",
  character_not_found: "캐릭터 상세 정보를 찾지 못했습니다",
  character_load_failed: "캐릭터 상세 정보를 불러오지 못했습니다",
  rating_load_failed: "평점을 불러오지 못했습니다",
  rating_not_found: "이 평점 사이트에 작품의 평점이 없습니다",
  anilist_outage: "서비스 안정성 문제로 API가 일시 중단되었습니다. 복구 후 다시 시도해 주세요.",
  series_info_load_failed: "작품의 시리즈 정보를 불러오지 못했습니다",
  season_info_load_failed: "시즌 정보를 불러오지 못했습니다",
  season_not_found: "시즌을 찾지 못했습니다",

  // Library, records and refreshing a work.
  already_in_library: "이미 라이브러리에 있는 작품입니다",
  work_changed_add_again: "작품 정보가 변경되었습니다. 다시 추가해 주세요",
  work_changed_refresh: "작품 정보가 이미 변경되었습니다. 다시 새로고침해 주세요",
  work_refresh_unsupported: "이 작품은 제공처에서 정보를 새로 받아올 수 없습니다",
  work_refresh_provider_off: "제공처가 꺼져 있어 작품 정보를 새로 받아올 수 없습니다",
  work_refresh_not_found: "제공처에서 작품 정보를 찾지 못했습니다",
  work_refresh_failed: "작품 정보를 새로 받아오지 못했습니다",
  work_structure_refresh_failed: "작품 구조 정보를 새로 받아오지 못했습니다",
  tv_season_required: "TV 시청 기록은 시즌을 선택해서 추가해 주세요",
  total_too_large: "전체 분량은 {max_value} 이하로 입력해 주세요",
  notes_too_long: "메모는 {max_length}자 이하로 입력해 주세요",
  dates_out_of_order: "시작 날짜는 종료 날짜보다 늦을 수 없습니다",
  date_in_future: "아직 오지 않은 날짜는 기록할 수 없습니다",
  time_in_future: "아직 오지 않은 시각은 기록할 수 없습니다",

  // Calendar and release schedules.
  calendar_subscription_missing: "구독 주소가 없습니다",
  release_refresh_failed: "공개 일정을 불러오지 못했습니다",

  // Uploaded images, and clearing caches.
  image_too_large: "이미지는 {max_mb}MB 이하여야 합니다",
  image_unreadable: "이미지를 읽지 못했습니다",
  image_empty: "빈 이미지 파일은 사용할 수 없습니다",
  image_type_unsupported: "PNG, JPEG, WebP 이미지만 사용할 수 있습니다",
  image_dimensions_too_large: "이미지 크기가 너무 큽니다",
  image_unprocessable: "이미지를 처리하지 못했습니다",
  search_cache_clear_limited: "검색 캐시는 60초에 한 번만 삭제할 수 있습니다",
  search_cache_clear_failed: "검색 캐시를 삭제하지 못했습니다",
  image_cache_clear_failed: "이미지 캐시를 삭제하지 못했습니다",

  // Lists.
  list_title_required: "리스트 제목을 입력해 주세요",
  list_items_full: "리스트에는 작품을 최대 {max_count}개까지 넣을 수 있습니다",
  list_items_changed: "리스트에 없는 작품이 포함되어 있습니다",
  library_work_not_found: "라이브러리에서 작품을 찾지 못했습니다"
} as const;
