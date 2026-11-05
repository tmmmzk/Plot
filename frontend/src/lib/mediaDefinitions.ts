import { faBook, faBookOpen, faBookmark, faCheck, faCircleQuestion, faFilm, faGamepad, faHouse, faPause, faPlay, faTv, faWandMagicSparkles, faXmark } from "@fortawesome/free-solid-svg-icons";
import type { Catalog, CatalogContributors, CatalogPreview, ItemSummary, MediaCategory, ProgressUnit, RelationCode, ReleaseCode, ReleaseStatus, SearchResult, StoredMediaType } from "../types/media";
import type { HomeSectionKey, UserPreferences } from "../types/preferences";

export type LibrarySort = "recent" | "title" | "release" | "progress";
export type TrackingStatus = "planned" | "in_progress" | "completed" | "paused" | "dropped";
export const mediaCategories: Array<{ value: MediaCategory; label: string; icon: typeof faHouse }> = [
  { value: "movie", label: "영화", icon: faFilm }, { value: "tv", label: "TV", icon: faTv },
  { value: "anime", label: "애니메이션", icon: faWandMagicSparkles }, { value: "manga", label: "만화", icon: faBookOpen },
  { value: "game", label: "게임", icon: faGamepad }, { value: "book", label: "도서", icon: faBook }
];
export const categoryLabels: Record<MediaCategory, string> = { movie: "영화", tv: "TV", anime: "애니메이션", manga: "만화", game: "게임", book: "도서" };
// The server's unit for each kind, for a work whose details have not loaded yet.
export const progressUnits: Record<string, ProgressUnit> = { movie: "item", tv: "episode", anime: "episode", manga: "chapter", game: "hour", book: "page" };
export const statusLabels: Record<TrackingStatus, string> = { planned: "계획됨", in_progress: "진행 중", completed: "완료", paused: "중단", dropped: "그만둠" };
export const statusOrder: TrackingStatus[] = ["in_progress", "planned", "completed", "paused", "dropped"];
// The muted colours charts give each status, the same in both themes: the stats screen's and the rating sites' spreads.
export const statusChartColors: Record<TrackingStatus, string> = {
  planned: "#b7aa91", in_progress: "#778a9c", completed: "#7d9182", paused: "#a4a4a4", dropped: "#a68383"
};
export const defaultPreferences: UserPreferences = {
  theme: "system", setup_completed: true, search_sources: {}, date_format: "yyyy-mm-dd", time_format: "24h",
  week_starts_on: "monday", locale: "ko-KR", language: "ko", set_finished_on_complete: true, set_started_on_progress: true,
  complete_all_tv_seasons: false, library_grouping: "status", duplicate_display: "latest", library_sort: "recent",
  related_link_behavior: "internal", show_voice_actor_info: true, avatar_data_url: "", home_background_url: "",
  home_sections: [{ key: "in_progress", limit: 12 }, { key: "planned", limit: 12 }, { key: "recent", limit: 12 }]
};
export const homeSectionOptions: Array<{ key: HomeSectionKey; label: string }> = [
  { key: "in_progress", label: "진행 중" }, { key: "planned", label: "계획됨" }, { key: "recent", label: "최근 업데이트" },
  { key: "completed", label: "최근 완료" }, { key: "highly_rated", label: "높은 점수" }, { key: "movie", label: "영화" },
  { key: "tv", label: "TV" }, { key: "anime", label: "애니메이션" }, { key: "manga", label: "만화" },
  { key: "game", label: "게임" }, { key: "book", label: "도서" }
];
export const mediaFormatLabels: Record<string, string> = {
  TV: "TV 시리즈", TV_SHORT: "단편 TV", MOVIE: "극장판", SPECIAL: "스페셜", OVA: "OVA", ONA: "ONA", MUSIC: "뮤직",
  MANGA: "만화", NOVEL: "소설", ONE_SHOT: "단편", "Main Game": "본편", "DLC Addon": "DLC", Expansion: "확장팩",
  "Standalone Expansion": "독립 확장팩", "Expanded Game": "확장판", Bundle: "번들", Remake: "리메이크", Remaster: "리마스터", Port: "이식판",
  Mod: "모드", Episode: "에피소드", Season: "시즌", Pack: "팩", Update: "업데이트", Fork: "포크"
};
// Release codes in each kind's words; a status no code covers shows the provider's wording.
const releaseStatusLabels = {
  broadcast: { ongoing: "방영 중", finished: "완결", upcoming: "방영 예정", cancelled: "취소됨", hiatus: "휴재" },
  movie: { ongoing: "상영 중", finished: "개봉", upcoming: "개봉 예정", cancelled: "취소됨", hiatus: "중단" },
  serial: { ongoing: "연재 중", finished: "완결", upcoming: "출간 예정", cancelled: "취소됨", hiatus: "휴재" },
  // IGDB's early access is ongoing; alpha, beta and rumored games are upcoming.
  game: { ongoing: "앞서 해보기", finished: "출시", upcoming: "출시 예정", cancelled: "출시 취소", hiatus: "중단" }
} satisfies Record<string, Record<ReleaseCode, string>>;
export function getReleaseStatusLabel(status: ReleaseStatus | null | undefined, kind: keyof typeof releaseStatusLabels) {
  if (!status) return "";
  return status.code ? releaseStatusLabels[kind][status.code] : status.source_text;
}
export const sourceLabels: Record<string, string> = { ORIGINAL: "오리지널", MANGA: "만화 원작", LIGHT_NOVEL: "라이트 노벨 원작", VISUAL_NOVEL: "비주얼 노벨 원작", VIDEO_GAME: "게임 원작", NOVEL: "소설 원작", WEB_NOVEL: "웹소설 원작", GAME: "보드·카드 게임 원작", COMIC: "코믹 원작", DOUJINSHI: "동인지 원작", ANIME: "애니메이션 원작", LIVE_ACTION: "실사 원작", MULTIMEDIA_PROJECT: "미디어 믹스", PICTURE_BOOK: "그림책 원작", OTHER: "기타" };
// The server's genre keys (backend apps/providers/genres.py); a genre no table knows comes as the provider named it.
const genreLabels: Record<string, string> = {
  action: "액션", adventure: "모험", animation: "애니메이션", comedy: "코미디", crime: "범죄", documentary: "다큐멘터리",
  drama: "드라마", family: "가족", fantasy: "판타지", history: "역사", horror: "공포", music: "음악", mystery: "미스터리",
  romance: "로맨스", sci_fi: "SF", tv_movie: "TV 영화", thriller: "스릴러", war: "전쟁", western: "서부", kids: "키즈",
  news: "뉴스", reality: "리얼리티", soap: "연속극", talk: "토크", politics: "정치", ecchi: "에치", hentai: "성인",
  mahou_shoujo: "마법소녀", mecha: "메카", psychological: "심리", slice_of_life: "일상", sports: "스포츠",
  supernatural: "초자연", arcade: "아케이드", card_and_board: "카드·보드", fighting: "격투", hack_and_slash: "핵 앤 슬래시",
  indie: "인디", moba: "MOBA", pinball: "핀볼", platformer: "플랫포머", point_and_click: "포인트 앤 클릭", puzzle: "퍼즐",
  quiz: "퀴즈", racing: "레이싱", real_time_strategy: "실시간 전략", rpg: "RPG", shooter: "슈팅", simulation: "시뮬레이션",
  strategy: "전략", tactical: "전술", turn_based_strategy: "턴제 전략", visual_novel: "비주얼 노벨"
};
export function getGenreLabel(genre: string) { return genreLabels[genre] ?? genre; }
const providerNames: Record<string, string> = { tmdb: "TMDB", anilist: "AniList", igdb: "IGDB", "kakao-books": "Kakao Books", yes24: "YES24", "naver-books": "Naver Books", "open-library": "Open Library", "national-library-korea": "국립중앙도서관", myanimelist: "MyAnimeList" };
export function getProviderName(provider: string) { return providerNames[provider] ?? provider; }
// One work at its provider, for list keys and for finding it among other results.
export function workKey(work: Pick<ItemSummary, "source" | "media_type">) { return `${work.source.provider}:${work.media_type}:${work.source.id}`; }
export function emptyContributors(availability: CatalogContributors["people"]["availability"]): CatalogContributors {
  return { people: { items: [], sources: {}, availability }, companies: { items: [], sources: {}, availability } };
}
// A work opened before its details load; domains it lacks are not known yet.
export const emptyCatalog: Catalog = {
  publication: null,
  credits: {
    characters: { items: [], total: 0, coverage: "unknown", availability: "not_requested" },
    performers: { items: [], total: 0, coverage: "unknown", availability: "not_requested" }
  },
  contributors: emptyContributors("not_requested")
};
export const emptyPreview: CatalogPreview = { edition: null, volume: null, game_type: null, version_title: null, platforms: [], creators: [] };
export function unloadedCatalogFacts(mediaType: StoredMediaType) { return { preview: emptyPreview, progress_unit: progressUnits[mediaType] ?? "item" }; }
export function getCategoryLabel(category: MediaCategory) { return categoryLabels[category]; }
/** A stored type a link names, which is the one thing that makes one outside the server's responses. */
export function storedMediaType(value: MediaCategory) { return value as string as StoredMediaType; }
/** A stored type taken for a category, the last resort for a work nobody has filed. */
export function storedAsCategory(mediaType: StoredMediaType) { return mediaType as string as MediaCategory; }
/** The category a work outside the library shows under: the screen's it was opened from, or the server's. `media_type` only names the provider's kind of record, */
export function catalogCategory(result: Pick<SearchResult, "classification" | "context_category" | "media_type">): MediaCategory { return result.context_category || result.classification?.automatic || storedAsCategory(result.media_type); }
export function getPublicationTotal(mediaType: StoredMediaType, catalog: Catalog): number | null {
  const publication = catalog.publication;
  const value = mediaType === "book" ? publication?.edition?.pages : mediaType === "manga" ? publication?.chapters : undefined;
  return value && value.basis !== "estimate" && value.value > 0 ? value.value : null;
}
export function getStatusLabel(status: string) { return statusLabels[status as TrackingStatus] ?? status; }
export function getStatusIcon(status: string) { return { planned: faBookmark, in_progress: faPlay, completed: faCheck, paused: faPause, dropped: faXmark }[status] ?? faCircleQuestion; }
export function getHomeSectionLabel(key: HomeSectionKey) { return homeSectionOptions.find((option) => option.key === key)?.label ?? key; }
const relationLabels: Record<RelationCode, string> = {
  ADAPTATION: "각색", ALTERNATIVE: "대체 버전", CHARACTER: "캐릭터", COMPILATION: "합본", CONTAINS: "수록", OTHER: "연관 작품", PARENT: "상위 작품",
  PREQUEL: "이전 작품", SEQUEL: "후속 작품", SIDE_STORY: "외전", SOURCE: "원작", SPIN_OFF: "스핀오프", SUMMARY: "요약판", RECOMMENDATION: "추천",
  COLLECTION: "컬렉션", SERIES: "시리즈", FRANCHISE: "프랜차이즈", VERSION: "에디션", VERSION_PARENT: "원본", PARENT_GAME: "본편", DLC: "DLC",
  EXPANSION: "확장팩", STANDALONE_EXPANSION: "독립 확장팩", REMAKE: "리메이크", REMASTER: "리마스터", PORT: "이식판", BUNDLE: "번들"
};
export function getRelationLabel(relation: RelationCode) { return relationLabels[relation]; }
// A TV season by its number; TMDB's season 0 holds a series' specials, whatever it is called.
export function seasonNumberLabel(number: string | number) { return Number(number) === 0 ? "스페셜" : `시즌 ${number}`; }
// Episodes released together: "1–8" when they run on, otherwise each of them.
export function episodeNumbersLabel(numbers: number[], format: (number: number) => string = String) {
  const consecutive = numbers.every((number, index) => index === 0 || number === numbers[index - 1] + 1);
  if (numbers.length > 1 && consecutive) return `${format(numbers[0])}–${format(numbers[numbers.length - 1])}`;
  return numbers.map(format).join(", ");
}
export function getSeasonLabel(season: string) { return ({ WINTER: "겨울", SPRING: "봄", SUMMER: "여름", FALL: "가을" } as Record<string, string>)[season] ?? ""; }
// A work another screen points at, opened on the catalog screen; the screen fetches its facts.
export function summaryToSearchResult(work: ItemSummary): SearchResult {
  return {
    title: work.title, original_title: work.original_title, media_type: work.media_type, classification: work.classification, release_year: work.release_year, source: work.source,
    images: { poster: work.images.poster, backdrop: { url: "" } }, total: null, ...unloadedCatalogFacts(work.media_type)
  };
}
