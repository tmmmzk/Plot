export const timeline = {
  heatmap: {
    title: "활동 기록",
    activeDays: "{days}일 활동",
    loading: "활동 기록을 불러오는 중입니다",
    graphLabel: "최근 1년 동안 활동 {count}건을 표시한 그래프"
  },
  summary: {
    label: "활동 요약",
    streak: "연속 기록",
    weekday: "활동적인 요일",
    recentActivity: "최근 1년 활동"
  },
  units: {
    activity: "건"
  },
  graph: {
    dayActivity: "{date} · 활동 {count}건",
    dayEmpty: "{date} · 활동 없음",
    less: "적음",
    more: "많음"
  },
  screen: {
    title: "타임라인",
    loading: "활동 내역을 불러오는 중입니다",
    empty: "아직 날짜가 기록된 활동이 없습니다",
    monthLabel: "{label} 활동"
  },
  action: {
    openDetail: "{title}, {action}, 상세 보기",
    completedWork: "작품을 완료했어요",
    completedSeason: "{name:을} 완료했어요",
    episodes: "{season}에피소드를 봤어요",
    episodeNumber: "{season}{numbers}화를 봤어요",
    episodeNumbers: "{season}{numbers}화를 봤어요",
    episodeRange: "{season}{first}화부터 {last}화까지 봤어요"
  },
  monthSummary: {
    activities: "활동 {count}건",
    works: "작품 {count}개",
    episodes: "에피소드 {count}편"
  }
} as const;
