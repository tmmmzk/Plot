export const discover = {
  screen: {
    mediaType: "둘러볼 분류",
    empty: "표시할 둘러보기 작품이 없습니다",
    emptyCategory: "아직 {category} 둘러보기 작품이 없습니다",
    loading: "둘러보기 작품을 불러오는 중입니다"
  },
  // Rail headings, by the server's section keys for each category.
  sections: {
    movie: { trending: "이번 주 인기 영화", nowPlaying: "현재 상영 중", upcoming: "개봉 예정" },
    tv: { trending: "이번 주 인기 TV", onTheAir: "7일 내 방영 TV", popular: "인기 TV" },
    anime: { trending: "트렌딩 애니메이션", airing: "현재 방영 중", upcoming: "방영 예정" },
    manga: { trending: "트렌딩 만화", popular: "인기 만화", new: "최근 1년 신작 만화" },
    game: { popular: "많이 본 게임", upcoming: "출시 예정 기대작", recent: "최근 6개월 출시작" },
    book: { realtime: "실시간 베스트셀러", bestseller: "종합 베스트셀러", new: "주목할 신상품" }
  }
} as const;
