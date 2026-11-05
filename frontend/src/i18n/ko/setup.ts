export const setup = {
  titles: {
    welcome: "Plot에 오신 걸 환영합니다.",
    import: "기존 기록을 가져올까요?",
    basics: "표시 설정",
    providers: "제공자 설정",
    complete: "준비를 마쳤습니다."
  },
  importedInLibrary: "불러온 기록은 라이브러리에 있습니다.",
  skip: "건너뛰기",
  next: "다음",
  previous: "이전",
  start: "시작하기",
  // Label of the floating bar with the step buttons, read by screen readers only.
  stepNavigation: "온보딩 이동",
  theme: "테마",
  dateFormat: "날짜 형식",
  timeFormat: "시간 형식",
  backup: {
    title: "Plot 백업",
    description: "라이브러리, 리스트, 감상 기록과 표시 설정을 가져옵니다.",
    chooseFile: "파일 선택",
    chooseAnotherFile: "다른 파일 선택",
    import: "불러오기",
    importing: "불러오는 중",
    cancelFile: "선택 취소",
    imported: "작품 {media}개와 기록 {trackings}개를 불러왔습니다.",
    tooLarge: "25MB 이하의 파일을 선택해 주세요.",
    empty: "비어 있는 파일입니다. 백업 파일을 다시 선택해 주세요.",
    notJson: "Plot에서 내보낸 JSON 파일을 선택해 주세요.",
    preferencesNotRefreshed: "기록은 불러왔지만 표시 설정을 새로 읽지 못했습니다. 다음 화면에서 설정을 확인해 주세요."
  },
  saveOrCancelProviders: "변경 사항을 저장하거나 취소해 주세요."
} as const;
