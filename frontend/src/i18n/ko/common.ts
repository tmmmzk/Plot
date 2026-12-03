export const common = {
  artwork: {
    poster: "포스터",
    backdrop: "배경",
    homeBackground: "홈 배경",
    listCover: "리스트 표지",
    invalidType: "PNG, JPEG, WebP 이미지만 사용할 수 있습니다",
    tooLarge: "15MB 이하 이미지를 선택해 주세요",
    emptyFile: "빈 이미지 파일은 사용할 수 없습니다"
  },
  format: {
    hours: "{value}시간",
    unknownStart: "시작일 미상",
    unknownEnd: "종료일 미상",
    noDates: "날짜 없음",
    pageQuantity: "{value}쪽",
    estimatedPageQuantity: "약 {value}쪽",
    chapterQuantity: "{value}화",
    estimatedChapterQuantity: "약 {value}화",
    volumeQuantity: "{value}권",
    estimatedVolumeQuantity: "약 {value}권",
    // Joins short words that belong together, such as a person's roles or the names of changed fields.
    wordSeparator: "·",
    // Number ranges run on; dates, which have spaces of their own, are spaced from the sign.
    numberRange: "{min}~{max}",
    dateRange: "{start} ~ {end}",
    dateFrom: "{start} ~",
    dateUntil: "~ {end}"
  },
  librarySelectors: {
    playthrough: {
      watch: "{playthrough}회차",
      read: "{playthrough}회차",
      play: "{playthrough}회차"
    },
    score: "{value}점",
    readingRecords: "독서 기록",
    playRecords: "플레이 기록",
    watchRecords: "시청 기록"
  },
  nextRelease: {
    today: "오늘",
    daysUntil: "{daysUntil}일 후"
  },
  passkeys: {
    unsupported: "이 브라우저에서는 패스키를 사용할 수 없습니다",
    registrationFailed: "패스키 등록이 취소되었거나 응답이 올바르지 않습니다",
    loginTimedOut: "패스키 로그인이 취소되었거나 시간이 초과되었습니다",
    loginFailed: "패스키 로그인이 취소되었거나 응답이 올바르지 않습니다"
  },
  artworkCropStage: {
    cropAndSave: "자르고 저장",
    saving: "저장 중",
    cannotProcessImage: "이미지를 처리할 수 없습니다",
    imageProcessingFailed: "이미지를 처리하지 못했습니다",
    loadingImage: "이미지를 불러오는 중입니다",
    // Screen-reader instruction for the crop control.
    cropArea: "{label} 저장 영역. 이미지를 드래그하거나 방향키로 위치를 조정할 수 있습니다.",
    imageReadFailed: "이미지를 읽지 못했습니다",
    zoomIn: "확대",
    zoomOut: "축소",
    resetAdjustments: "조정 초기화",
    cancel: "취소",
    // Label of the zoom slider.
    zoomLabel: "확대"
  },
  artworkFocusStage: {
    save: "저장",
    // Screen-reader instruction for the focus control.
    focusPosition: "중심으로 보일 위치를 선택해 주세요. 현재 가로 {x}%, 세로 {y}%.",
    loadingImage: "이미지를 불러오는 중입니다",
    imageReadFailed: "이미지를 읽지 못했습니다",
    listCover: "리스트 표지",
    listCoverPreview: "리스트 표지 미리보기",
    desktopPreview: "PC 배경 미리보기",
    mobile: "모바일",
    mobilePreview: "모바일 배경 미리보기",
    center: "가운데로",
    cancel: "취소",
    saving: "저장 중"
  },
  artworkOption: {
    reset: "기본으로 복원",
    customImage: "사용자 이미지",
    defaultImage: "기본 이미지",
    preview: "{title} 미리보기",
    noImage: "이미지 없음",
    replace: "교체",
    upload: "업로드",
    adjustPosition: "위치 조정",
    resetting: "복원 중"
  },
  destructiveActionConfirm: {
    cancel: "취소",
    loading: "{confirmLabel} 중"
  },
  dialogConfirm: {
    cancel: "취소"
  },
  dialogFrame: {
    back: "뒤로가기",
    discardDescription: "변경 내용은 저장되지 않습니다.",
    continueEditing: "계속 편집",
    close: "닫기",
    discardTitle: "저장하지 않고 닫을까요?"
  },
  toast: {
    notifications: "알림",
    closeNotification: "알림 닫기"
  },
  posterCards: {
    workList: "작품 목록",
    openDetail: "{title} 상세 보기",
    nextEpisode: "{season}에피소드 {episodes}{schedule}",
    nextEpisodes: "{season}에피소드 {episodes}{schedule}",
    accessibleTitle: "{title}{description}{nextRelease}",
    quickProgress: "{controlName} 진행량 빠른 변경",
    decreaseProgress: "{controlName} 진행량 1 감소",
    increaseProgress: "{controlName} 진행량 1 증가",
    changeFailed: "변경 실패",
    nextSchedule: ", 다음 일정 {nextReleaseText}"
  },
  posterSkeleton: {
    loading: "작품 목록을 불러오는 중입니다"
  },
  dragScrollRail: {
    navigation: "{label} 이동",
    previous: "{label} 이전",
    next: "{label} 다음"
  },
  searchResultCard: {
    openDetail: "{title} 상세 보기"
  },
  searchSkeleton: {
    loading: "검색 결과를 불러오는 중입니다"
  },
  copyButton: {
    copied: "{label} 복사됨",
    copy: "{label} 복사"
  },
  copyableLinkField: {
    copyFailed: "자동으로 복사하지 못했습니다. 위 링크를 선택해 복사해 주세요."
  },
  iconButton: {
    loading: "{label} 중"
  },
  loadingSpinner: {
    refreshing: "최신 정보로 갱신 중"
  },
  pagination: {
    // Accessible name of the pagination landmark.
    navigation: "검색 페이지",
    previous: "이전",
    page: "{page}페이지",
    next: "다음"
  },
  passwordField: {
    hidePassword: "비밀번호 숨기기",
    showPassword: "비밀번호 보기",
    hide: "숨기기",
    show: "보기"
  },
  rangeInput: {
    minimumLabel: "{ariaLabel} 최소",
    minimum: "최소",
    maximumLabel: "{ariaLabel} 최대",
    maximum: "최대",
    separator: "~"
  },
  secretInput: {
    removedPlaceholder: "저장하면 기존 값이 삭제됩니다",
    undoRemove: "삭제 취소",
    removeStored: "저장된 값 삭제"
  },
  tokenSelect: {
    maxSelected: "최대 {maxValues}개까지 선택할 수 있습니다",
    remove: "{value} 삭제"
  },
  auth: {
    exportFailed: "데이터를 내보내지 못했습니다"
  },
  calendarSubscription: {
    downloadFailed: "캘린더 파일을 다운로드하지 못했습니다"
  },
  catalog: {
    unsupportedDetail: "상세 조회를 지원하지 않는 인물 또는 캐릭터입니다"
  },
  client: {
    csrfFailed: "보안 토큰을 준비하지 못했습니다",
    responseReadFailed: "서버 응답을 읽지 못했습니다",
    serverFailed: "서버에서 요청을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요.",
    hostRejected: "서버가 이 접속 주소를 허용하지 않았습니다. 서버의 호스트 설정을 확인해 주세요.",
    invalidRequest: "요청 내용을 확인해 주세요",
    invalidResponse: "서버 응답 형식이 올바르지 않습니다",
    timeout: "요청 시간이 초과되었습니다",
    connectionFailed: "서버에 연결할 수 없습니다. 잠시 후 다시 시도해 주세요."
  },
  // A problem Plot itself names in search and Discover results, after the provider's name.
  searchProblems: {
    late: "응답이 늦어 이번 검색 결과에서 제외되었습니다",
    searchUnreadable: "검색 응답을 읽지 못했습니다. 다시 시도해 주세요.",
    responseUnreadable: "응답을 읽지 못했습니다. 다시 시도해 주세요.",
    disabled: "제공자가 비활성화되어 있습니다"
  }
} as const;
