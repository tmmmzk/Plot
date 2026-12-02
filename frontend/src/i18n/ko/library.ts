export const library = {
  category: {
    recordCount: "작품 {count}개 · 기록 {records}개",
    emptyDescription: "{category} 둘러보기에서 작품을 찾아 라이브러리에 추가해 보세요.",
    emptyTitle: "{category} 라이브러리가 비어 있습니다",
    search: "{category} 제목 검색",
    searchPlaceholder: "제목 검색",
    noMatches: "일치하는 작품이 없습니다"
  },
  empty: {
    description: "둘러보기에서 작품을 찾아 라이브러리에 추가해 보세요.",
    title: "아직 추가한 작품이 없습니다"
  },
  view: {
    grouping: "목록 구성",
    byStatus: "상태별 보기",
    together: "한 번에 보기",
    playthroughs: "회차 표시",
    latest: "최근 기록만",
    all: "모든 회차",
    release: "출시일순",
    progress: "진행률순",
    options: "보기 옵션",
    title: "라이브러리 보기"
  },
  search: {
    subtitle: "{scope} 검색",
    noPageMatches: "이 페이지에는 일치하는 결과가 없습니다. 다음 페이지를 확인해 주세요.",
    emptyPage: "이 페이지에는 결과가 없습니다. 이전 페이지로 돌아갈 수 있습니다.",
    open: "열기"
  }
} as const;
