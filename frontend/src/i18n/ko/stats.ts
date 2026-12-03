export const stats = {
  recordingHours: {
    peakLabel: "가장 많이 기록한 시간 {peak}시, {days}일",
    hour: "{hour}시",
    lead: "주로 {hour}대에 기록했어요"
  },
  replay: {
    loadFailed: "{year}년 Replay를 불러오지 못했습니다",
    // Accessible label of the year selector.
    year: "연도",
    yearOption: "{year}년",
    loading: "Replay를 불러오는 중입니다"
  },
  summary: {
    estimatedTime: "추정 활동 시간",
    label: "통계 요약",
    completed: "완료한 작품"
  },
  hero: {
    // Accessible name of the yearly summary.
    summary: "{year} 요약",
    completed: "끝낸 작품",
    activeDays: "활동한 날",
    estimatedTime: "추정 시간",
    completedWithTime: "{count}편을 끝내고, {text}{unit}을 보냈어요",
    completedSentence: "{count}편을 끝냈어요",
    activeSentence: "{days}일 동안 기록했어요",
    emptyThisYear: "아직 남긴 기록이 없어요",
    empty: "남긴 기록이 없어요"
  },
  units: {
    work: "편",
    chapter: "화",
    yearsApart: "년 만"
  },
  topWorks: {
    title: "올해의 작품",
    activity: "활동 {count}건"
  },
  months: {
    title: "한 해의 흐름",
    busiest: "{month}에 가장 바빴어요",
    busiestDay: " · 가장 바빴던 날은 {date}({count}건)",
    activityDetail: "활동 {count}건{busiestDay}",
    activityLabel: "{name} 활동 {count}건",
    counts: "활동 {activities}건, 작품 {works}개",
    episodes: "에피소드 {count}화",
    first: "첫 작품 · {date}",
    last: "마지막 작품 · {date}",
    binge: "몰아본 날 · {date}",
    bingeEpisodes: "하루에 {count}화"
  },
  records: {
    title: "올해의 기록들",
    moreTitles: " 외 {count}편",
    quickest: "가장 빨리 끝낸 작품",
    longest: "가장 오래 붙잡은 작품",
    wait: "보기까지 가장 오래 걸린 작품",
    improved: "다시 보니 더 좋아진 작품",
    reconsidered: "다시 생각해 본 작품",
    game: "가장 오래 한 게임",
    rewatched: "다시 본 작품",
    dropped: "보다가 그만둔 작품",
    mostTime: "올해 가장 오래 본 작품",
    reunion: "가장 오랜만에 다시 본 작품",
    firstYear: "{firstYear}년에 처음"
  },
  versus: {
    title: "나 vs 모두",
    perfect: "10점을 준 작품 {count}편",
    more: "외 {count}편",
    generous: "남들보다 평균 {gap}점 후하게 줬어요",
    harsh: "남들보다 평균 {gap}점 짜게 줬어요",
    same: "남들과 거의 같게 줬어요",
    me: "나",
    providerAverage: "제공자 평균",
    // Screen-reader description of the score comparison.
    scoreLabel: "나 {me}점, 모두 {all}점",
    scoreTitle: "나 {me}, 모두 {all}"
  },
  eras: {
    title: "시간 여행",
    averageAge: "평균 {age}년 전 작품을 봤어요",
    workTime: "작품의 시간",
    newWorks: "{year}년에 나온 신작 {fresh}편",
    noNewWorks: "{year}년 신작은 없었어요",
    splitLabel: "신작 {fresh}편, 구작 {old}편",
    newCount: "신작 {count}",
    oldCount: "구작 {count}",
    oldest: "가장 오래된 작품",
    releaseYear: "{year}년 작품",
    quickest: "가장 빨리 본 신작",
    quickestDays: "공개 {days}일 만에 봤어요",
    quickestToday: "공개 당일에 봤어요",
    animeSeasons: "{year}년 분기 애니"
  },
  taste: {
    workCount: "{count}편",
    comparison: "올해 {count}편, 작년 {previous}편",
    studio: "제작사",
    creator: "감독·작가",
    title: "취향",
    firsts: "올해 처음 만났어요",
    // Change in share from last year, in percentage points.
    pointChange: "{value}%p"
  },
  numbers: {
    total: "활동 {count}건",
    streak: "최장 {streak}일 연속으로 기록했어요",
    weekday: "{weekday}에 가장 많이 기록했어요",
    recorded: "{total}을 남겼어요",
    busiestWeekday: "{weekday}에 가장 많이",
    title: "숫자로 본 한 해",
    graphLabel: "{year}년 동안 활동 {count}건을 표시한 그래프"
  },
  closing: {
    title: "계속되는 이야기",
    going: "아직 {count}편과 함께하고 있어요",
    lists: "리스트 {count}개를 만들었어요",
    more: "외 {count}개"
  },
  charts: {
    mediaRatio: "미디어 비율",
    progress: "진행 상황",
    mediaType: "분류",
    scores: "점수 분포",
    empty: "표시할 데이터가 없습니다"
  },
  ranking: {
    title: "최고 평점 작품",
    // Accessible label of the category filter.
    category: "분류",
    allCategories: "전체 분류",
    showAll: "최고 평점 작품 {count}개 보기",
    more: "더 보기",
    empty: "점수가 등록된 작품이 없습니다",
    emptyCategory: "이 분류에 등록된 점수가 없습니다",
    loading: "최고 평점 작품을 불러오는 중입니다"
  },
  screen: {
    title: "통계",
    replayHint: "한 해의 기록 돌아보기",
    loading: "통계를 불러오는 중입니다",
    chartsLoading: "통계 차트를 불러오는 중입니다"
  },
  progress: {
    movie: "본 영화",
    episode: "본 에피소드",
    chapter: "읽은 챕터",
    page: "읽은 페이지",
    hour: "플레이 시간"
  },
  hour: {
    midnight: "밤 12시",
    dawn: "새벽 {hour}시",
    morning: "오전 {hour}시",
    noon: "낮 12시",
    afternoon: "오후 {hour}시",
    night: "밤 {hour}시"
  },
  category: {
    firstChanged: "올해는 {previous}보다 {name:을} 더 많이 봤어요",
    started: "작년엔 없던 {name:을} 새로 즐겼어요",
    grew: "작년보다 {name:을} 더 자주 찾았어요",
    stillMostly: "올해도 {name:이} 대부분이었어요",
    stillFirst: "작년에 이어 올해도 {name:이} 1위예요",
    similar: "작년과 크게 다르지 않았어요",
    mostly: "올해는 {name:이} 대부분이었어요",
    first: "올해는 {name:을} 가장 많이 봤어요",
    spread: "여러 분류를 고루 즐겼어요"
  },
  difference: {
    same: "작년과 같아요",
    changed: "작년보다 {sign}{change}"
  }
} as const;
