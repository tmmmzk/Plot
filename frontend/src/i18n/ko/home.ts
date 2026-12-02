export const home = {
  layout: {
    maxSections: "홈 섹션은 최대 {max}개까지 추가할 수 있습니다. 기존 섹션을 제거한 뒤 다시 시도해 주세요.",
    unsaved: "홈 구성 변경은 저장되지 않습니다.",
    partialSave: "홈 섹션을 저장하지 못했습니다. 다시 저장해 주세요. ({error})",
    cropBackground: "홈 배경 자르기",
    title: "홈 구성",
    apply: "변경 적용",
    dithering: "업로드한 이미지는 디더링 효과를 적용해 표시합니다.",
    replaceImage: "이미지 교체",
    chooseImage: "이미지 선택",
    remove: "제거",
    undo: "변경 취소",
    preview: "홈 배경 미리보기",
    noBackground: "설정된 배경이 없습니다",
    sections: "홈 섹션",
    newSection: "새 섹션",
    addSection: "추가할 홈 섹션",
    noSections: "추가할 섹션 없음",
    move: "{label} 순서 이동",
    reorder: "순서 변경",
    limit: "{label} 표시 개수",
    countUnit: "개",
    removeSection: "홈에서 제거"
  },
  list: {
    empty: "표시할 작품이 없습니다"
  },
  screen: {
    edit: "홈 구성 편집",
    loadingLayout: "홈 구성 화면을 불러오는 중입니다"
  }
} as const;
