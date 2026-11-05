export const app = {
  loading: {
    plot: "Plot을 불러오는 중입니다",
    setup: "초기 설정을 불러오는 중입니다",
    screen: "화면을 불러오는 중입니다",
    list: "리스트를 불러오는 중입니다"
  },
  retry: "다시 시도",
  nav: {
    home: "홈",
    discover: "둘러보기",
    lists: "리스트",
    calendar: "캘린더",
    timeline: "타임라인",
    stats: "통계",
    tools: "도구",
    settings: "설정",
    // Labels of navigation landmarks, read by screen readers only.
    sidebar: "Plot 탐색",
    library: "라이브러리",
    libraryCategories: "라이브러리 분류",
    utility: "계정 및 설정",
    otherScreens: "기타 화면",
    menu: "탐색 메뉴",
    openMenu: "메뉴 열기",
    closeMenu: "메뉴 닫기"
  },
  account: {
    menu: "{username} 계정 메뉴",
    logout: "로그아웃",
    loggingOut: "로그아웃 중"
  },
  search: {
    label: "작품 검색",
    // Placeholder of the search box; scope is a category name or "all".
    placeholder: "{scope} 검색",
    mobilePlaceholder: "검색",
    all: "전체",
    scope: "미디어 종류",
    scopeGroup: "검색 분야",
    open: "작품 검색 열기",
    close: "검색 닫기"
  },
  // Browser tab titles; " - Plot" follows each.
  titles: {
    search: "검색",
    searchResults: "{query} 검색 결과",
    collage: "콜라주",
    settings: "{tab} 설정",
    replay: "{year} Replay",
    // A work whose address carries no title yet.
    untitledWork: "상세 정보"
  },
  notFound: {
    workTitle: "작품을 찾을 수 없습니다",
    pageTitle: "페이지를 찾을 수 없습니다",
    workBody: "삭제되었거나 라이브러리에 없는 작품입니다.",
    pageBody: "주소가 잘못되었거나 페이지가 이동되었을 수 있습니다.",
    back: "이전 페이지",
    home: "홈으로 가기",
    openWork: "{title} 상세 보기"
  }
} as const;
