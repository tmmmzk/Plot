export const tools = {
  background: {
    color: "색",
    black: "검정",
    charcoal: "먹색",
    navy: "남색",
    burgundy: "버건디",
    forest: "숲",
    sand: "모래",
    ivory: "아이보리",
    white: "흰색"
  },
  board: {
    move: "{title} 옮기기"
  },
  export: {
    failed: "이미지를 만들지 못했습니다",
    loading: "이미지를 만드는 중입니다",
    preview: "만든 콜라주 이미지"
  },
  collage: {
    export: "이미지 만들기",
    noSpaceHint: "빈 칸이 없습니다. 판 크기를 늘리거나 기존 작품을 제거해 주세요.",
    noSpace: "빈 칸이 없습니다",
    nothingNew: "새로 넣을 작품이 없습니다",
    fillFailed: "작품을 채우지 못했습니다",
    partiallyFilled: "{total}개 중 {added}개를 채웠습니다",
    filled: "{added}개를 채웠습니다",
    sidePanel: "표시할 목록",
    works: "작품",
    settingsTitle: "콜라주 설정",
    board: "판",
    columns: "가로",
    rows: "세로",
    gap: "간격",
    padding: "여백",
    clear: "판 비우기",
    belowPoster: "포스터 아래",
    heading: "제목",
    titleAndRecord: "제목+기록",
    recordHint: "라이브러리에 있는 작품만 상태와 내 점수가 표시됩니다.",
    headingPlaceholder: "예: 올해의 애니",
    sort: "정렬",
    headingAlign: "제목 정렬",
    left: "왼쪽",
    center: "가운데",
    right: "오른쪽",
    // Clear-board action and its confirmation heading.
    empty: "비우기",
    emptyDescription: "판에 배치한 작품 {count}개를 모두 비웁니다."
  },
  cards: {
    description: "작품 포스터를 격자로 모아 이미지로 저장합니다."
  },
  shelf: {
    fill: "채우기",
    search: "작품 검색",
    group: "묶기",
    byStatus: "상태별",
    byType: "분류별",
    sort: "순서",
    highestScore: "평점 높은 순",
    recent: "최근 기록 순",
    noMatches: "일치하는 작품이 없습니다",
    emptyList: "리스트에 작품이 없습니다",
    emptyLibrary: "라이브러리에 작품이 없습니다",
    add: "{title} 담기"
  },
  image: {
    failed: "이미지를 만들 수 없습니다"
  }
} as const;
