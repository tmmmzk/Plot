export const calendar = {
  event: {
    release: "공개",
    special: "스페셜 {episodes}",
    episode: "{season}에피소드 {episodes}",
    episodes: "{season}에피소드 {episodes}"
  },
  // A release's own name: TMDB's kind of release, or else the work's kind; with the country it is dated for,
  // or the platforms a game comes out on.
  release: {
    types: {
      premiere: "프리미어",
      limited: "제한 상영",
      theatrical: "극장 개봉",
      digital: "디지털 공개",
      physical: "패키지 출시",
      tv: "TV 공개"
    },
    byMediaType: {
      movie: "개봉",
      tv: "공개",
      anime: "방영 시작",
      manga: "출간",
      game: "출시",
      book: "출간"
    },
    countries: {
      KR: "한국",
      US: "미국",
      JP: "일본"
    },
    withCountry: "{country} {release}",
    withPlatforms: "{release} · {platforms}",
    withMorePlatforms: "{release} · {platforms} 외"
  },
  screen: {
    refreshed: "작품 {count}개의 일정을 새로고침했습니다",
    nothingToRefresh: "새로고침할 일정이 없습니다",
    refreshFailed: "일정을 새로고침하지 못했습니다",
    emptyLibrary: "캘린더에 표시할 작품 일정이 없습니다",
    emptyMonth: "이 달에 등록된 일정이 없습니다",
    syncing: "일정 동기화 중",
    refresh: "일정 새로고침",
    syncingShort: "동기화 중",
    title: "캘린더",
    previousMonth: "이전 달",
    nextMonth: "다음 달",
    view: "캘린더 보기 방식",
    monthly: "월간",
    list: "목록",
    loading: "작품 일정을 불러오는 중입니다",
    showDay: "{date} 일정 {count}개 보기",
    schedule: "일정",
    eventCount: "일정 {count}개",
    dayTitle: "{date} 일정",
    emptyDescription: "라이브러리에서 추적 중인 작품의 방영·개봉·출시 일정이 여기에 표시됩니다."
  },
  subscription: {
    title: "외부 캘린더 연결",
    rotated: "구독 주소를 재발급했습니다",
    downloaded: "일정 파일을 다운로드했습니다",
    rotate: "주소 재발급",
    remove: "주소 삭제",
    rotateDescription: "기존 주소는 즉시 만료되며, 새 주소를 캘린더 앱에 다시 등록해야 합니다.",
    removeDescription: "주소를 삭제하면 캘린더 앱에서 일정을 더 이상 갱신할 수 없습니다. 이미 가져온 일정은 앱에 남을 수 있습니다.",
    loading: "구독 주소를 불러오는 중입니다",
    copyFailed: "주소를 복사하지 못했습니다. 입력란에서 직접 복사해 주세요.",
    url: "구독 주소",
    copied: "구독 주소를 복사했습니다",
    downloadLabel: "{month} .ics 다운로드",
    download: "다운로드",
    create: "구독 주소 만들기",
    helpBeforeGoogle: "주소를 복사해 ",
    helpBeforeApple: "의 ‘URL로 추가’, ",
    helpBeforeOutlook: "의 ‘캘린더 구독’, 또는 ",
    helpAfterOutlook: "의 ‘웹에서 구독’에 붙여 넣어 주세요."
  }
} as const;
